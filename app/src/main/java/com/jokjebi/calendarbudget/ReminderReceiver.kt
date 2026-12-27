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
        val ledger = runCatching { store.loadAndMigrateIfNeeded() }.getOrNull() ?: return

        if (intent.action == AlarmScheduler.ACTION_REMINDER) {
            val dateText = intent.getStringExtra(AlarmScheduler.EXTRA_TRIGGER_DATE)
            val triggerDate = dateText?.let { runCatching { LocalDate.parse(it) }.getOrNull() }
                ?: LocalDate.now(ZoneId.of("Asia/Seoul"))
            AlarmScheduler.postDueNotifications(context, ledger, triggerDate)
        }
        AlarmScheduler.scheduleNext(context, ledger)
    }
}
