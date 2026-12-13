package com.jokjebi.calendarbudget

import android.app.AlertDialog
import android.app.DatePickerDialog
import android.content.Context
import android.content.res.ColorStateList
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.widget.Button
import android.widget.CheckBox
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.NumberPicker
import android.widget.ScrollView
import android.widget.TextView
import java.time.LocalDate
import java.time.YearMonth
import java.time.ZoneId

internal fun MainActivity.periodDialog(existing: Period? = null) {
    val minimum: LocalDate
    val maximum: LocalDate
    if (existing == null) {
        minimum = FIRST_DATE
        maximum = LAST_DATE.minusDays(29)
    } else {
        val index = ledger.periods.indexOfFirst { it.id == existing.id }
        minimum = ledger.periods.getOrNull(index - 1)?.start?.plusDays(1) ?: FIRST_DATE
        maximum = ledger.periods.getOrNull(index + 1)?.start?.minusDays(1) ?: LAST_DATE.minusDays(29)
    }
    var start = existing?.start ?: run {
        val candidate = today.coerceIn(minimum, maximum)
        if (ledger.periods.none { it.start == candidate }) candidate
        else ledger.latest?.start?.plusMonths(1)?.coerceIn(minimum, maximum) ?: candidate
    }
    var month = existing?.month ?: YearMonth.from(if (start.dayOfMonth >= 25) start.plusDays(7) else start)
    var monthPicked = existing != null
    val form = Form(this, if (existing == null) "새 관리 월" else "관리 월 수정")
    lateinit var monthButton: TextView
    monthButton = form.choice("관리 연월", label(month)) {
        pickYearMonth(month) {
            month = it
            monthPicked = true
            text = label(it)
        }
    }
    val title = form.field("제목", existing?.title.orEmpty(), hint = "예: 12월 용돈")
    lateinit var carry: EditText
    var defaultCarry = existing?.carry ?: ledger.carryFor(start, today)
    form.choice("시작일", start.toString()) {
        pickDate(start, minimum, maximum) { date ->
            start = date
            text = date.toString()
            if (!monthPicked) {
                month = YearMonth.from(if (date.dayOfMonth >= 25) date.plusDays(7) else date)
                monthButton.text = label(month)
            }
            if (existing == null) {
                val revised = ledger.carryFor(start, today)
                if (carry.text.toString().trim().toLongOrNull() == defaultCarry) carry.setText(revised.toString())
                defaultCarry = revised
            }
        }
    }
    carry = form.field(
        "전월 이월금",
        defaultCarry.toString(),
        InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_SIGNED,
    ).apply { setSelectAllOnFocus(true) }
    val deleteAction: (() -> Unit)? = existing?.let { target ->
        {
            AlertDialog.Builder(this)
                .setTitle("관리 월 삭제")
                .setMessage("${label(target.month)} · ${target.title}을 삭제할까요?")
                .setNegativeButton("취소", null)
                .setPositiveButton("삭제") { _, _ ->
                    val next = ledger.deletePeriod(target.id)
                    commit(next, opened = next.latest)
                }.show()
        }
    }
    form.show(if (existing == null) "시작하기" else "저장", neutral = deleteAction?.let { "삭제" to it }) {
        val value = carry.text.toString().trim().toLongOrNull()
            ?: throw IllegalArgumentException("전월 이월금을 입력해 주세요.")
        if (existing == null) {
            val next = ledger.startPeriod(month, title.value(), start, value, today)
            commit(next, opened = next.periods.first { it.month == month })
        } else {
            val next = ledger.updatePeriod(existing.id, month, title.value(), start, value, today)
            commit(next, opened = next.periods.first { it.id == existing.id })
        }
    }
}

internal fun MainActivity.carryDialog(period: Period) {
    val form = Form(this, "전월 이월금 수정")
    form.note("${label(period.month)} · ${period.title}")
    val carry = form.field(
        "전월 이월금",
        period.carry.toString(),
        InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_SIGNED,
    ).apply { setSelectAllOnFocus(true) }
    form.show {
        val value = carry.text.toString().trim().toLongOrNull()
            ?: throw IllegalArgumentException("전월 이월금을 입력해 주세요.")
        commit(ledger.updateCarry(period.id, value))
    }
}

internal fun MainActivity.budgetDialog() {
    val form = Form(this, "소비 1회 예산 관리")
    val cost = form.amount("소비 1회 예산", ledger.spendBudget)
    form.show { commit(ledger.copy(spendBudget = cost.positiveAmount())) }
}

internal fun MainActivity.ruleDialog(rule: Rule? = null) {
    val form = Form(this, "고정비 관리")
    val name = form.field("일정 이름", rule?.name.orEmpty())
    var kind = rule?.kind ?: Kind.EXPENSE
    var day = rule?.day ?: today.dayOfMonth
    val allowance = CheckBox(this).apply {
        text = "이 수입을 용돈으로 지정"
        buttonTintList = ColorStateList.valueOf(Palette.rose)
        setTextColor(Palette.ink)
        minimumHeight = ui.dp(45)
        isChecked = rule != null && rule.id == ledger.allowanceId
        visibility = if (kind == Kind.INCOME) View.VISIBLE else View.GONE
    }
    form.choice("거래 유형", kind.label) {
        pickKind(kind) {
            kind = it
            text = it.label
            allowance.visibility = if (it == Kind.INCOME) View.VISIBLE else View.GONE
            if (it == Kind.EXPENSE) allowance.isChecked = false
        }
    }
    form.add(allowance)
    val dayButton = form.choice("매월 예정일", "${day}일") {
        val current = YearMonth.from(today)
        val calendar = if (current.lengthOfMonth() == 31) current else current.plusMonths(1)
        pickDate(calendar.atDay(day), calendar.atDay(1), calendar.atEndOfMonth(), title = "매월 예정일") {
            day = it.dayOfMonth
            text = "${day}일"
        }
    }
    fun updateDay() {
        dayButton.isEnabled = !allowance.isChecked
        dayButton.text = if (allowance.isChecked) "관리 월 시작일" else "${day}일"
    }
    allowance.setOnCheckedChangeListener { _, _ -> updateDay() }
    updateDay()
    val amount = form.amount("예상 금액", rule?.amount)
    val account = form.field("입출금 계좌", rule?.account.orEmpty())
    form.show {
        val title = name.value()
        require(title.isNotEmpty()) { "일정 이름을 입력해 주세요." }
        val updated = Rule(rule?.id ?: newId(), title, kind, day, amount.positiveAmount(), account.value())
        commit(ledger.saveRule(updated, allowance.isChecked, today))
    }
}

internal fun MainActivity.entryDialog(period: Period, day: LocalDate? = null, entry: Entry? = null) {
    val fixed = entry?.ruleId != null
    val form = Form(this, when {
        fixed -> "고정 거래 수정"
        entry != null -> "거래 수정"
        else -> "거래 추가"
    })
    var date = entry?.date ?: day ?: today.coerceIn(period.start, period.end)
    var kind = entry?.kind ?: Kind.EXPENSE
    var prepaid: Entry? = null
    val pending = if (entry == null) ledger.totals(period, today).pending else emptyList()
    lateinit var amount: EditText
    lateinit var prepayButton: Button
    prepayButton = ui.button("고정비 미리 결제") {
        val candidates = pending.filter { date < it.date }
        if (candidates.isEmpty()) {
            message("이 날짜에 미리 결제할 고정비가 없어요.")
            return@button
        }
        pickOption("고정비 미리 결제", candidates.map {
            "${shortDate(it.date)} · ${it.name} · ${money(it.amount)}"
        }, candidates.indexOf(prepaid), "일반 지출") { index ->
            prepaid = candidates.getOrNull(index)
            amount.setText(prepaid?.amount?.toString().orEmpty())
            val label = prepaid?.name?.let { "고정비 미리 결제 · $it" } ?: "고정비 미리 결제"
            prepayButton.text = label
        }
    }
    fun updatePrepay() {
        val visible = kind == Kind.EXPENSE && date <= today && pending.isNotEmpty()
        prepayButton.visibility = if (visible) View.VISIBLE else View.GONE
        val selected = prepaid ?: return
        if (!visible || date >= selected.date) {
            prepaid = null
            prepayButton.text = "고정비 미리 결제"
            amount.setText("")
        }
    }
    if (fixed || day != null && entry == null) {
        form.note("${shortDate(date)}${if (fixed) " · ${entry.name}" else ""}")
    } else {
        form.choice("날짜", date.toString()) {
            pickDate(date, period.start, period.end) {
                date = it
                text = date.toString()
                updatePrepay()
            }
        }
    }
    if (fixed) {
        form.note(listOf(entry.kind.label, entry.account).filter(String::isNotBlank).joinToString(" · "))
    } else {
        form.choice("거래 유형", kind.label) {
            pickKind(kind) {
                kind = it
                text = it.label
                updatePrepay()
            }
        }
    }
    if (entry == null) form.add(prepayButton)
    amount = form.amount("금액", entry?.amount).apply { setSelectAllOnFocus(true) }
    val memo = form.field("메모", entry?.memo.orEmpty(), hint = "예: 점심 식사, 교통비 (선택)")
    updatePrepay()
    form.show {
        val value = amount.positiveAmount()
        val memoText = memo.value()
        val selected = prepaid
        val updated = when {
            selected != null -> selected.copy(amount = value, date = date, memo = memoText)
            fixed -> entry.copy(amount = value, memo = memoText)
            entry != null -> entry.copy(
                amount = value,
                date = date,
                kind = kind,
                name = if (entry.name == entry.kind.label) kind.label else entry.name,
                memo = memoText,
            )
            else -> Entry(newId(), kind.label, kind, value, date, memo = memoText)
        }
        commit(ledger.saveEntry(period, updated, today, prepay = selected != null), focus = date)
    }
}

private class Form(private val activity: MainActivity, private val title: String) {
    private val context = android.view.ContextThemeWrapper(activity, android.R.style.Theme_Material_Light_Dialog_Alert)
    private val ui = LedgerViews(context)
    private val body = ui.box().apply {
        ui.pad(this, 22, 7, 22, 12)
        isFocusableInTouchMode = true
    }
    fun add(view: View) = ui.add(body, view, top = 10)
    fun note(value: String) = add(ui.text(value, 14, Palette.muted))
    fun amount(label: String, amount: Long?) = field(label, amount?.toString().orEmpty(), InputType.TYPE_CLASS_NUMBER)

    fun field(
        label: String,
        value: String = "",
        input: Int = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES,
        hint: String = "",
    ): EditText {
        val edit = EditText(context).apply {
            id = View.generateViewId()
            inputType = input
            setSingleLine()
            setText(value)
            if (hint.isNotEmpty()) this.hint = hint
            setTextColor(Palette.ink)
            setHintTextColor(Palette.muted)
            textSize = 16f
            background = ui.shape(Palette.white, 10, Palette.line)
            minimumHeight = ui.dp(47)
            ui.pad(this, 12, 6)
        }
        addControl(label, edit)
        return edit
    }

    fun choice(label: String, value: String, action: TextView.() -> Unit): TextView {
        val control = ui.button(value) { }.apply {
            contentDescription = "$label, $value"
            gravity = Gravity.CENTER_VERTICAL or Gravity.START
            setOnClickListener {
                action(this)
            }
        }
        control.addTextChangedListener(object : android.text.TextWatcher {
            override fun beforeTextChanged(text: CharSequence?, start: Int, count: Int, after: Int) = Unit
            override fun onTextChanged(text: CharSequence?, start: Int, before: Int, count: Int) {
                control.contentDescription = "$label, $text"
            }
            override fun afterTextChanged(text: android.text.Editable?) = Unit
        })
        addControl(label, control)
        return control
    }

    private fun addControl(label: String, view: View) {
        if (view.id == View.NO_ID) view.id = View.generateViewId()
        ui.add(body, ui.text(label, 13, Palette.plum, true).apply { labelFor = view.id }, top = 13)
        ui.add(body, view, top = 4)
    }

    fun show(save: String = "저장", neutral: Pair<String, () -> Unit>? = null, action: () -> Unit) {
        val scroll = ScrollView(context).apply { addView(body) }
        val builder = AlertDialog.Builder(context).setTitle(title).setView(scroll)
            .setNegativeButton("취소", null)
            .setPositiveButton(save, null)
        if (neutral != null) builder.setNeutralButton(neutral.first, null)
        val dialog = builder.create()
        dialog.window?.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE or
            WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_HIDDEN)
        dialog.show()
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setTextColor(Palette.rose)
        dialog.getButton(AlertDialog.BUTTON_NEGATIVE).setTextColor(Palette.plum)
        if (neutral != null) {
            dialog.getButton(AlertDialog.BUTTON_NEUTRAL).apply {
                setTextColor(Palette.muted)
                setOnClickListener {
                    dialog.dismiss()
                    neutral.second()
                }
            }
        }
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
            try {
                action()
                dialog.dismiss()
            } catch (error: IllegalArgumentException) {
                activity.message(error.message ?: "입력 값을 확인해 주세요.")
            } catch (_: Exception) {
                activity.message("변경 사항을 저장하지 못했어요.")
            }
        }
    }
}

private fun EditText.value() = text.toString().trim()
private fun EditText.positiveAmount(): Long {
    val value = value().toLongOrNull()
    require(value != null && value in 1..MAX_AMOUNT) { "1원 이상인 금액을 입력해 주세요." }
    return value
}

private fun MainActivity.pickKind(current: Kind, select: (Kind) -> Unit) {
    pickOption("거래 유형", Kind.entries.map(Kind::label), current.ordinal) { select(Kind.entries[it]) }
}

private fun Context.pickOption(
    title: String, choices: List<String>, current: Int, clear: String? = null, select: (Int) -> Unit,
) {
    val builder = AlertDialog.Builder(this).setTitle(title)
        .setSingleChoiceItems(choices.toTypedArray(), current) { dialog, index ->
            dialog.dismiss()
            select(index)
        }.setNegativeButton("취소", null)
    if (clear != null) builder.setNeutralButton(clear) { _, _ -> select(-1) }
    builder.show()
}

private fun MainActivity.pickDate(
    initial: LocalDate,
    minimum: LocalDate,
    maximum: LocalDate,
    title: String? = null,
    select: (LocalDate) -> Unit,
) {
    val zone = ZoneId.systemDefault()
    val picker = DatePickerDialog(this, { _, year, month, day ->
        select(LocalDate.of(year, month + 1, day))
    }, initial.year, initial.monthValue - 1, initial.dayOfMonth)
    picker.datePicker.minDate = minimum.atStartOfDay(zone).toInstant().toEpochMilli()
    picker.datePicker.maxDate = maximum.atStartOfDay(zone).toInstant().toEpochMilli()
    picker.datePicker.updateDate(initial.year, initial.monthValue - 1, initial.dayOfMonth)
    title?.let(picker::setTitle)
    picker.show()
}

private fun MainActivity.picker(minimum: Int, maximum: Int, initial: Int) = NumberPicker(this).apply {
    minValue = minimum
    maxValue = maximum
    value = initial
    wrapSelectorWheel = false
}

private fun MainActivity.pickYearMonth(initial: YearMonth, select: (YearMonth) -> Unit) {
    val year = picker(FIRST_DATE.year, LAST_DATE.year, initial.year)
    val month = picker(1, 12, initial.monthValue)
    val row = ui.row().apply { gravity = Gravity.CENTER; ui.pad(this, 18, 7) }
    for ((input, label) in listOf(year to "연도", month to "월")) {
        val group = ui.box().apply { gravity = Gravity.CENTER }
        ui.add(group, ui.text(label, 13, Palette.muted).apply { gravity = Gravity.CENTER })
        group.addView(input, LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT))
        ui.weight(row, group)
    }
    AlertDialog.Builder(this).setTitle("관리 연월").setView(row)
        .setNegativeButton("취소", null)
        .setPositiveButton("선택") { _, _ ->
            year.clearFocus()
            month.clearFocus()
            select(YearMonth.of(year.value, month.value))
        }.show()
}
