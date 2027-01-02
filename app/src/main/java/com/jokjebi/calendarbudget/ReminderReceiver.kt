package com.jokjebi.calendarbudget

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import java.io.File
import java.time.LocalDate
import java.time.ZoneId
import java.util.concurrent.Executors

class ReminderReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val pending = goAsync()
        val appContext = context.applicationContext
        val action = intent.action
        val dateText = intent.getStringExtra(AlarmScheduler.EXTRA_TRIGGER_DATE)
        executor.execute {
            try {
                val store = LedgerStore(File(appContext.filesDir, "ledger.json"))
                if (!store.exists()) return@execute
                val ledger = runCatching { store.loadAndMigrateIfNeeded() }.getOrElse {
                    AppLog.e(appContext, "Alarm", if (action == AlarmScheduler.ACTION_REMINDER) "alarm.deliver" else "alarm.boot", it)
                    return@execute
                }

                if (action == AlarmScheduler.ACTION_REMINDER) {
                    val triggerDate = runCatching { LocalDate.parse(dateText.orEmpty()) }.getOrElse {
                        AppLog.w(appContext, "Alarm", "alarm.date", it)
                        LocalDate.now(ZoneId.of("Asia/Seoul"))
                    }
                    runCatching { AlarmScheduler.postDueNotifications(appContext, ledger, triggerDate) }
                        .onFailure { AppLog.e(appContext, "Alarm", "alarm.deliver", it) }
                }
                runCatching { AlarmScheduler.scheduleNext(appContext, ledger) }
                    .onFailure { AppLog.e(appContext, "Alarm", "alarm.schedule", it) }
                BudgetWidgetUpdater.refreshAll(appContext)
            } finally {
                pending.finish()
            }
        }
    }

    companion object {
        private val executor = Executors.newSingleThreadExecutor()
    }
}
