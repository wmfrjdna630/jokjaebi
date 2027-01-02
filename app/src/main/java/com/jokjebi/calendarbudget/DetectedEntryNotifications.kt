package com.jokjebi.calendarbudget

import android.annotation.SuppressLint
import android.app.KeyguardManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.PowerManager
import android.provider.Settings
import java.util.Locale
import java.util.concurrent.TimeUnit

internal const val EXTRA_DETECTED_ENTRY_ID = "detected_entry_id"
internal const val ACTION_OPEN_DETECTED_ENTRY = "com.jokjebi.calendarbudget.OPEN_DETECTED_ENTRY"
internal const val ACTION_EXPIRE_DETECTED_ENTRIES = "com.jokjebi.calendarbudget.EXPIRE_DETECTED_ENTRIES"

internal fun detectedEntryIntent(context: Context, id: String) =
    Intent(context, MainActivity::class.java).apply {
        action = ACTION_OPEN_DETECTED_ENTRY
        data = Uri.fromParts("jokjebi-detected", id, null)
        putExtra(EXTRA_DETECTED_ENTRY_ID, id)
        flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
    }

internal fun isScreenLocked(context: Context): Boolean =
    context.getSystemService(KeyguardManager::class.java).isKeyguardLocked ||
        !context.getSystemService(PowerManager::class.java).isInteractive

internal fun detectedAmount(amount: Long): String = String.format(Locale.KOREA, "%,d원", amount)

internal object DetectedEntryNotifications {
    private const val CHANNEL = "detected_transactions"
    private const val NOTIFICATION_ID = 1

    fun isAllowed(context: Context): Boolean {
        val manager = context.getSystemService(NotificationManager::class.java)
        return manager.areNotificationsEnabled() &&
            manager.getNotificationChannel(CHANNEL)?.importance != NotificationManager.IMPORTANCE_NONE
    }

    fun settingsIntent(context: Context): Intent {
        val manager = context.getSystemService(NotificationManager::class.java)
        return if (manager.areNotificationsEnabled() && manager.getNotificationChannel(CHANNEL) != null) {
            Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS)
                .putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
                .putExtra(Settings.EXTRA_CHANNEL_ID, CHANNEL)
        } else {
            Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
        }
    }

    @SuppressLint("MissingPermission") // isAllowed covers POST_NOTIFICATIONS, and a concurrent revocation is handled below.
    fun show(context: Context, entry: DetectedEntry, updateOnly: Boolean = false): Boolean {
        val manager = context.getSystemService(NotificationManager::class.java)
        if (!isAllowed(context) || manager == null) {
            if (!updateOnly) AppLog.w(context, "AutoDetect", "detect.notification", code = "permission")
            return false
        }
        if (updateOnly && manager.activeNotifications.none { it.tag == entry.id }) return false
        manager.createNotificationChannel(NotificationChannel(CHANNEL, "감지된 거래", NotificationManager.IMPORTANCE_HIGH))
        val open = PendingIntent.getActivity(
            context, 0, detectedEntryIntent(context, entry.id), PendingIntent.FLAG_IMMUTABLE
        )
        val ignore = PendingIntent.getBroadcast(
            context, 0, Intent(context, DetectedEntryActionReceiver::class.java).apply {
                data = Uri.fromParts("jokjebi-detected", entry.id, null)
                putExtra(EXTRA_DETECTED_ENTRY_ID, entry.id)
            }, PendingIntent.FLAG_IMMUTABLE
        )
        val publicVersion = Notification.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_detected_transaction)
            .setContentTitle("감지된 거래가 있어요")
            .build()
        val transaction = entry.transaction
        val locked = isScreenLocked(context)
        val notification = Notification.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_detected_transaction)
            .setContentTitle(if (locked) "감지된 거래가 있어요" else transaction.institution + " · " + detectedAmount(transaction.amount))
            .setContentText(if (locked) "가계부에서 거래를 확인해 주세요." else
                transaction.direction.label + " · " + transaction.merchant.ifBlank { "등록할 거래 확인" })
            .setVisibility(Notification.VISIBILITY_PRIVATE)
            .setPublicVersion(publicVersion)
            .setWhen(entry.receivedAt)
            .setShowWhen(true)
            .setOnlyAlertOnce(true)
            .setAutoCancel(true)
            .setTimeoutAfter((entry.receivedAt + TimeUnit.DAYS.toMillis(7) - System.currentTimeMillis()).coerceAtLeast(1))
            .setContentIntent(open)
            .addAction(Notification.Action.Builder(null, "등록", open).build())
            .addAction(Notification.Action.Builder(null, "무시", ignore).build())
            .build()
        return try {
            manager.notify(entry.id, NOTIFICATION_ID, notification)
            true
        } catch (error: SecurityException) {
            AppLog.w(context, "AutoDetect", "detect.notification", error)
            false
        }
    }

    fun cancel(context: Context, id: String) {
        context.getSystemService(NotificationManager::class.java).cancel(id, NOTIFICATION_ID)
    }
}

class DetectedEntryActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        when (intent.action) {
            ACTION_EXPIRE_DETECTED_ENTRIES, Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_TIME_CHANGED ->
                DetectedEntryStore.refreshExpiry(context)
            else -> intent.getStringExtra(EXTRA_DETECTED_ENTRY_ID)?.let { DetectedEntryStore.dismiss(context, it) }
        }
    }
}
