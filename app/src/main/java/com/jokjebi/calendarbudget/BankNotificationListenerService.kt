package com.jokjebi.calendarbudget

import android.app.Notification
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification

class BankNotificationListenerService : NotificationListenerService() {
    override fun onNotificationPosted(sbn: StatusBarNotification) {
        val notification = sbn.notification
        if (sbn.packageName == packageName ||
            notification.flags and (Notification.FLAG_ONGOING_EVENT or Notification.FLAG_GROUP_SUMMARY) != 0
        ) return

        val config = DetectedEntryStore.config(this)
        if (!config.enabled || config.enabledPackages?.contains(sbn.packageName) == false) return
        val extras = notification.extras
        val title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString().orEmpty()
        val body = extras.getCharSequence(Notification.EXTRA_BIG_TEXT)?.toString()?.takeIf(String::isNotBlank)
            ?: extras.getCharSequence(Notification.EXTRA_TEXT)?.toString()?.takeIf(String::isNotBlank)
            ?: messageText(notification)
            ?: return
        val transaction = runCatching {
            TransactionNotificationParser.parse(sbn.packageName, title, body, sbn.postTime, config.allowKakaoAlimTalk)
        }.onFailure { AppLog.e(this, "AutoDetect", "detect.parse", it) }.getOrNull() ?: return
        val capture = DetectedEntryStore.capture(this, transaction, sbn.postTime) ?: return
        DetectedEntryPrompts.get(this).present(capture, config)
    }

    @Suppress("DEPRECATION")
    private fun messageText(notification: Notification): String? {
        val messages = notification.extras.getParcelableArray(Notification.EXTRA_MESSAGES) ?: return null
        return Notification.MessagingStyle.Message.getMessagesFromBundleArray(messages).lastOrNull()?.text?.toString()
    }
}
