package com.jokjebi.calendarbudget

import android.annotation.SuppressLint
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.SharedPreferences
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.hardware.display.DisplayManager
import android.os.Build
import android.provider.Settings
import android.text.TextUtils
import android.view.Display
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.View.MeasureSpec
import android.view.WindowManager
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import android.window.OnBackInvokedDispatcher
import java.time.LocalDate
import kotlin.math.roundToInt

internal class DetectedEntryPrompts private constructor(private val context: Context) {
    private val queue = ArrayDeque<String>()
    private val overlay = OverlayPopupController(context)
    private val prefsListener = SharedPreferences.OnSharedPreferenceChangeListener { _, key ->
        if (key == DetectedEntryStore.ENTRIES_KEY) refresh()
    }
    private val screenOffReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            val config = DetectedEntryStore.config(context)
            if (config.enabled && config.displayMode == DetectionDisplay.OVERLAY && config.notifyWhileLocked) {
                DetectedEntryStore.pending(context).filter { it.id in queue }
                    .forEach { DetectedEntryNotifications.show(context, it) }
            }
            closeQueue()
        }
    }

    init {
        DetectedEntryStore.preferences(context).registerOnSharedPreferenceChangeListener(prefsListener)
        context.registerReceiver(screenOffReceiver, IntentFilter(Intent.ACTION_SCREEN_OFF))
    }

    fun present(capture: DetectedEntryStore.Capture, config: AutoDetectConfig) {
        val entry = capture.entry
        if (!capture.isNew) {
            DetectedEntryNotifications.show(context, entry, updateOnly = true)
            return
        }
        when {
            config.displayMode == DetectionDisplay.INBOX_ONLY -> Unit
            isScreenLocked(context) -> {
                if (config.notifyWhileLocked) DetectedEntryNotifications.show(context, entry)
            }
            config.displayMode == DetectionDisplay.NOTIFICATION -> DetectedEntryNotifications.show(context, entry)
            Settings.canDrawOverlays(context) -> {
                queue.addLast(entry.id)
                refresh()
            }
            else -> AppLog.w(context, "Overlay", "overlay.permission", code = "permission")
        }
    }

    fun test(config: AutoDetectConfig) {
        if (config.displayMode == DetectionDisplay.OVERLAY && !Settings.canDrawOverlays(context)) {
            AppLog.w(context, "Overlay", "overlay.permission", code = "permission")
            tell("다른 앱 위에 표시 권한을 먼저 허용해 주세요.")
            return
        }
        if (config.displayMode == DetectionDisplay.NOTIFICATION && !DetectedEntryNotifications.isAllowed(context)) {
            tell("상단 알림 권한을 먼저 허용해 주세요.")
            return
        }
        val now = System.currentTimeMillis()
        val sample = ParsedTransaction(
            "테스트 알림", DetectedDirection.EXPENSE, 12_500, "예시 가맹점",
            LocalDate.now(TransactionNotificationParser.zone),
            "[테스트 알림] 12,500원 일시불 결제 · 예시 가맹점"
        )
        val capture = DetectedEntryStore.capture(context, sample, now, test = true)
        if (capture == null) {
            tell("테스트 알림을 저장하지 못했어요.")
            return
        }
        present(capture, config)
        if (config.displayMode == DetectionDisplay.INBOX_ONLY) tell("감지 대기함에 테스트 알림을 넣었어요.")
    }

    fun configChanged(config: AutoDetectConfig) {
        if (!config.enabled || config.displayMode != DetectionDisplay.OVERLAY) closeQueue()
        if (!config.enabled || config.displayMode == DetectionDisplay.INBOX_ONLY) {
            DetectedEntryStore.pending(context).forEach { DetectedEntryNotifications.cancel(context, it.id) }
        }
    }

    private fun refresh() {
        if (queue.isEmpty()) return
        if (isScreenLocked(context) || !Settings.canDrawOverlays(context)) {
            closeQueue()
            return
        }
        val pending = DetectedEntryStore.pending(context).associateBy(DetectedEntry::id)
        queue.retainAll(pending.keys)
        val entry = queue.firstOrNull()?.let(pending::get)
        if (entry == null) {
            overlay.dismiss()
            return
        }
        val displayed = overlay.show(entry, queue.size - 1) { action ->
            when (action) {
                OverlayPopupController.Action.REGISTER -> {
                    if (isScreenLocked(context)) {
                        closeQueue()
                        return@show
                    }
                    val opened = runCatching { context.startActivity(detectedEntryIntent(context, entry.id)) }.isSuccess
                    closeQueue()
                    if (!opened) tell("앱을 열지 못했어요. 감지 대기함에서 다시 시도해 주세요.")
                }
                OverlayPopupController.Action.LATER -> {
                    queue.removeFirstOrNull()
                    overlay.dismiss()
                    refresh()
                }
                OverlayPopupController.Action.IGNORE -> {
                    if (!DetectedEntryStore.dismiss(context, entry.id)) {
                        tell("감지 건을 삭제하지 못했어요.")
                    }
                }
            }
        }
        if (!displayed) closeQueue()
    }

    private fun closeQueue() {
        queue.clear()
        overlay.dismiss()
    }

    private fun tell(message: String) = Toast.makeText(context, message, Toast.LENGTH_SHORT).show()

    companion object {
        @SuppressLint("StaticFieldLeak") // The controller holds only the application context between popups.
        private var instance: DetectedEntryPrompts? = null

        // The listener, overlay, and Activity call this on the main thread.
        fun get(context: Context): DetectedEntryPrompts =
            instance ?: DetectedEntryPrompts(context.applicationContext).also { instance = it }
    }
}

internal class OverlayPopupController(private val context: Context) {
    enum class Action { REGISTER, LATER, IGNORE }

    private val rose = Color.rgb(132, 53, 76)
    private var windowManager: WindowManager? = null
    private var root: FrameLayout? = null
    private var header: TextView? = null
    private var kindBadge: TextView? = null
    private var queueBadge: TextView? = null
    private var amount: TextView? = null
    private var merchant: TextView? = null
    private var preview: TextView? = null
    private var onAction: ((Action) -> Unit)? = null

    fun show(entry: DetectedEntry, queued: Int, onAction: (Action) -> Unit): Boolean {
        if (root == null && !attach()) return false
        this.onAction = onAction
        val transaction = entry.transaction
        header?.text = transaction.institution
        kindBadge?.apply {
            text = transaction.direction.label
            setTextColor(when (transaction.direction) {
                DetectedDirection.EXPENSE -> rose
                DetectedDirection.INCOME -> Color.rgb(40, 101, 78)
                DetectedDirection.UNKNOWN -> Color.rgb(138, 79, 13)
            })
        }
        queueBadge?.apply {
            text = context.getString(R.string.detected_popup_queue, queued)
            visibility = if (queued > 0) View.VISIBLE else View.GONE
        }
        amount?.text = detectedAmount(transaction.amount)
        merchant?.text = transaction.merchant.ifBlank { "알림 내용을 확인해 주세요." }
        preview?.text = transaction.rawText
        return true
    }

    private fun attach(): Boolean {
        val display = context.getSystemService(DisplayManager::class.java)?.getDisplay(Display.DEFAULT_DISPLAY) ?: run {
            AppLog.w(context, "Overlay", "overlay.display", code = "unavailable")
            return false
        }
        val windowType = WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        return try {
            val windowContext = context.createDisplayContext(display).createWindowContext(windowType, null)
            val manager = windowContext.getSystemService(WindowManager::class.java)
            val frame = buildView(windowContext)
            val params = WindowManager.LayoutParams(
                WindowManager.LayoutParams.MATCH_PARENT, WindowManager.LayoutParams.MATCH_PARENT, windowType,
                WindowManager.LayoutParams.FLAG_ALT_FOCUSABLE_IM or WindowManager.LayoutParams.FLAG_SECURE,
                PixelFormat.TRANSLUCENT
            ).apply { title = "감지된 거래 등록" }
            manager.addView(frame, params)
            root = frame
            windowManager = manager
            true
        } catch (error: WindowManager.BadTokenException) {
            AppLog.e(context, "Overlay", "overlay.display", error)
            dismiss()
            false
        } catch (error: WindowManager.InvalidDisplayException) {
            AppLog.e(context, "Overlay", "overlay.display", error)
            dismiss()
            false
        } catch (error: SecurityException) {
            AppLog.e(context, "Overlay", "overlay.display", error)
            dismiss()
            false
        }
    }

    private fun buildView(windowContext: Context): FrameLayout {
        val density = windowContext.resources.displayMetrics.density
        fun dp(value: Int) = (value * density).roundToInt()
        val ink = Color.rgb(44, 34, 38)
        val muted = Color.rgb(105, 82, 90)
        fun round(color: Int, radius: Int) = GradientDrawable().apply {
            setColor(color)
            cornerRadius = dp(radius).toFloat()
        }
        fun label(size: Float, color: Int, bold: Boolean = false) = TextView(windowContext).apply {
            textSize = size
            setTextColor(color)
            if (bold) setTypeface(typeface, Typeface.BOLD)
        }

        val panel = LinearLayout(windowContext).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(18), dp(20), dp(14))
            background = round(Color.rgb(255, 250, 251), 20)
            elevation = dp(8).toFloat()
            accessibilityPaneTitle = "감지된 거래 등록"
        }
        header = label(14f, rose, true).also { panel.addView(it) }
        val badges = LinearLayout(windowContext)
        kindBadge = label(12f, rose, true).apply {
            background = round(Color.rgb(245, 232, 238), 8)
            setPadding(dp(7), dp(3), dp(7), dp(3))
        }.also { badges.addView(it) }
        queueBadge = label(12f, muted, true).apply {
            setPadding(dp(8), dp(3), 0, dp(3))
        }.also { badges.addView(it) }
        panel.addView(badges, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(4) })
        amount = label(30f, ink, true).also { panel.addView(it) }
        merchant = label(16f, ink).apply {
            maxLines = 2
            ellipsize = TextUtils.TruncateAt.END
        }.also { panel.addView(it) }
        preview = label(13f, muted).apply {
            setPadding(dp(10), dp(7), dp(10), dp(7))
            maxLines = 2
            ellipsize = TextUtils.TruncateAt.END
            background = round(Color.rgb(246, 235, 240), 10)
        }.also { panel.addView(it, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(10) }) }
        val buttons = LinearLayout(windowContext)
        val actions = listOf(Action.REGISTER to "등록", Action.LATER to "나중에", Action.IGNORE to "무시")
        for ((action, description) in actions) {
            val button = Button(windowContext).apply {
                text = description
                minWidth = 0
                minimumWidth = 0
                minHeight = dp(48)
                setPadding(0, 0, 0, 0)
                setTextColor(if (action == Action.REGISTER) Color.WHITE else rose)
                background = round(if (action == Action.REGISTER) rose else Color.rgb(245, 232, 238), 10)
                setOnClickListener { onAction?.invoke(action) }
            }
            buttons.addView(button, LinearLayout.LayoutParams(0, -2, 1f).apply {
                if (action != Action.REGISTER) marginStart = dp(6)
            })
        }
        panel.addView(buttons, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(12) })

        return object : FrameLayout(windowContext) {
            override fun onAttachedToWindow() {
                super.onAttachedToWindow()
                if (Build.VERSION.SDK_INT >= 33) {
                    findOnBackInvokedDispatcher()?.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT) {}
                }
            }

            override fun dispatchKeyEvent(event: KeyEvent): Boolean =
                event.keyCode == KeyEvent.KEYCODE_BACK || super.dispatchKeyEvent(event)
        }.apply {
            setBackgroundColor(0x66000000)
            isClickable = true
            val scroll = object : ScrollView(windowContext) {
                override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
                    val width = minOf(MeasureSpec.getSize(widthMeasureSpec), dp(380))
                    super.onMeasure(MeasureSpec.makeMeasureSpec(width, MeasureSpec.EXACTLY), heightMeasureSpec)
                }
            }.apply {
                clipToPadding = false
                setPadding(0, dp(12), 0, dp(12))
                addView(panel)
            }
            addView(scroll, FrameLayout.LayoutParams(-1, -2, Gravity.CENTER).apply {
                leftMargin = dp(16)
                rightMargin = dp(16)
            })
            setOnApplyWindowInsetsListener { view, insets ->
                val safe = insets.getInsets(android.view.WindowInsets.Type.systemBars() or android.view.WindowInsets.Type.displayCutout())
                view.setPadding(safe.left, safe.top, safe.right, safe.bottom)
                insets
            }
        }
    }

    fun dismiss() {
        root?.let { frame ->
            try {
                windowManager?.removeViewImmediate(frame)
            } catch (_: IllegalArgumentException) {
                // The system can remove the window when the overlay permission is revoked.
            }
        }
        root = null
        windowManager = null
        header = null
        kindBadge = null
        queueBadge = null
        amount = null
        merchant = null
        preview = null
        onAction = null
    }
}
