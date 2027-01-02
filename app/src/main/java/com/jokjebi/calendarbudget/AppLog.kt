package com.jokjebi.calendarbudget

import android.content.Context
import android.util.Log
import org.json.JSONObject
import java.util.UUID
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

internal object AppLog {
    enum class Level { DEBUG, INFO, WARN, ERROR }
    internal data class WebEvent(val level: Level, val component: String, val event: String, val type: String, val callsite: String)

    private const val PACKAGE = "com.jokjebi.calendarbudget."
    private val writer = Executors.newSingleThreadExecutor()
    private val codes = setOf(
        "Exception", "RuntimeException", "IOException", "FileNotFoundException", "JSONException",
        "IllegalArgumentException", "IllegalStateException", "SecurityException", "BadTokenException",
        "InvalidDisplayException", "ActivityNotFoundException", "SocketTimeoutException", "UnknownHostException",
        "KeyStoreException", "AEADBadTagException", "Error", "TypeError", "RangeError", "SyntaxError", "ReferenceError", "decode", "compress",
        "size", "version", "format", "permission", "unavailable", "timeout", "parse", "network", "cloud_error",
        "invalid_google_auth", "google_failed", "google_unavailable", "google_account_conflict", "owner_required",
        "invalid_device", "invalid_app_channel", "invalid_settings", "invalid_admin", "invalid_origin", "invalid_request",
        "invalid_revision", "invalid_changes", "invalid_images", "ledger_conflict", "body_too_large", "not_approved",
        "blocked", "maintenance", "stale", "rate_limited", "quota", "vision_failed", "server_error",
    )
    private val androidFiles = setOf(
        "MainActivity.kt", "Ledger.kt", "LedgerFiles.kt", "AlarmScheduler.kt", "ReminderReceiver.kt",
        "CloudSync.kt", "GeminiScreenshotImport.kt", "BankNotificationListenerService.kt", "TransactionNotificationParser.kt",
        "DetectedEntryStore.kt", "DetectedEntryNotifications.kt", "OverlayPopupController.kt",
        "BudgetWidgetConfig.kt", "BudgetWidgetSnapshot.kt", "BudgetWidgetUpdater.kt", "BudgetWidgetProvider.kt",
    )
    private val webLocation = Regex("(?:app|ledger|files|batch-import|cloud-sync|sync-model|admin|logger)\\.js:[1-9]\\d{0,5}")
    private val webEvents = mapOf(
        "web.runtime" to "Web", "web.rejection" to "Web", "web.console" to "Web",
        "ledger.validation" to "Ledger", "backup.restore" to "Backup", "backup.excel" to "Backup",
        "vision.result" to "Vision", "sync.state" to "Sync", "sync.conflict" to "Sync", "sync.complete" to "Sync",
    )
    @Volatile private var uploadLevel = "WARN"

    fun updateLevel(context: Context, value: String) {
        if (value != "OFF" && Level.entries.none { it.name == value }) return
        if (uploadLevel == value) return
        uploadLevel = value
        runCatching { preferences(context).edit().putString("uploadLevel", value).apply() }
    }

    fun restoreLevel(context: Context) {
        runCatching { preferences(context).getString("uploadLevel", "WARN")?.let { uploadLevel = it } }
    }

    fun selectedLevel(value: String) =
        if (value == "OFF") null else Level.entries.firstOrNull { it.name == value } ?: Level.WARN

    internal fun shouldRecord(level: Level, currentUploadLevel: String): Boolean {
        val minimum = selectedLevel(currentUploadLevel)
        return level >= Level.WARN || (minimum != null && level >= minimum)
    }

    internal fun sanitizeType(error: Throwable?, code: String): String =
        code.takeIf(codes::contains)?.takeIf(String::isNotEmpty)
            ?: error?.javaClass?.simpleName?.takeIf(codes::contains)
            ?: error?.cause?.javaClass?.simpleName?.takeIf(codes::contains)
            ?: if (error == null) "" else "Exception"

    internal fun sanitizeCallsite(stackTrace: Array<StackTraceElement>): String {
        val frame = stackTrace.firstOrNull {
            it.className.startsWith(PACKAGE) && !it.className.startsWith(PACKAGE + "AppLog") &&
                it.fileName in androidFiles && it.lineNumber in 1..999999
        }
        return frame?.let { "${it.fileName}:${it.lineNumber}" }.orEmpty()
    }

    internal fun resolveWebEvent(event: String, type: String, callsite: String): WebEvent? {
        val component = webEvents[event] ?: return null
        val level = when (event) {
            "sync.complete" -> Level.INFO
            "sync.conflict", "ledger.validation" -> Level.WARN
            else -> Level.ERROR
        }
        return WebEvent(
            level = level,
            component = component,
            event = event,
            type = type.takeIf(codes::contains).orEmpty(),
            callsite = callsite.takeIf(webLocation::matches).orEmpty(),
        )
    }

    internal fun buildEntry(
        level: Level,
        source: String,
        component: String,
        event: String,
        type: String,
        callsite: String,
        channel: String,
        versionCode: Int,
        createdAt: Long = System.currentTimeMillis(),
        id: String = UUID.randomUUID().toString(),
    ): JSONObject = JSONObject()
        .put("id", id)
        .put("created_at", createdAt)
        .put("app_channel", channel)
        .put("source", source)
        .put("level", level.name)
        .put("component", component)
        .put("event", event)
        .put("error_type", type)
        .put("callsite", callsite)
        .put("version_code", versionCode)
        .put("meta_json", JSONObject())

    private fun preferences(context: Context) = context.getSharedPreferences("diagnostics", Context.MODE_PRIVATE)

    fun w(context: Context, component: String, event: String, error: Throwable? = null, code: String = "") =
        native(context, Level.WARN, component, event, error, code)

    fun e(context: Context, component: String, event: String, error: Throwable? = null, code: String = "") =
        native(context, Level.ERROR, component, event, error, code)

    fun flow(context: Context, level: Level, component: String, event: String) =
        native(context, level, component, event, null, "")

    private fun native(context: Context, level: Level, component: String, event: String, error: Throwable?, code: String) {
        runCatching {
            val type = sanitizeType(error, code)
            val callsite = sanitizeCallsite((error ?: Throwable()).stackTrace)
            record(context, level, "android", component, event, type, callsite)
        }
    }

    fun web(context: Context, event: String, type: String, callsite: String) {
        val resolved = resolveWebEvent(event, type, callsite) ?: return
        record(context, resolved.level, "web", resolved.component, resolved.event, resolved.type, resolved.callsite)
    }

    fun stopPendingUpload(context: Context) {
        // Serialize the boundary with events already recorded under the departing account.
        writer.submit { AppLogStore.finishPending(context) }.get(2, TimeUnit.SECONDS)
    }

    private fun record(context: Context, level: Level, source: String, component: String, event: String, type: String, callsite: String) {
        if (!shouldRecord(level, uploadLevel)) return
        val app = context.applicationContext
        val at = System.currentTimeMillis()
        writer.execute {
            runCatching {
                val item = buildEntry(level, source, component, event, type, callsite, BuildConfig.FLAVOR, BuildConfig.VERSION_CODE, at)
                AppLogStore.add(app, item)
                AppLogUploader.kick(app)
            }.onFailure { Log.w("Jokjebi.Logs", "Local log write failed") }
        }
    }
}
