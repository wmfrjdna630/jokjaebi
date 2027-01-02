package com.jokjebi.calendarbudget

import android.Manifest
import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId
import java.time.ZonedDateTime

internal object AlarmScheduler {
    const val CHANNEL_ID = "fixed_expense_reminders"
    val ACTION_REMINDER: String = "${BuildConfig.APPLICATION_ID}.ACTION_REMINDER"
    const val EXTRA_TRIGGER_DATE = "trigger_date"
    private const val REQUEST_CODE = 1001
    private val SEOUL: ZoneId = ZoneId.of("Asia/Seoul")

    fun ensureChannel(context: Context) {
        val manager = context.getSystemService(NotificationManager::class.java) ?: run {
            AppLog.w(context, "Alarm", "alarm.deliver", code = "unavailable")
            return
        }
        val channel = NotificationChannel(
            CHANNEL_ID,
            "고정비 알림",
            NotificationManager.IMPORTANCE_HIGH,
        ).apply {
            description = "고정비 지출 1일 전 및 당일 예정 알림"
        }
        manager.createNotificationChannel(channel)
    }

    fun scheduleNext(context: Context, ledger: Ledger) {
        val alarmManager = context.getSystemService(AlarmManager::class.java) ?: run {
            if (ledger.reminder.enabled) AppLog.w(context, "Alarm", "alarm.schedule", code = "unavailable")
            return
        }
        val existing = pendingIntent(context, null, PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE)
        if (existing != null) {
            alarmManager.cancel(existing)
            existing.cancel()
        }

        val reminder = ledger.reminder
        if (!reminder.enabled || (!reminder.dayBefore && !reminder.sameDay)) return

        val now = ZonedDateTime.now(SEOUL)
        val triggerTime = LocalTime.of(reminder.hour, reminder.minute)

        val candidateDates = ledger.collectCandidateNotificationDates()

        val nextTrigger = candidateDates
            .map { date -> date to ZonedDateTime.of(date, triggerTime, SEOUL) }
            .filter { (_, zdt) -> zdt.isAfter(now) }
            .minByOrNull { (_, zdt) -> zdt.toInstant().toEpochMilli() }
            ?: return

        val (targetDate, zdt) = nextTrigger
        val intent = pendingIntent(context, targetDate.toString(), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
            ?: return
        val triggerMillis = zdt.toInstant().toEpochMilli()

        if (Build.VERSION.SDK_INT < 31) {
            alarmManager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerMillis, intent)
        } else {
            // Avoids restricted SCHEDULE_EXACT_ALARM permission on Android 12+ for daily budget reminders.
            alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerMillis, intent)
        }
    }

    fun postDueNotifications(context: Context, ledger: Ledger, triggerDate: LocalDate) {
        val reminder = ledger.reminder
        if (!reminder.enabled) return
        if (Build.VERSION.SDK_INT >= 33 &&
            context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            AppLog.w(context, "Alarm", "alarm.permission", code = "permission")
            return
        }

        ensureChannel(context)
        val manager = context.getSystemService(NotificationManager::class.java) ?: run {
            AppLog.w(context, "Alarm", "alarm.deliver", code = "unavailable")
            return
        }
        if (!manager.areNotificationsEnabled() ||
            manager.getNotificationChannel(CHANNEL_ID)?.importance == NotificationManager.IMPORTANCE_NONE
        ) {
            AppLog.w(context, "Alarm", "alarm.permission", code = "permission")
            return
        }
        val launchIntent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val contentIntent = PendingIntent.getActivity(
            context,
            0,
            launchIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

        val appName = context.getString(R.string.app_name)
        val publicVersion = Notification.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ledger_icon)
            .setContentTitle("$appName · 고정비 알림")
            .setContentText("예정된 고정비 알림이 있어요.")
            .build()
        val locked = isScreenLocked(context)
        val notifications = ledger.collectNotifications(triggerDate)
        for (item in notifications) {
            val notification = Notification.Builder(context, CHANNEL_ID)
                .setSmallIcon(R.drawable.ledger_icon)
                .setContentTitle("$appName · 고정비 알림")
                .setContentText(if (locked) "예정된 고정비 알림이 있어요." else item.text)
                .setStyle(Notification.BigTextStyle().bigText(if (locked) "예정된 고정비 알림이 있어요." else item.text))
                .setVisibility(Notification.VISIBILITY_PRIVATE)
                .setPublicVersion(publicVersion)
                .setAutoCancel(true)
                .setContentIntent(contentIntent)
                .build()
            manager.notify(item.notifIdKey.hashCode(), notification)
        }
    }

    private fun pendingIntent(context: Context, triggerDate: String?, flags: Int): PendingIntent? {
        val intent = Intent(context, ReminderReceiver::class.java).apply {
            action = ACTION_REMINDER
            if (triggerDate != null) putExtra(EXTRA_TRIGGER_DATE, triggerDate)
        }
        return PendingIntent.getBroadcast(context, REQUEST_CODE, intent, flags)
    }
}
