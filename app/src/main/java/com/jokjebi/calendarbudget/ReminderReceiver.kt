package com.jokjebi.calendarbudget

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import java.io.File
import java.time.LocalDate
import java.time.ZoneId

class ReminderReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val store = LedgerStore(File(context.filesDir, "ledger.json"))
        if (!store.exists()) return
        val ledger = runCatching { store.loadAndMigrateIfNeeded() }.getOrElse {
            AppLog.e(context, "Alarm", if (intent.action == AlarmScheduler.ACTION_REMINDER) "alarm.deliver" else "alarm.boot", it)
            return
        }

        if (intent.action == AlarmScheduler.ACTION_REMINDER) {
            val dateText = intent.getStringExtra(AlarmScheduler.EXTRA_TRIGGER_DATE)
            val triggerDate = runCatching { LocalDate.parse(dateText.orEmpty()) }.getOrElse {
                AppLog.w(context, "Alarm", "alarm.date", it)
                LocalDate.now(ZoneId.of("Asia/Seoul"))
            }
            runCatching { AlarmScheduler.postDueNotifications(context, ledger, triggerDate) }
                .onFailure { AppLog.e(context, "Alarm", "alarm.deliver", it) }
        }
        runCatching { AlarmScheduler.scheduleNext(context, ledger) }
            .onFailure { AppLog.e(context, "Alarm", "alarm.schedule", it) }
    }
}
