package com.jokjebi.calendarbudget

import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Rect
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.text.TextUtils
import android.util.TypedValue
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ListView
import android.widget.ScrollView
import android.widget.TextView
import java.text.NumberFormat
import java.time.LocalDate
import java.time.YearMonth
import java.util.Locale
import kotlin.math.roundToInt

internal object Palette {
    val paper = Color.rgb(251, 246, 247)
    val white = Color.WHITE
    val ink = Color.rgb(46, 28, 34)
    val muted = Color.rgb(104, 82, 92)
    val plum = Color.rgb(81, 38, 50)
    val rose = Color.rgb(132, 53, 76)
    val pink = Color.rgb(248, 229, 233)
    val lavender = Color.rgb(242, 220, 228)
    val line = Color.rgb(234, 216, 222)
    val green = Color.rgb(40, 101, 78)
}

internal fun money(value: Long) = NumberFormat.getIntegerInstance(Locale.KOREA).format(value) + "원"
internal fun shortDate(date: LocalDate) = "${date.monthValue}/${date.dayOfMonth}"
internal fun label(month: YearMonth) = "${month.year}년 ${month.monthValue}월"

internal class LedgerViews(val context: Context) {
    fun dp(value: Int) = (value * context.resources.displayMetrics.density).roundToInt()

    fun box(orientation: Int = LinearLayout.VERTICAL) = LinearLayout(context).apply {
        this.orientation = orientation
        if (orientation == LinearLayout.HORIZONTAL) gravity = Gravity.CENTER_VERTICAL
    }

    fun row() = box(LinearLayout.HORIZONTAL)

    fun pad(view: View, left: Int, top: Int, right: Int = left, bottom: Int = top) {
        view.setPadding(dp(left), dp(top), dp(right), dp(bottom))
    }

    fun add(parent: LinearLayout, child: View, top: Int = 0, height: Int = WRAP_CONTENT) {
        parent.addView(child, LinearLayout.LayoutParams(
            MATCH_PARENT, if (height < 0) height else dp(height),
        ).apply { topMargin = dp(top) })
    }

    fun weight(parent: LinearLayout, child: View, weight: Float = 1f, left: Int = 0) {
        parent.addView(child, LinearLayout.LayoutParams(0, WRAP_CONTENT, weight).apply { leftMargin = dp(left) })
    }

    fun text(value: String, size: Int, color: Int = Palette.ink, bold: Boolean = false) = TextView(context).apply {
        text = value
        textSize = size.toFloat()
        setTextColor(color)
        if (bold) typeface = Typeface.create("sans-serif", Typeface.BOLD)
    }

    fun singleLine(view: TextView, maxSize: Int, minSize: Int = 10) {
        view.maxLines = 1
        view.ellipsize = TextUtils.TruncateAt.END
        view.setAutoSizeTextTypeUniformWithConfiguration(minSize, maxSize, 1, TypedValue.COMPLEX_UNIT_SP)
    }

    fun heading(value: String, size: Int = 19) = text(value, size, bold = true).apply { isAccessibilityHeading = true }

    fun shape(fill: Int, corner: Int = 0, line: Int? = null) = GradientDrawable().apply {
        setColor(fill)
        cornerRadius = dp(corner).toFloat()
        if (line != null) setStroke(dp(1), line)
    }

    fun ripple(fill: Int, corner: Int, line: Int? = null) = RippleDrawable(
        ColorStateList.valueOf(0x2284354C), shape(fill, corner, line), shape(Palette.white, corner),
    )

    fun button(value: String, primary: Boolean = false, compact: Boolean = false, action: () -> Unit) =
        Button(context).apply {
            text = value
            isAllCaps = false
            textSize = if (compact) 13f else 14f
            typeface = Typeface.create("sans-serif", Typeface.BOLD)
            setTextColor(if (primary) Palette.white else Palette.plum)
            minWidth = 0
            minimumWidth = 0
            minHeight = dp(44)
            minimumHeight = dp(44)
            maxLines = 1
            stateListAnimator = null
            background = ripple(if (primary) Palette.plum else Palette.white, 12, if (primary) null else Palette.line)
            pad(this, if (compact) 11 else 14, 0)
            setOnClickListener { action() }
        }

    fun panel(color: Int = Palette.white) = box().apply {
        background = shape(color, 17, Palette.line)
        pad(this, 16, 15)
    }

    fun line() = View(context).apply { setBackgroundColor(Palette.line) }
}

internal class PageScroll(context: Context) : ScrollView(context) {
    var dates: DateList? = null
    private var scrollingDates = false
    private val visibleDates = Rect()

    init {
        isFillViewport = false
        isVerticalScrollBarEnabled = false
    }

    override fun onInterceptTouchEvent(event: MotionEvent): Boolean {
        if (event.actionMasked == MotionEvent.ACTION_DOWN) {
            val list = dates
            scrollingDates = list != null && list.getGlobalVisibleRect(visibleDates) &&
                visibleDates.contains(event.rawX.toInt(), event.rawY.toInt()) &&
                event.rawX < visibleDates.left + list.width / 2f
        }
        return !scrollingDates && super.onInterceptTouchEvent(event)
    }
}

internal class DateList(context: Context) : ListView(context) {
    private var left = false

    init {
        divider = null
        dividerHeight = 0
        isNestedScrollingEnabled = false
        isVerticalScrollBarEnabled = false
        overScrollMode = OVER_SCROLL_NEVER
        isFocusable = true
    }

    override fun dispatchTouchEvent(event: MotionEvent): Boolean {
        if (event.actionMasked == MotionEvent.ACTION_DOWN) left = event.x < width / 2f
        return super.dispatchTouchEvent(event)
    }

    override fun onInterceptTouchEvent(event: MotionEvent): Boolean =
        left && super.onInterceptTouchEvent(event)

    override fun onTouchEvent(event: MotionEvent): Boolean = left && super.onTouchEvent(event)
}
