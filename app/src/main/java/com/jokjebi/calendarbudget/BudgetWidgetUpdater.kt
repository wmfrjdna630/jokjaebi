package com.jokjebi.calendarbudget

import android.app.AlarmManager
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Build
import android.util.SizeF
import android.view.View
import android.widget.RemoteViews
import java.io.File
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId
import java.time.ZonedDateTime
import java.util.concurrent.Executors

internal val ACTION_WIDGET_QUICK_ADD: String = "${BuildConfig.APPLICATION_ID}.ACTION_WIDGET_QUICK_ADD"
internal val ACTION_WIDGET_MIDNIGHT_REFRESH: String = "${BuildConfig.APPLICATION_ID}.ACTION_WIDGET_MIDNIGHT_REFRESH"

internal object BudgetWidgetUpdater {
    private const val REQ_OPEN_APP = 2001
    private const val REQ_QUICK_ADD = 2002
    private const val REQ_MIDNIGHT_REFRESH = 2003
    private val SEOUL: ZoneId = ZoneId.of("Asia/Seoul")
    private val executor = Executors.newSingleThreadExecutor()

    fun refreshAll(context: Context, onComplete: (() -> Unit)? = null) {
        if (BuildConfig.IS_ADMIN_APP) {
            onComplete?.invoke()
            return
        }
        val appContext = context.applicationContext
        executor.execute {
            try {
                updateAllSync(appContext)
            } catch (error: RuntimeException) {
                AppLog.e(appContext, "App", "widget.update", error)
            } finally {
                onComplete?.invoke()
            }
        }
    }

    fun canRequestPin(context: Context): Boolean {
        if (BuildConfig.IS_ADMIN_APP) return false
        return runCatching {
            AppWidgetManager.getInstance(context)?.isRequestPinAppWidgetSupported == true
        }.getOrDefault(false)
    }

    fun requestPin(context: Context): Boolean {
        if (!canRequestPin(context)) return false
        return runCatching {
            val manager = AppWidgetManager.getInstance(context) ?: return false
            val provider = ComponentName(context, BudgetWidgetProvider::class.java)
            manager.requestPinAppWidget(provider, null, null)
        }.getOrDefault(false)
    }

    fun cancelMidnightAlarm(context: Context) {
        val alarmManager = context.getSystemService(AlarmManager::class.java) ?: return
        val existing = midnightPendingIntent(context, PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE)
        if (existing != null) {
            alarmManager.cancel(existing)
            existing.cancel()
        }
    }

    private fun updateAllSync(context: Context) {
        val manager = AppWidgetManager.getInstance(context) ?: return
        val provider = ComponentName(context, BudgetWidgetProvider::class.java)
        val widgetIds = manager.getAppWidgetIds(provider)
        if (widgetIds.isEmpty()) {
            cancelMidnightAlarm(context)
            return
        }

        val store = LedgerStore(File(context.filesDir, "ledger.json"))
        val ledger = if (!store.exists()) {
            Ledger()
        } else {
            runCatching { store.load() }.getOrElse { error ->
                AppLog.e(context, "Ledger", "ledger.load", error)
                Ledger()
            }
        }
        val pendingDetectedCount = runCatching { DetectedEntryStore.pending(context).size }.getOrDefault(0)
        val config = WidgetConfigStore.load(context)
        val today = LocalDate.now(SEOUL)
        val snapshot = BudgetWidgetSnapshot.from(ledger, today, pendingDetectedCount, config)

        for (widgetId in widgetIds) {
            val views = buildResponsiveViews(context, manager, widgetId, snapshot, config)
            manager.updateAppWidget(widgetId, views)
        }
        scheduleMidnightAlarm(context)
    }

    private fun buildResponsiveViews(
        context: Context,
        manager: AppWidgetManager,
        widgetId: Int,
        snapshot: BudgetWidgetSnapshot,
        config: WidgetConfig,
    ): RemoteViews {
        val compact = bindViews(context, R.layout.widget_budget_bar_compact, snapshot, config, compact = true, expanded = false)
        val standard = bindViews(context, R.layout.widget_budget_bar, snapshot, config, compact = false, expanded = false)
        val expanded = bindViews(context, R.layout.widget_budget_bar_expanded, snapshot, config, compact = false, expanded = true)

        if (Build.VERSION.SDK_INT >= 31) {
            return RemoteViews(
                mapOf(
                    SizeF(180f, 50f) to compact,
                    SizeF(305f, 50f) to standard,
                    SizeF(180f, 112f) to expanded,
                ),
            )
        }

        val options = manager.getAppWidgetOptions(widgetId)
        val minWidth = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 320)
        val minHeight = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 64)
        return when {
            minHeight >= 112 -> expanded
            minWidth < 305 -> compact
            else -> standard
        }
    }

    private fun bindViews(
        context: Context,
        layoutRes: Int,
        snapshot: BudgetWidgetSnapshot,
        config: WidgetConfig,
        compact: Boolean,
        expanded: Boolean,
    ): RemoteViews {
        val views = RemoteViews(context.packageName, layoutRes)

        val bgRes = when (config.themeStyle) {
            WidgetThemeStyle.SOLID -> R.drawable.widget_bg_solid
            WidgetThemeStyle.TRANSLUCENT -> R.drawable.widget_bg_translucent
        }
        views.setInt(R.id.widget_root, "setBackgroundResource", bgRes)

        views.setViewVisibility(R.id.widget_test_badge, if (BuildConfig.IS_TEST_ENV) View.VISIBLE else View.GONE)
        views.setTextViewText(R.id.widget_header, snapshot.headerLabel)

        val badgeText = if (compact) snapshot.microBadgeCompactText else snapshot.microBadgeText
        if (badgeText.isNotEmpty()) {
            views.setViewVisibility(R.id.widget_micro_badge, View.VISIBLE)
            views.setTextViewText(R.id.widget_micro_badge, badgeText)
            views.setInt(
                R.id.widget_micro_badge,
                "setBackgroundResource",
                if (snapshot.microBadgeAmber) R.drawable.widget_badge_amber else R.drawable.widget_badge_rose,
            )
            setTextColorRes(
                context,
                views,
                R.id.widget_micro_badge,
                if (snapshot.microBadgeAmber) R.color.widget_badge_amber_text else R.color.widget_badge_rose_text,
            )
        } else {
            views.setViewVisibility(R.id.widget_micro_badge, View.GONE)
        }

        views.setTextViewText(R.id.widget_amount, snapshot.amountText)
        val amountColorRes = when (snapshot.tone) {
            BudgetWidgetTone.OVER_BUDGET -> R.color.widget_danger
            BudgetWidgetTone.CAUTION -> R.color.widget_amber
            BudgetWidgetTone.PERIOD_ENDED, BudgetWidgetTone.EMPTY, BudgetWidgetTone.HIDDEN -> R.color.widget_muted
            BudgetWidgetTone.NORMAL -> R.color.widget_ink
        }
        setTextColorRes(context, views, R.id.widget_amount, amountColorRes)

        val (pillBgRes, pillTextColorRes) = when (snapshot.tone) {
            BudgetWidgetTone.OVER_BUDGET -> R.drawable.widget_pill_danger to R.color.widget_pill_danger_text
            BudgetWidgetTone.CAUTION -> R.drawable.widget_pill_amber to R.color.widget_pill_amber_text
            BudgetWidgetTone.PERIOD_ENDED, BudgetWidgetTone.EMPTY, BudgetWidgetTone.HIDDEN ->
                R.drawable.widget_pill_muted to R.color.widget_pill_muted_text
            BudgetWidgetTone.NORMAL -> R.drawable.widget_pill_normal to R.color.widget_pill_normal_text
        }
        views.setInt(R.id.widget_count_pill, "setBackgroundResource", pillBgRes)
        views.setTextViewText(R.id.widget_count, snapshot.countText)
        setTextColorRes(context, views, R.id.widget_count, pillTextColorRes)

        val subText = if (compact) snapshot.countSubCompactText else snapshot.countSubText
        views.setTextViewText(R.id.widget_count_sub, subText)
        setTextColorRes(context, views, R.id.widget_count_sub, pillTextColorRes)

        if (expanded) {
            views.setTextViewText(R.id.widget_footer, snapshot.expandedFooterText)
        }

        views.setContentDescription(R.id.widget_root, snapshot.contentDescription)

        val openAppIntent = Intent(context, MainActivity::class.java).apply {
            action = Intent.ACTION_MAIN
            addCategory(Intent.CATEGORY_LAUNCHER)
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
        }
        val openAppPendingIntent = PendingIntent.getActivity(
            context,
            REQ_OPEN_APP,
            openAppIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        views.setOnClickPendingIntent(R.id.widget_root, openAppPendingIntent)

        val quickAddIntent = Intent(context, MainActivity::class.java).apply {
            action = ACTION_WIDGET_QUICK_ADD
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
        }
        val quickAddPendingIntent = PendingIntent.getActivity(
            context,
            REQ_QUICK_ADD,
            quickAddIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        views.setOnClickPendingIntent(R.id.widget_plus_btn, quickAddPendingIntent)

        return views
    }

    private fun setTextColorRes(context: Context, views: RemoteViews, viewId: Int, colorRes: Int) {
        if (Build.VERSION.SDK_INT >= 31) {
            views.setColor(viewId, "setTextColor", colorRes)
        } else {
            views.setTextColor(viewId, context.getColor(colorRes))
        }
    }

    private fun scheduleMidnightAlarm(context: Context) {
        val alarmManager = context.getSystemService(AlarmManager::class.java) ?: return
        val nextMidnight = ZonedDateTime.of(
            LocalDate.now(SEOUL).plusDays(1),
            LocalTime.of(0, 0, 5),
            SEOUL,
        )
        val pendingIntent = midnightPendingIntent(
            context,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        ) ?: return
        alarmManager.setAndAllowWhileIdle(AlarmManager.RTC, nextMidnight.toInstant().toEpochMilli(), pendingIntent)
    }

    private fun midnightPendingIntent(context: Context, flags: Int): PendingIntent? {
        val intent = Intent(context, BudgetWidgetProvider::class.java).apply {
            action = ACTION_WIDGET_MIDNIGHT_REFRESH
        }
        return PendingIntent.getBroadcast(context, REQ_MIDNIGHT_REFRESH, intent, flags)
    }
}

