package com.jokjebi.calendarbudget

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import org.json.JSONArray
import org.json.JSONObject
import java.time.LocalDate
import java.util.UUID
import java.util.concurrent.TimeUnit

internal enum class DetectionDisplay { OVERLAY, NOTIFICATION, INBOX_ONLY }

internal data class AutoDetectConfig(
    val enabled: Boolean = false,
    val displayMode: DetectionDisplay = DetectionDisplay.OVERLAY,
    val allowKakaoAlimTalk: Boolean = true,
    val notifyWhileLocked: Boolean = false,
    val enabledPackages: Set<String>? = null
) {
    fun toJson() = JSONObject().apply {
        put("enabled", enabled)
        put("displayMode", displayMode.name)
        put("allowKakaoAlimTalk", allowKakaoAlimTalk)
        put("notifyWhileLocked", notifyWhileLocked)
        enabledPackages?.let { put("enabledPackages", JSONArray(it.toList())) }
    }

    companion object {
        fun fromJson(json: JSONObject) = AutoDetectConfig(
            enabled = json.optBoolean("enabled"),
            displayMode = runCatching { DetectionDisplay.valueOf(json.getString("displayMode")) }
                .getOrDefault(DetectionDisplay.OVERLAY),
            allowKakaoAlimTalk = json.optBoolean("allowKakaoAlimTalk", true),
            notifyWhileLocked = json.optBoolean("notifyWhileLocked"),
            enabledPackages = json.optJSONArray("enabledPackages")?.let { packages ->
                (0 until packages.length()).mapNotNull { packages.optString(it).takeIf(String::isNotBlank) }.toSet()
            }
        )
    }
}

internal data class DetectedEntry(
    val id: String,
    val receivedAt: Long,
    val transaction: ParsedTransaction
) {
    val memo: String
        get() = "[" + transaction.institution + "]" + transaction.merchant.takeIf(String::isNotBlank)?.let { " $it" }.orEmpty()

    fun toJson() = JSONObject().apply {
        put("id", id)
        put("receivedAt", receivedAt)
        put("institution", transaction.institution)
        put("direction", transaction.direction.name)
        put("amount", transaction.amount)
        put("merchant", transaction.merchant)
        put("memo", memo)
        put("date", transaction.date.toString())
        put("rawText", transaction.rawText)
    }

    companion object {
        fun fromJson(json: JSONObject) = DetectedEntry(
            json.getString("id"), json.getLong("receivedAt"),
            ParsedTransaction(
                json.getString("institution"), DetectedDirection.valueOf(json.getString("direction")),
                json.getLong("amount"), json.getString("merchant"), LocalDate.parse(json.getString("date")),
                json.getString("rawText")
            )
        )
    }
}

internal object DetectedEntryStore {
    const val CONFIG_KEY = "config"
    const val ENTRIES_KEY = "entries"
    private const val RECENT_KEY = "recent"
    private const val INBOX_LIMIT = 30
    private val retentionMillis = TimeUnit.DAYS.toMillis(7)
    private val dedupeMillis = TimeUnit.SECONDS.toMillis(60)

    private data class Recent(
        val id: String, val receivedAt: Long, val amount: Long, val direction: DetectedDirection
    ) {
        fun toJson() = JSONObject().put("id", id).put("receivedAt", receivedAt)
            .put("amount", amount).put("direction", direction.name)
    }

    data class Capture(val entry: DetectedEntry, val isNew: Boolean)

    fun preferences(context: Context): SharedPreferences =
        context.getSharedPreferences("bank_notification_detection", Context.MODE_PRIVATE)

    fun config(context: Context): AutoDetectConfig = runCatching {
        AutoDetectConfig.fromJson(JSONObject(preferences(context).getString(CONFIG_KEY, "{}") ?: "{}"))
    }.getOrDefault(AutoDetectConfig())

    @Synchronized
    fun saveConfig(context: Context, config: AutoDetectConfig): Boolean =
        preferences(context).edit().putString(CONFIG_KEY, config.toJson().toString()).commit()

    @Synchronized
    fun capture(context: Context, transaction: ParsedTransaction, receivedAt: Long, test: Boolean = false): Capture? {
        val prefs = preferences(context)
        val now = System.currentTimeMillis()
        val entries = readPending(context, now)
        val recent = readRecent(prefs, now)
        val duplicate = if (test) null else recent.lastOrNull {
            val elapsed = receivedAt - it.receivedAt
            elapsed in -dedupeMillis..dedupeMillis && it.amount == transaction.amount &&
                (it.direction == transaction.direction ||
                    it.direction == DetectedDirection.UNKNOWN || transaction.direction == DetectedDirection.UNKNOWN)
        }
        if (duplicate != null) {
            val existing = entries.find { it.id == duplicate.id } ?: return null
            val shouldEnrich = existing.transaction.merchant.isBlank() && transaction.merchant.isNotBlank()
            val knownDirection = existing.transaction.direction.takeUnless { it == DetectedDirection.UNKNOWN }
                ?: transaction.direction
            val enriched = (if (shouldEnrich) transaction else existing.transaction).copy(direction = knownDirection)
            if (enriched == existing.transaction) return null
            val updated = existing.copy(transaction = enriched)
            val nextRecent = recent.map {
                if (it.id == existing.id) it.copy(direction = knownDirection) else it
            }
            val saved = save(prefs, entries.map { if (it.id == updated.id) updated else it }, nextRecent)
            if (!saved) AppLog.e(context, "AutoDetect", "detect.store")
            return if (saved) Capture(updated, false) else null
        }

        val entry = DetectedEntry(UUID.randomUUID().toString(), receivedAt, transaction)
        val nextRecent = if (test) recent else recent + Recent(entry.id, receivedAt, transaction.amount, transaction.direction)
        val nextEntries = (entries + entry).takeLast(INBOX_LIMIT)
        if (!save(prefs, nextEntries, nextRecent)) {
            AppLog.e(context, "AutoDetect", "detect.store")
            return null
        }
        entries.filter { old -> nextEntries.none { it.id == old.id } }.forEach { DetectedEntryNotifications.cancel(context, it.id) }
        scheduleExpiry(context, nextEntries)
        BudgetWidgetUpdater.refreshAll(context)
        return Capture(entry, true)
    }

    @Synchronized
    fun pending(context: Context): List<DetectedEntry> = readPending(context, System.currentTimeMillis())

    @Synchronized
    fun dismiss(context: Context, id: String): Boolean {
        val entries = pending(context)
        val remaining = entries.filterNot { it.id == id }
        if (entries.size != remaining.size && !writeEntries(preferences(context), remaining).commit()) {
            AppLog.e(context, "AutoDetect", "detect.store")
            return false
        }
        DetectedEntryNotifications.cancel(context, id)
        scheduleExpiry(context, remaining)
        BudgetWidgetUpdater.refreshAll(context)
        return true
    }

    @Synchronized
    fun clear(context: Context): Boolean {
        val entries = pending(context)
        if (!writeEntries(preferences(context), emptyList()).commit()) {
            AppLog.e(context, "AutoDetect", "detect.store")
            return false
        }
        entries.forEach { DetectedEntryNotifications.cancel(context, it.id) }
        scheduleExpiry(context, emptyList())
        BudgetWidgetUpdater.refreshAll(context)
        return true
    }

    @Synchronized
    fun refreshExpiry(context: Context) = scheduleExpiry(context, pending(context))

    private fun scheduleExpiry(context: Context, entries: List<DetectedEntry>) {
        val alarm = context.getSystemService(AlarmManager::class.java)
        val intent = Intent(context, DetectedEntryActionReceiver::class.java).setAction(ACTION_EXPIRE_DETECTED_ENTRIES)
        val cleanup = PendingIntent.getBroadcast(context, 0, intent, PendingIntent.FLAG_IMMUTABLE)
        val expiry = entries.minOfOrNull { it.receivedAt + retentionMillis }
        if (expiry == null) alarm.cancel(cleanup)
        else alarm.setAndAllowWhileIdle(AlarmManager.RTC, expiry, cleanup)
    }

    private fun readPending(context: Context, now: Long): List<DetectedEntry> {
        val prefs = preferences(context)
        val entries = readArray(prefs, ENTRIES_KEY, DetectedEntry::fromJson)
        val valid = entries.filter { it.receivedAt > now - retentionMillis }
        if (valid.size != entries.size) {
            writeEntries(prefs, valid).apply()
            entries.filter { it.receivedAt <= now - retentionMillis }.forEach { DetectedEntryNotifications.cancel(context, it.id) }
            BudgetWidgetUpdater.refreshAll(context)
        }
        return valid
    }

    private fun readRecent(prefs: SharedPreferences, now: Long) = readArray(prefs, RECENT_KEY) {
        Recent(it.getString("id"), it.getLong("receivedAt"), it.getLong("amount"), DetectedDirection.valueOf(it.getString("direction")))
    }.filter { it.receivedAt > now - dedupeMillis }

    private fun save(prefs: SharedPreferences, entries: List<DetectedEntry>, recent: List<Recent>): Boolean =
        writeEntries(prefs, entries).putString(RECENT_KEY, JSONArray(recent.map(Recent::toJson)).toString()).commit()

    private fun writeEntries(prefs: SharedPreferences, entries: List<DetectedEntry>): SharedPreferences.Editor =
        prefs.edit().putString(ENTRIES_KEY, JSONArray(entries.map(DetectedEntry::toJson)).toString())

    private fun <T> readArray(prefs: SharedPreferences, key: String, decode: (JSONObject) -> T): List<T> {
        val array = runCatching { JSONArray(prefs.getString(key, "[]")) }.getOrElse { JSONArray() }
        return (0 until array.length()).mapNotNull { index ->
            runCatching { decode(array.getJSONObject(index)) }.getOrNull()
        }
    }
}
