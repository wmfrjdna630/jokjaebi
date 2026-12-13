package com.jokjebi.calendarbudget

import android.annotation.SuppressLint
import android.app.Activity
import android.app.AlertDialog
import android.content.ActivityNotFoundException
import android.content.Intent
import android.graphics.Insets
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.view.WindowInsets
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.BaseAdapter
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.Toast
import android.window.OnBackInvokedDispatcher
import org.json.JSONObject
import org.json.JSONTokener
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.io.OutputStream
import java.time.LocalDate
import java.time.ZoneId
import java.time.temporal.ChronoUnit
import java.util.concurrent.Executors

private const val SAVE_FILE = 1
private const val OPEN_BACKUP = 2
private const val LEGACY_URL = "https://appassets.androidplatform.net/assets/index.html"
private val SEOUL: ZoneId = ZoneId.of("Asia/Seoul")
private enum class Page(val label: String) { CALENDAR("달력"), MANAGE("관리"), SETTINGS("설정") }
private data class ScrollPosition(val page: Int, val index: Int, val offset: Int)

class MainActivity : Activity() {
    internal val ui by lazy { LedgerViews(this) }
    internal var ledger = Ledger()
        private set
    internal val today: LocalDate get() = LocalDate.now(SEOUL)

    private val store by lazy { LedgerStore(File(filesDir, "ledger.json")) }
    private val exportFile by lazy { File(cacheDir, "ledger-export") }
    private val io = Executors.newSingleThreadExecutor()
    private val handler = Handler(Looper.getMainLooper())
    private lateinit var root: LinearLayout
    private var page = Page.CALENDAR
    private var selected: String? = null
    private var history: String? = null
    private var expanded: LocalDate? = null
    private var scroller: PageScroll? = null
    private var dateList: DateList? = null
    private var renderedDay = today
    private var legacyView: WebView? = null
    private var ready = false
    private var loadError: String? = null
    private var exporting = false
    private var awaitingDestination = false

    private val clock = object : Runnable {
        override fun run() {
            if (ready && today != renderedDay) render(position())
            handler.postDelayed(this, 20_000)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        page = savedInstanceState?.getString("page")?.let(Page::valueOf) ?: Page.CALENDAR
        selected = savedInstanceState?.getString("selected")
        history = savedInstanceState?.getString("history")
        expanded = savedInstanceState?.getString("expanded")?.let(LocalDate::parse)
        awaitingDestination = savedInstanceState?.getBoolean("awaitingDestination") == true
        exporting = awaitingDestination
        if (!exporting) exportFile.delete()

        @Suppress("DEPRECATION")
        if (Build.VERSION.SDK_INT < 35) window.setDecorFitsSystemWindows(false)
        val frame = FrameLayout(this)
        frame.setBackgroundColor(Palette.paper)
        frame.setOnApplyWindowInsetsListener { view, insets ->
            val bars = WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout()
            val safe = insets.getInsets(bars)
            view.setPadding(safe.left, safe.top, safe.right, safe.bottom)
            WindowInsets.Builder(insets).setInsets(bars, Insets.NONE).setDisplayCutout(null).build()
        }
        root = ui.box()
        frame.addView(root, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        setContentView(frame)
        if (Build.VERSION.SDK_INT >= 33) {
            onBackInvokedDispatcher.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, ::goBack)
        }
        val restored = savedInstanceState?.let { ScrollPosition(it.getInt("scroll"), it.getInt("index", -1), it.getInt("offset")) }
        load(restored)
    }

    private fun load(restored: ScrollPosition?) {
        when {
            store.exists() -> {
                try {
                    ledger = store.load()
                    finishLoad(restored)
                } catch (_: Exception) {
                    loadError = "기기에 저장된 기록을 읽지 못했어요. 백업 파일을 불러올 수 있어요."
                    page = Page.SETTINGS
                    finishLoad(null)
                }
            }
            File(applicationInfo.dataDir, "app_webview").isDirectory -> migrate()
            else -> finishLoad(restored)
        }
    }

    private fun finishLoad(restored: ScrollPosition?) {
        ready = true
        selected = selected?.takeIf { key -> ledger.periods.any { it.id == key } } ?: ledger.latest?.id
        render(restored)
    }

    private fun migrate() {
        ui.add(root, ui.text("기존 기록을 불러오고 있어요.", 16).apply { ui.pad(this, 20, 24) })
        fun complete(error: Exception? = null) {
            val view = legacyView ?: return
            legacyView = null
            view.destroy()
            if (error != null) {
                loadError = "기존 기록을 옮기지 못했어요. 백업 파일을 불러올 수 있어요."
                page = Page.SETTINGS
            }
            finishLoad(null)
        }
        try {
            val view = WebView(this).also { legacyView = it }
            view.settings.javaScriptEnabled = true
            view.settings.domStorageEnabled = true
            view.settings.allowFileAccess = false
            view.settings.allowContentAccess = false
            view.webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = true

                override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse {
                    val content = if (request.url.toString() == LEGACY_URL) "<!doctype html><title></title>" else ""
                    return WebResourceResponse("text/html", "UTF-8", ByteArrayInputStream(content.toByteArray()))
                }

                override fun onPageFinished(view: WebView, url: String) {
                    if (url != LEGACY_URL || legacyView !== view) return
                    view.evaluateJavascript("localStorage.getItem('payday-calendar-v1')") { result ->
                        if (legacyView !== view) return@evaluateJavascript
                        try {
                            val raw = JSONTokener(result).nextValue()
                            if (raw is String) ledger = decodeBackup(JSONObject().put("version", 1).put("state", JSONObject(raw)))
                            else require(raw == JSONObject.NULL)
                            store.save(ledger)
                            complete()
                        } catch (error: Exception) {
                            complete(error)
                        }
                    }
                }
            }
            view.loadUrl(LEGACY_URL)
            handler.postDelayed({ if (legacyView === view) complete(IOException("WebView migration timed out")) }, 8_000)
        } catch (_: Exception) {
            if (legacyView != null) complete(IOException("WebView unavailable")) else {
                loadError = "기존 기록을 옮기지 못했어요. 백업 파일을 불러올 수 있어요."
                page = Page.SETTINGS
                finishLoad(null)
            }
        }
    }

    internal fun commit(next: Ledger, focus: LocalDate? = null, opened: Period? = null) {
        check(loadError == null) { "백업 파일을 불러온 뒤 기록을 저장할 수 있어요." }
        val restore = position()
        store.save(next)
        ledger = next
        if (opened != null) {
            page = Page.CALENDAR
            selected = opened.id
            expanded = null
        } else {
            selected = selected?.takeIf { id -> next.periods.any { it.id == id } } ?: next.latest?.id
            if (focus != null) expanded = focus
        }
        history = history?.takeIf { id -> next.periods.any { it.id == id } }
        render(if (opened == null) restore else null, focus)
    }

    private fun position(): ScrollPosition = ScrollPosition(
        scroller?.scrollY ?: 0,
        dateList?.firstVisiblePosition ?: -1,
        dateList?.getChildAt(0)?.top ?: 0,
    )

    private fun setPage(next: Page) {
        if (next == page) return
        page = next
        expanded = null
        render()
    }

    private fun openPeriod(period: Period) {
        selected = period.id
        page = Page.CALENDAR
        expanded = null
        render()
    }

    private fun render(restore: ScrollPosition? = null, focus: LocalDate? = null) {
        renderedDay = today
        root.removeAllViews()
        dateList = null
        header()
        val scroll = PageScroll(this)
        scroller = scroll
        root.addView(scroll, LinearLayout.LayoutParams(MATCH_PARENT, 0, 1f))
        val body = ui.box().apply { ui.pad(this, 16, 20, 16, 20) }
        scroll.addView(body, FrameLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        loadError?.let { ui.add(body, ui.text(it, 14, Palette.rose, true), height = WRAP_CONTENT) }
        when (page) {
            Page.CALENDAR -> renderCalendar(body, restore, focus)
            Page.MANAGE -> renderManage(body)
            Page.SETTINGS -> renderSettings(body)
        }
        if (restore != null) scroll.post { scroll.scrollTo(0, restore.page) }
    }

    private fun header() = with(ui) {
        val bar = row().apply {
            setBackgroundColor(Palette.paper)
            pad(this, 12, 7)
        }
        val brand = row().apply {
            minimumHeight = dp(44)
            background = ripple(Palette.paper, 12)
            setOnClickListener { setPage(Page.CALENDAR) }
            isFocusable = true
            contentDescription = "족제비 가계부, 달력으로 이동"
        }
        brand.addView(ImageView(this@MainActivity).apply {
            setImageResource(R.drawable.ledger_icon)
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        }, LinearLayout.LayoutParams(dp(29), dp(29)))
        weight(brand, text("족제비 가계부", 15, Palette.plum, true).apply { singleLine(this, 15, 11) }, left = 7)
        weight(bar, brand)
        for (tab in Page.entries) {
            val item = button(tab.label, compact = true) { setPage(tab) }.apply {
                isSelected = page == tab
                background = ripple(if (isSelected) Palette.pink else Palette.paper, 10)
            }
            bar.addView(item, LinearLayout.LayoutParams(WRAP_CONTENT, dp(44)))
        }
        add(root, bar)
        add(root, line(), height = 1)
    }

    private fun renderCalendar(body: LinearLayout, restore: ScrollPosition?, focus: LocalDate?) = with(ui) {
        val period = ledger.periods.firstOrNull { it.id == selected }
        val title = row()
        val names = box()
        add(names, heading(period?.title ?: "관리 월", 28))
        if (period != null) {
            add(names, text("${label(period.month)} · ${shortDate(period.start)} ~ ${shortDate(period.end)}",
                14, Palette.muted), top = 5)
        }
        weight(title, names)
        title.addView(button("+", primary = true) { periodDialog() }.apply {
            textSize = 24f
            contentDescription = "새 관리 월"
            isEnabled = loadError == null
        }, LinearLayout.LayoutParams(dp(48), dp(48)).apply { leftMargin = dp(10) })
        add(body, title)
        if (period == null) {
            val blank = panel().apply {
                minimumHeight = dp(140)
                gravity = Gravity.CENTER
            }
            add(blank, text("등록된 관리 월이 없어요.", 15, Palette.muted).apply { gravity = Gravity.CENTER })
            blank.addView(button("첫 관리 월 시작하기", primary = true) { periodDialog() }.apply {
                isEnabled = loadError == null
            }, LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT).apply {
                gravity = Gravity.CENTER_HORIZONTAL
                topMargin = dp(12)
            })
            add(body, blank, top = 18)
            return@with
        }
        val periodBar = row()
        periodBar.addView(button("관리 월 · ${label(period.month)} ▾", compact = true) {
            choosePeriod("관리 월 선택", ledger.periods.asReversed(), period.id, ::openPeriod)
        })
        periodBar.addView(button("기간 수정", compact = true) { periodDialog(period) }.apply {
            isEnabled = loadError == null
        }, LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT).apply { leftMargin = dp(8) })
        add(body, periodBar, top = 10)
        val totals = ledger.totals(period, renderedDay)
        budgetCards(body, totals)
        val toolbar = row()
        weight(toolbar, heading("날짜별 내역", 17))
        if (period.id == ledger.latest?.id) {
            toolbar.addView(button("+날짜", compact = true) { perform { commit(ledger.extend()) } })
        }
        toolbar.addView(button("＋ 거래", compact = true) { entryDialog(period) },
            LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT).apply { leftMargin = dp(6) })
        add(body, toolbar, top = 12)
        val table = box().apply {
            background = shape(Palette.white, 13, Palette.line)
            clipToOutline = true
        }
        val rowHeight = maxOf(42, (resources.configuration.fontScale * 36).toInt())
        add(table, columns(listOf("날짜", "지출", "수입", "잔액"), Palette.lavender, bold = true), height = 34)
        val carryRow = columns(
            listOf("전월 이월", "—", "—", money(period.carry)),
            Palette.white,
            bold = true,
            notes = listOf("수정"),
        ).apply {
            background = ripple(Palette.white, 0)
            isFocusable = true
            contentDescription = "전월 이월, ${money(period.carry)}, 수정"
            setOnClickListener { if (loadError == null) carryDialog(period) }
        }
        add(table, carryRow, height = rowHeight)
        val days = ledger.days(period, renderedDay)
        val list = DateList(this@MainActivity)
        dateList = list
        scroller?.dates = list
        val canRemoveDays = period.id == ledger.latest?.id
        val adapter = object : BaseAdapter() {
            override fun getCount() = days.size
            override fun getItem(position: Int) = days[position]
            override fun getItemId(position: Int) = days[position].date.toEpochDay()

            override fun getView(position: Int, convertView: View?, parent: ViewGroup): View {
                val day = getItem(position)
                val item = (convertView as? LinearLayout ?: box()).apply { removeAllViews() }
                add(item, line(), height = 1)
                val opened = day.date == expanded
                val isToday = day.date == renderedDay
                val highlight = if (isToday) Palette.pink else if (opened) Palette.paper else Palette.white
                val dayLabel = shortDate(day.date) + if (isToday) " · 오늘" else ""
                val planned = listOf(
                    "예정".takeIf { day.pendingExpense > 0 || day.pendingIncome > 0 },
                    day.pendingExpense.plannedAmount(),
                    day.pendingIncome.plannedAmount(),
                )
                val row = columns(
                    listOf(dayLabel, day.expense.orDash(), day.income.orDash(), money(day.balance)),
                    highlight, bold = isToday, amounts = true, notes = planned,
                )
                row.background = ripple(highlight, 0)
                row.isFocusable = true
                row.isSelected = opened
                row.setOnClickListener {
                    val index = list.firstVisiblePosition
                    val offset = list.getChildAt(0)?.top ?: 0
                    expanded = if (opened) null else day.date
                    notifyDataSetChanged()
                    list.setSelectionFromTop(index, offset)
                    if (!opened) {
                        list.post {
                            if (list.getChildAt(position - list.firstVisiblePosition)?.bottom ?: 0 > list.height) {
                                val rowTop = list.getChildAt(position - list.firstVisiblePosition)?.top ?: return@post
                                val space = minOf(dp(rowHeight * 4), list.height)
                                if (rowTop > list.height - space) list.setSelectionFromTop(position, list.height - space)
                            }
                        }
                    }
                }
                if (canRemoveDays && period.isAdded(day.date)) {
                    row.setOnLongClickListener {
                        if (day.date == period.end) confirmDayRemoval(period, day)
                        else message("마지막으로 추가한 날짜부터 삭제할 수 있어요.")
                        true
                    }
                }
                add(item, row, height = rowHeight - 1)
                if (opened) add(item, dayDetail(period, day))
                return item
            }
        }
        list.adapter = adapter
        add(table, list, height = rowHeight * minOf(VISIBLE_DAYS, days.size))
        add(body, table, top = 10)
        val index = restore?.index?.takeIf { it >= 0 }?.coerceAtMost(days.lastIndex)
            ?: initialDayIndex(period.start, period.end, renderedDay)
        val focusIndex = focus?.let { ChronoUnit.DAYS.between(period.start, it).toInt() }
        val focusOutside = focusIndex != null && focusIndex !in index until index + VISIBLE_DAYS - 3
        list.setSelectionFromTop(if (focusOutside) maxOf(0, checkNotNull(focusIndex) - 2) else index,
            if (focusOutside) 0 else restore?.offset ?: 0)
        footer(period, totals)
    }

    private fun budgetCards(body: LinearLayout, totals: Totals) = with(ui) {
        val cards = row()
        val fixed = panel(Palette.pink)
        add(fixed, text("남은 고정비", 14, Palette.plum, true))
        add(fixed, text(money(totals.fixedExpense), 23, bold = true).apply { singleLine(this, 23) }, top = 5)
        add(fixed, text("${totals.pending.size}건", 13, Palette.muted), top = 2)
        totals.pending.firstOrNull()?.let { next ->
            val days = ChronoUnit.DAYS.between(renderedDay, next.date)
            val description = listOf("D-$days", next.name, next.account).filter(String::isNotBlank).joinToString(" · ")
            add(fixed, text(description, 12, Palette.muted), top = 5)
        }
        val spend = panel(Palette.lavender)
        add(spend, text("소비 가능 횟수", 14, Palette.plum, true))
        add(spend, text("${totals.spends}회", 23, bold = true).apply { singleLine(this, 23) }, top = 5)
        add(spend, text("1회 ${money(ledger.spendBudget)}", 13, Palette.muted), top = 2)
        add(spend, text("자투리 ${money(totals.remainder)}", 12, Palette.muted), top = 5)
        for ((index, card) in listOf(fixed, spend).withIndex()) {
            cards.addView(card, LinearLayout.LayoutParams(0, MATCH_PARENT, 1f).apply {
                if (index > 0) leftMargin = dp(9)
            })
        }
        add(body, cards, top = 17)
        val free = row().apply {
            background = shape(Palette.white, 12, Palette.line)
            pad(this, 13, 9)
        }
        weight(free, text("자유 소비 가능 금액", 14, Palette.plum, true))
        val color = if (totals.available < 0) Palette.rose else Palette.plum
        free.addView(text(money(totals.available), 16, color, true))
        add(body, free, top = 9)
    }

    private fun columns(
        values: List<String>,
        fill: Int,
        bold: Boolean,
        amounts: Boolean = false,
        notes: List<String?> = emptyList(),
    ) = with(ui) {
        row().apply {
            setBackgroundColor(fill)
            pad(this, 10, 0)
            val widths = listOf(1.03f, 1f, 1f, 1.18f)
            for ((index, value) in values.withIndex()) {
                val color = when {
                    amounts && value == "—" -> Palette.muted
                    amounts && index == 1 -> Palette.rose
                    amounts && index == 2 -> Palette.green
                    else -> Palette.ink
                }
                val alignment = if (index == 0) Gravity.START else Gravity.END
                val main = text(value, 13, color, bold || index == 3).apply {
                    singleLine(this, 13)
                    includeFontPadding = false
                    gravity = alignment
                }
                val note = notes.getOrNull(index)
                val cell = if (note == null) main else box().apply {
                    add(this, main)
                    add(this, text(note, 11, Palette.muted).apply {
                        singleLine(this, 11, 8)
                        includeFontPadding = false
                        gravity = alignment
                    }, top = 2)
                }
                weight(this, cell, widths[index], if (index == 0) 0 else 3)
            }
        }
    }

    private fun confirmDayRemoval(period: Period, day: Day) {
        val prompt = if (day.entries.isEmpty()) {
            "${shortDate(day.date)}을 관리 기간에서 삭제할까요?"
        } else {
            "${shortDate(day.date)}과 이 날짜의 거래 ${day.entries.size}건을 함께 삭제할까요?"
        }
        AlertDialog.Builder(this).setTitle("추가 날짜 삭제")
            .setMessage(prompt)
            .setNegativeButton("취소", null)
            .setPositiveButton("삭제") { _, _ -> perform {
                val next = ledger.removeAddedDay(period.id, day.date)
                if (expanded == day.date) expanded = null
                commit(next)
            } }.show()
    }

    private fun dayDetail(period: Period, day: Day) = with(ui) {
        val detail = box().apply { setBackgroundColor(Palette.paper); pad(this, 12, 9) }
        if (day.entries.isEmpty()) add(detail, text("등록된 거래가 없어요.", 13, Palette.muted))
        for (entry in day.entries) {
            val item = row()
            val info = box()
            val showMemoAsTitle = entry.ruleId == null && entry.name == entry.kind.label && entry.memo.isNotBlank()
            add(info, text(if (showMemoAsTitle) entry.memo else entry.name, 14, bold = true))
            val type = if (entry.kind == Kind.EXPENSE && entry.ruleId != null) "소비" else entry.kind.label
            val details = buildList {
                add(type)
                if (entry.account.isNotBlank()) add(entry.account)
                if (!showMemoAsTitle && entry.memo.isNotBlank()) add(entry.memo)
            }.joinToString(" · ")
            add(info, text(details, 12, Palette.muted), top = 2)
            weight(item, info)
            val color = if (entry.kind == Kind.INCOME) Palette.green else Palette.rose
            item.addView(text(money(entry.amount), 13, color, true))
            item.addView(button("수정", compact = true) { entryDialog(period, day.date, entry) },
                LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT).apply { leftMargin = dp(8) })
            add(detail, item, top = 3)
        }
        detail.addView(button("＋ 이 날짜에 거래 추가", compact = true) { entryDialog(period, day.date) },
            LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT).apply { gravity = Gravity.END; topMargin = dp(4) })
        detail
    }

    private fun footer(period: Period, totals: Totals) = with(ui) {
        val shell = box().apply { pad(this, 16, 8, 16, 9) }
        val footer = row().apply {
            background = shape(Palette.plum, 15)
            pad(this, 10, 8)
            minimumHeight = dp(61)
        }
        weight(footer, text("${period.month.monthValue}월 합계", 13, Palette.white, true).apply { singleLine(this, 13) }, 1.03f)
        for ((title, amount) in listOf("지출" to totals.expense, "수입" to totals.income, "잔액" to totals.balance)) {
            val cell = box()
            add(cell, text(title, 11, Palette.lavender).apply { gravity = Gravity.END })
            add(cell, text(money(amount), 13, Palette.white, true).apply {
                singleLine(this, 13)
                gravity = Gravity.END
            }, top = 2)
            weight(footer, cell, if (title == "잔액") 1.18f else 1f, 3)
        }
        add(shell, footer)
        add(root, shell)
    }

    private fun renderManage(body: LinearLayout) = with(ui) {
        add(body, heading("관리", 27))
        val budget = panel()
        add(budget, heading("소비 1회 예산 관리"))
        val budgetRow = row()
        weight(budgetRow, text(money(ledger.spendBudget), 22, Palette.plum, true))
        budgetRow.addView(button("수정", compact = true, action = ::budgetDialog))
        add(budget, budgetRow, top = 5)
        add(body, budget, top = 15)
        val rules = panel()
        val title = row()
        weight(title, heading("고정비 관리"))
        title.addView(button("＋ 일정", primary = true, compact = true) { ruleDialog() })
        add(rules, title)
        if (ledger.rules.isEmpty()) add(rules, text("등록된 일정이 없어요.", 14, Palette.muted), top = 6)
        for (rule in ledger.rules) {
            add(rules, line(), top = 9, height = 1)
            val item = row()
            val info = box()
            add(info, text(rule.name, 15, bold = true))
            val schedule = if (rule.id == ledger.allowanceId) "용돈 · 관리 월 시작일" else "매월 ${rule.day}일"
            val parts = listOf(rule.kind.label, schedule, rule.account).filter(String::isNotBlank)
            add(info, text(parts.joinToString(" · "), 13, Palette.muted), top = 4)
            add(info, text(money(rule.amount), 14, Palette.plum, true), top = 3)
            weight(item, info)
            item.addView(button("수정", compact = true) { ruleDialog(rule) })
            add(rules, item, top = 8)
        }
        add(body, rules, top = 12)
    }

    private fun renderSettings(body: LinearLayout) = with(ui) {
        add(body, heading("설정", 27))
        val archive = panel()
        add(archive, heading("지난 관리 월 조회"))
        val past = ledger.periods.dropLast(1).asReversed()
        val chosen = past.firstOrNull { it.id == history } ?: past.firstOrNull()
        if (chosen == null) {
            add(archive, text("저장된 지난 관리 월이 없어요.", 14, Palette.muted), top = 8)
        } else {
            add(archive, button(label(chosen.month)) {
                choosePeriod("지난 관리 월 선택", past, chosen.id) {
                    history = it.id
                    render(position())
                }
            }, top = 8)
            add(archive, button("달력에서 보기") { openPeriod(chosen) }, top = 6)
            add(archive, button("엑셀 내보내기") {
                stageExport("jokjebi-${chosen.month}.xlsx", XLSX_MIME) { exportExcel(chosen, it) }
            }, top = 6)
        }
        add(body, archive, top = 15)
        val backup = panel()
        add(backup, heading("데이터 백업"))
        add(backup, button("JSON 내보내기") {
            val snapshot = ledger
            stageExport("jokjebi-$today.json", "application/json") { it.write(encodeBackup(snapshot).toByteArray(Charsets.UTF_8)) }
        }.apply { isEnabled = loadError == null }, top = 8)
        add(backup, button("백업 파일 불러오기", action = ::chooseBackup), top = 6)
        add(body, backup, top = 12)
    }

    private fun choosePeriod(title: String, periods: List<Period>, current: String?, select: (Period) -> Unit) {
        val names = periods.map { "${label(it.month)} · ${it.title}" }.toTypedArray()
        AlertDialog.Builder(this).setTitle(title)
            .setSingleChoiceItems(names, periods.indexOfFirst { it.id == current }) { dialog, index ->
                dialog.dismiss()
                select(periods[index])
            }
            .setNegativeButton("취소", null).show()
    }

    private fun chooseBackup() {
        pick(Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"), OPEN_BACKUP)
    }

    private fun pick(intent: Intent, code: Int): Boolean = try {
        @Suppress("DEPRECATION")
        startActivityForResult(intent, code)
        true
    } catch (_: ActivityNotFoundException) {
        message("파일 선택 화면을 열지 못했어요.")
        false
    }

    private fun stageExport(filename: String, mime: String, write: (OutputStream) -> Unit) {
        if (exporting) return
        exporting = true
        io.execute {
            val success = runCatching { exportFile.outputStream().use(write) }.isSuccess
            runOnUiThread {
                if (isDestroyed) return@runOnUiThread
                if (!success) {
                    finishExport("파일을 만들지 못했어요.")
                } else {
                    awaitingDestination = true
                    val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                        .setType(mime).putExtra(Intent.EXTRA_TITLE, filename)
                    if (!pick(intent, SAVE_FILE)) finishExport()
                }
            }
        }
    }

    @Deprecated("Uses platform document-picker result callbacks.")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        val uri = data?.data?.takeIf { resultCode == RESULT_OK && it.scheme == "content" }
        when (requestCode) {
            SAVE_FILE -> {
                awaitingDestination = false
                if (uri == null) finishExport() else saveExport(uri)
            }
            OPEN_BACKUP -> if (uri != null) readBackup(uri)
        }
    }

    private fun saveExport(uri: Uri) {
        io.execute {
            val success = runCatching {
                val output = contentResolver.openOutputStream(uri, "wt") ?: throw IOException()
                output.use { out -> exportFile.inputStream().use { it.copyTo(out) } }
            }.isSuccess
            runOnUiThread { finishExport(if (success) "파일을 저장했어요." else "파일을 저장하지 못했어요.") }
        }
    }

    private fun finishExport(result: String? = null) {
        exportFile.delete()
        awaitingDestination = false
        exporting = false
        result?.let(::message)
    }

    private fun readBackup(uri: Uri) {
        io.execute {
            val backup = runCatching {
                val input = contentResolver.openInputStream(uri) ?: throw IOException()
                input.buffered().use {
                    val limit = 32 * 1024 * 1024
                    val bytes = ByteArrayOutputStream()
                    val buffer = ByteArray(8192)
                    while (true) {
                        val count = it.read(buffer)
                        if (count == -1) break
                        require(bytes.size() + count <= limit)
                        bytes.write(buffer, 0, count)
                    }
                    decodeBackup(JSONObject(bytes.toString(Charsets.UTF_8.name()).removePrefix("\uFEFF")))
                }
            }.getOrNull()
            runOnUiThread {
                if (isDestroyed) return@runOnUiThread
                if (backup == null) {
                    message("가계부 JSON 백업을 읽지 못했어요.")
                } else {
                    AlertDialog.Builder(this).setTitle("백업 파일 불러오기")
                        .setMessage("현재 저장된 기록을 선택한 백업 파일의 내용으로 바꿀까요?")
                        .setNegativeButton("취소", null)
                        .setPositiveButton("불러오기") { _, _ -> perform {
                            store.save(backup)
                            ledger = backup
                            loadError = null
                            selected = backup.latest?.id
                            history = null
                            expanded = null
                            page = Page.CALENDAR
                            render()
                            message("백업을 불러왔어요.")
                        } }.show()
                }
            }
        }
    }

    internal fun message(value: String) = Toast.makeText(this, value, Toast.LENGTH_SHORT).show()

    private fun perform(action: () -> Unit) {
        try {
            action()
        } catch (error: IllegalArgumentException) {
            message(error.message ?: "입력 값을 확인해 주세요.")
        } catch (_: Exception) {
            message("변경 사항을 저장하지 못했어요.")
        }
    }

    private fun goBack() {
        when {
            page != Page.CALENDAR -> setPage(Page.CALENDAR)
            expanded != null -> {
                expanded = null
                render(position())
            }
            else -> finish()
        }
    }

    @SuppressLint("GestureBackNavigation") // Android 13+ uses the platform dispatcher registered in onCreate.
    @Deprecated("Back callback for Android 11 and 12.")
    override fun onBackPressed() = goBack()

    override fun onResume() {
        super.onResume()
        handler.post(clock)
    }

    override fun onPause() {
        handler.removeCallbacks(clock)
        super.onPause()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        outState.putString("page", page.name)
        outState.putString("selected", selected)
        outState.putString("history", history)
        outState.putString("expanded", expanded?.toString())
        outState.putBoolean("awaitingDestination", awaitingDestination)
        val position = position()
        outState.putInt("scroll", position.page)
        outState.putInt("index", position.index)
        outState.putInt("offset", position.offset)
        super.onSaveInstanceState(outState)
    }

    override fun onDestroy() {
        handler.removeCallbacksAndMessages(null)
        legacyView?.destroy()
        legacyView = null
        io.shutdown()
        super.onDestroy()
    }
}

private fun Long.orDash() = if (this == 0L) "—" else money(this)
private fun Long.plannedAmount() = takeIf { it > 0 }?.let { "예정 ${money(it)}" }
