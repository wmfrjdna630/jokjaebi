package com.jokjebi.calendarbudget

import java.text.NumberFormat
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.YearMonth
import java.time.temporal.ChronoUnit
import java.util.Locale
import java.util.UUID

internal const val VISIBLE_DAYS = 11
internal const val MAX_AMOUNT = 999_999_999_999L
internal const val REMINDER_TIME_VERSION = 2
internal val FIRST_DATE: LocalDate = LocalDate.of(1900, 1, 1)
internal val LAST_DATE: LocalDate = LocalDate.of(9999, 12, 31)

private val KR_FIXED_HOLIDAYS = setOf(
    "01-01", "03-01", "05-05", "06-06", "08-15", "10-03", "10-09", "12-25",
)
private val KR_SUBSTITUTE_SOLAR = setOf(
    "03-01", "05-05", "08-15", "10-03", "10-09", "12-25",
)
private val KR_EXTRA_HOLIDAYS = setOf(
    // 2025
    "2025-01-27", "2025-01-28", "2025-01-29", "2025-01-30",
    "2025-03-03", "2025-05-06", "2025-06-03",
    "2025-10-05", "2025-10-06", "2025-10-07", "2025-10-08",
    // 2026
    "2026-02-16", "2026-02-17", "2026-02-18",
    "2026-03-02", "2026-05-24", "2026-05-25", "2026-06-03",
    "2026-08-17", "2026-09-24", "2026-09-25", "2026-09-26", "2026-10-05",
    // 2027
    "2027-02-06", "2027-02-07", "2027-02-08", "2027-02-09",
    "2027-05-13", "2027-08-16",
    "2027-09-14", "2027-09-15", "2027-09-16",
    "2027-10-04", "2027-10-11", "2027-12-27",
    // 2028
    "2028-01-26", "2028-01-27", "2028-01-28",
    "2028-04-12", "2028-05-02",
    "2028-10-02", "2028-10-03", "2028-10-04", "2028-10-05",
    // 2029
    "2029-02-12", "2029-02-13", "2029-02-14",
    "2029-05-07", "2029-05-20", "2029-05-21",
    "2029-09-21", "2029-09-22", "2029-09-23", "2029-09-24",
    // 2030
    "2030-02-02", "2030-02-03", "2030-02-04", "2030-02-05",
    "2030-05-06", "2030-05-09", "2030-06-05",
    "2030-09-11", "2030-09-12", "2030-09-13",
)

internal fun isHoliday(date: LocalDate): Boolean {
    if (date.dayOfWeek == DayOfWeek.SATURDAY || date.dayOfWeek == DayOfWeek.SUNDAY) return true
    val iso = date.toString()
    if (iso.substring(5) in KR_FIXED_HOLIDAYS) return true
    if (iso in KR_EXTRA_HOLIDAYS) return true
    if (date.year > 2030 && date.dayOfWeek == DayOfWeek.MONDAY) {
        val sunMmdd = date.minusDays(1).toString().substring(5)
        val satMmdd = date.minusDays(2).toString().substring(5)
        if (sunMmdd in KR_SUBSTITUTE_SOLAR || satMmdd in KR_SUBSTITUTE_SOLAR) return true
    }
    return false
}

internal fun nextBusinessDay(date: LocalDate): LocalDate {
    var cur = date
    var guard = 0
    while (guard < 31 && isHoliday(cur) && cur < LAST_DATE) {
        cur = cur.plusDays(1)
        guard++
    }
    return cur
}

internal fun weekdayShort(date: LocalDate): String = when (date.dayOfWeek) {
    DayOfWeek.SUNDAY -> "일"
    DayOfWeek.MONDAY -> "월"
    DayOfWeek.TUESDAY -> "화"
    DayOfWeek.WEDNESDAY -> "수"
    DayOfWeek.THURSDAY -> "목"
    DayOfWeek.FRIDAY -> "금"
    DayOfWeek.SATURDAY -> "토"
}

internal fun bizDayLabel(date: LocalDate): String = "${date.monthValue}/${date.dayOfMonth}(${weekdayShort(date)})"

internal fun effectiveDueDate(rule: Rule, month: YearMonth): Pair<LocalDate, LocalDate> {
    val due = month.atDay(minOf(rule.day, month.lengthOfMonth()))
    val date = if (rule.kind == Kind.EXPENSE && rule.shiftHoliday) nextBusinessDay(due) else due
    return due to date
}

internal enum class Kind(val label: String) {
    EXPENSE("지출"), INCOME("수입")
}

internal data class ReminderSettings(
    val enabled: Boolean = true,
    val hour: Int = 9,
    val minute: Int = 0,
    val dayBefore: Boolean = true,
    val sameDay: Boolean = true,
    val defaultHourVersion: Int = REMINDER_TIME_VERSION,
)

internal data class Rule(
    val id: String,
    val name: String,
    val kind: Kind,
    val day: Int,
    val amount: Long,
    val account: String,
    val variable: Boolean = false,
    val shiftHoliday: Boolean = false,
    val notify: Boolean = kind == Kind.EXPENSE,
)

internal data class ScheduledNotification(
    val notifIdKey: String,
    val text: String,
    val triggerDate: LocalDate,
)

internal data class Entry(
    val id: String,
    val name: String,
    val kind: Kind,
    val amount: Long,
    val date: LocalDate,
    val account: String = "",
    val ruleId: String? = null,
    val due: LocalDate? = null,
    val memo: String = "",
    val unconfirmed: Boolean = false,
) {
    val occurrence: Pair<String, YearMonth>?
        get() = due?.let { checkNotNull(ruleId) to YearMonth.from(it) }
}

internal data class Period(
    val id: String,
    val month: YearMonth,
    val title: String,
    val start: LocalDate,
    val end: LocalDate,
    val carry: Long,
    val entries: List<Entry> = emptyList(),
    val rules: List<Rule> = emptyList(),
    val allowanceId: String? = null,
    val extensionDays: Int = 0,
    val skippedOccurrences: List<String> = emptyList(),
)

internal data class Totals(
    val income: Long,
    val expense: Long,
    val balance: Long,
    val pending: List<Entry>,
    val fixedExpense: Long,
    val planned: List<Entry>,
    val plannedExpense: Long,
    val unconfirmed: List<Entry>,
    val available: Long,
    val spends: Long,
    val remainder: Long,
)

internal data class Day(
    val date: LocalDate,
    val expense: Long,
    val income: Long,
    val balance: Long,
    val entries: List<Entry>,
    val pendingExpense: Long,
    val pendingFixedExpense: Long,
    val pendingPlannedExpense: Long,
    val pendingIncome: Long,
    val hasUnconfirmed: Boolean,
)

internal data class Ledger(
    val periods: List<Period> = emptyList(),
    val rules: List<Rule> = emptyList(),
    val allowanceId: String? = null,
    val spendBudget: Long = 50_000L,
    val reminder: ReminderSettings = ReminderSettings(),
) {
    val latest get() = periods.lastOrNull()

    fun carryFor(start: LocalDate, today: LocalDate, excludingPeriodId: String? = null): Long {
        val candidate = periods.filter { it.id != excludingPeriodId }
        val prevIndex = candidate.indexOfLast { it.start < start }
        if (prevIndex < 0) return 0L
        return totals(close(candidate[prevIndex], start), today).balance
    }

    fun startPeriod(month: YearMonth, title: String, start: LocalDate, carry: Long, today: LocalDate): Ledger {
        require(start in FIRST_DATE..LAST_DATE) { "올바른 시작일을 선택해 주세요." }
        require(periods.none { it.start == start }) { "이미 같은 시작일의 관리 월이 있어요." }
        require(periods.none { it.month == month }) { "이미 저장된 관리 연월이에요." }
        require(title.isNotBlank()) { "제목을 입력해 주세요." }
        require(carry in -MAX_AMOUNT..MAX_AMOUNT) { "올바른 전월 이월금을 입력해 주세요." }

        val prevIndex = periods.indexOfLast { it.start < start }
        val previous = periods.getOrNull(prevIndex)
        val nextExisting = periods.getOrNull(prevIndex + 1)
        val defaultEnd = minOf(LAST_DATE, start.plusDays(29))
        val end = nextExisting?.let { minOf(defaultEnd, it.start.minusDays(1)) } ?: defaultEnd
        require(end >= start) { "다음 관리 월과 날짜가 겹쳐요." }

        val before = if (prevIndex > 0) periods.take(prevIndex) else emptyList()
        val after = if (nextExisting != null) periods.drop(prevIndex + 1) else emptyList()
        val closed = previous?.let { close(it, start) }
        val history = before + listOfNotNull(closed)
        val displaced = previous?.entries.orEmpty().filter {
            it.date >= start && (it.ruleId == null || it.date <= today)
        }
        require(displaced.none { it.date > end }) { "새 기간 뒤에 옮길 거래가 있어요. 기존 거래 날짜를 먼저 확인해 주세요." }

        val allowance = rules.firstOrNull { it.id == allowanceId && it.kind == Kind.INCOME }
        val onStart = displaced.firstOrNull { allowance != null && it.ruleId == allowance.id && it.date == start }
        val moved = displaced.filterNot { it.id == onStart?.id }
        val allowanceEntry = allowance?.let {
            onStart?.copy(due = null) ?: Entry(
                newId(), it.name, it.kind, it.amount, start, it.account, it.id,
                unconfirmed = it.variable,
            )
        }
        val next = Period(
            newId(), month, title.trim(), start, end, carry,
            moved + listOfNotNull(allowanceEntry), rules, allowance?.id,
        )
        return copy(periods = history + seed(next, start, end, history + after) + after)
    }

    fun updateCarry(periodId: String, carry: Long): Ledger {
        require(carry in -MAX_AMOUNT..MAX_AMOUNT) { "올바른 전월 이월금을 입력해 주세요." }
        val current = periods.first { it.id == periodId }
        return replace(current.copy(carry = carry))
    }

    fun updatePeriod(
        periodId: String,
        month: YearMonth,
        title: String,
        start: LocalDate,
        end: LocalDate,
        carry: Long,
        today: LocalDate,
        syncNextCarry: Boolean = false,
    ): Ledger {
        val index = periods.indexOfFirst { it.id == periodId }
        require(index >= 0) { "관리 월을 찾지 못했어요." }
        val old = periods[index]
        require(title.isNotBlank()) { "제목을 입력해 주세요." }
        require(carry in -MAX_AMOUNT..MAX_AMOUNT) { "올바른 전월 이월금을 입력해 주세요." }
        require(periods.none { it.id != periodId && it.month == month }) { "이미 저장된 관리 연월이에요." }
        require(start >= FIRST_DATE && end <= LAST_DATE && end >= start) { "종료일은 시작일보다 같거나 뒤여야 해요." }

        val previous = periods.getOrNull(index - 1)
        val nextPeriod = periods.getOrNull(index + 1)
        require(previous == null || start > previous.end) { "시작일은 직전 관리 월의 종료일보다 뒤여야 해요." }
        require(nextPeriod == null || end < nextPeriod.start) { "종료일은 다음 관리 월의 시작일보다 앞이어야 해요." }

        val before = if (index > 0) periods.take(index) else emptyList()
        val after = if (index + 1 < periods.size) periods.drop(index + 1) else emptyList()

        val oldAllowance = old.allowanceId?.let { aid ->
            old.entries.firstOrNull { it.ruleId == aid && it.date == old.start && it.due == null }
        }
        val otherOldEntries = old.entries.filterNot { it.id == oldAllowance?.id }
        val kept = listOfNotNull(oldAllowance?.copy(date = start)) + otherOldEntries.filter { it.date in start..end }

        var updatedPeriod = old.copy(
            month = month,
            title = title.trim(),
            start = start,
            end = end,
            carry = carry,
            entries = kept,
            extensionDays = 0,
        )
        val otherPeriods = before + after
        if (start < old.start) {
            updatedPeriod = seed(updatedPeriod, start, minOf(end, old.start.minusDays(1)), otherPeriods)
        }
        if (end > old.end) {
            updatedPeriod = seed(updatedPeriod, maxOf(start, old.end.plusDays(1)), end, otherPeriods)
        }
        val updatedAfter = if (syncNextCarry && nextPeriod != null) {
            val newBalance = totals(updatedPeriod, today).balance
            listOf(nextPeriod.copy(carry = newBalance)) + after.drop(1)
        } else {
            after
        }
        return copy(periods = before + updatedPeriod + updatedAfter)
    }

    fun deletePeriod(periodId: String): Ledger {
        require(periods.any { it.id == periodId }) { "관리 월을 찾지 못했어요." }
        return copy(periods = periods.filterNot { it.id == periodId })
    }

    private fun close(previous: Period, start: LocalDate): Period {
        val through = start.minusDays(1)
        if (previous.end <= through) return previous
        return previous.copy(end = through, entries = previous.entries.filter { it.date <= through }, extensionDays = 0)
    }

    fun saveRule(rule: Rule, makesAllowance: Boolean, today: LocalDate, applyToCurrent: Boolean = false): Ledger {
        val isExpense = rule.kind == Kind.EXPENSE
        val normalized = rule.copy(
            shiftHoliday = if (isExpense) rule.shiftHoliday else false,
            notify = if (isExpense) rule.notify else false,
        )
        val exists = rules.any { it.id == normalized.id }
        val updated = if (exists) rules.map { if (it.id == normalized.id) normalized else it } else rules + normalized
        val picked = when {
            makesAllowance && normalized.kind == Kind.INCOME -> normalized.id
            allowanceId == normalized.id -> null
            else -> allowanceId
        }
        val result = copy(rules = updated, allowanceId = picked)
        val current = latest ?: return result
        if (!exists) {
            if (makesAllowance) return result
            val from = maxOf(current.start, today)
            val additions = seed(current.copy(rules = listOf(normalized)), from, current.end, periods.dropLast(1))
            return result.replace(current.copy(entries = additions.entries, rules = current.rules + normalized))
        }
        if (!applyToCurrent) return result
        val oldRule = current.rules.firstOrNull { it.id == normalized.id } ?: rules.firstOrNull { it.id == normalized.id }
        val updatedPeriodRules = if (current.rules.any { it.id == normalized.id }) {
            current.rules.map { if (it.id == normalized.id) normalized else it }
        } else {
            current.rules + normalized
        }
        val updatedEntries = buildList {
            for (e in current.entries) {
                if (e.ruleId != normalized.id || (e.date <= today && !e.unconfirmed)) {
                    add(e)
                    continue
                }
                var nextDate = e.date
                var nextDue = e.due
                var droppedByShift = false
                if (e.due != null && normalized.id != current.allowanceId) {
                    val ym = YearMonth.from(e.due)
                    val (_, oldAutoDate) = if (oldRule != null) effectiveDueDate(oldRule, ym) else (e.due to e.due)
                    val (newAutoDue, newAutoDate) = effectiveDueDate(normalized, ym)
                    if (e.date == oldAutoDate || e.date == e.due) {
                        if (newAutoDate in current.start..current.end) {
                            nextDate = newAutoDate
                            nextDue = newAutoDue
                        } else if (newAutoDate > current.end && normalized.shiftHoliday) {
                            droppedByShift = true
                        }
                    }
                }
                if (!droppedByShift) {
                    add(e.copy(
                        name = normalized.name,
                        kind = normalized.kind,
                        amount = normalized.amount,
                        account = normalized.account,
                        date = nextDate,
                        due = nextDue,
                        unconfirmed = normalized.variable,
                    ))
                }
            }
        }
        var nextCurrent = current.copy(rules = updatedPeriodRules, entries = updatedEntries)
        if (normalized.id != current.allowanceId) {
            val from = maxOf(nextCurrent.start, today)
            val seeded = seed(nextCurrent.copy(rules = listOf(normalized)), from, nextCurrent.end, periods.dropLast(1))
            nextCurrent = nextCurrent.copy(entries = seeded.entries)
        }
        return result.replace(nextCurrent)
    }

    fun deleteRule(ruleId: String): Ledger {
        require(rules.any { it.id == ruleId }) { "고정비 일정을 찾지 못했어요." }
        return copy(
            rules = rules.filterNot { it.id == ruleId },
            allowanceId = if (allowanceId == ruleId) null else allowanceId,
        )
    }

    fun saveEntry(period: Period, entry: Entry, today: LocalDate, prepay: Boolean = false): Ledger {
        val current = periods.first { it.id == period.id }
        val old = current.entries.firstOrNull { it.id == entry.id }
        require(entry.date in current.start..current.end) { "관리 기간에 속한 날짜를 선택해 주세요." }
        require(entry.amount in 1..MAX_AMOUNT) { "올바른 금액을 입력해 주세요." }
        if (prepay) {
            require(old != null && old.kind == Kind.EXPENSE && old.due != null && old.date > today) {
                "선결제할 수 있는 고정비를 선택해 주세요."
            }
            require(entry.date <= today && entry.date < old.date) { "실제로 미리 결제한 날짜를 선택해 주세요." }
        }
        val entries = if (old == null) current.entries + entry else current.entries.map {
            if (it.id == entry.id) entry else it
        }
        return replace(current.copy(entries = entries))
    }

    fun deleteEntry(periodId: String, entryId: String): Ledger {
        val current = periods.first { it.id == periodId }
        val target = current.entries.first { it.id == entryId }
        val skipped = current.skippedOccurrences.toMutableSet()
        target.occurrence?.let { (ruleId, ym) -> skipped.add("$ruleId|$ym") }
        return replace(current.copy(
            entries = current.entries.filterNot { it.id == entryId },
            skippedOccurrences = skipped.toList(),
        ))
    }

    private fun replace(period: Period) = copy(periods = periods.map { if (it.id == period.id) period else it })

    fun totals(period: Period, today: LocalDate): Totals {
        val (actual, future) = period.entries.partition { it.date <= today }
        val income = actual.total(Kind.INCOME)
        val expense = actual.total(Kind.EXPENSE)
        val balance = period.carry + income - expense
        val pending = future.filter { it.kind == Kind.EXPENSE && it.ruleId != null }.sortedBy { it.date }
        val fixed = pending.sumOf { it.amount }
        val planned = future.filter { it.kind == Kind.EXPENSE && it.ruleId == null }.sortedBy { it.date }
        val plannedSum = planned.sumOf { it.amount }
        val unconfirmed = actual.filter { it.unconfirmed }.sortedBy { it.date }
        val available = balance - fixed - plannedSum
        val spendable = maxOf(0, available)
        return Totals(
            income, expense, balance,
            pending, fixed, planned, plannedSum, unconfirmed,
            available, spendable / spendBudget, spendable % spendBudget,
        )
    }

    fun days(period: Period, today: LocalDate): List<Day> {
        val byDate = period.entries.groupBy { it.date }
        var balance = period.carry
        return generateSequence(period.start) { date -> if (date < period.end) date.plusDays(1) else null }.map { date ->
            val entries = byDate[date].orEmpty()
            val expense = entries.total(Kind.EXPENSE)
            val income = entries.total(Kind.INCOME)
            if (date > today) {
                val pendingFixed = entries.filter { it.kind == Kind.EXPENSE && it.ruleId != null }.sumOf { it.amount }
                val pendingPlanned = entries.filter { it.kind == Kind.EXPENSE && it.ruleId == null }.sumOf { it.amount }
                Day(date, 0, 0, balance, entries, expense, pendingFixed, pendingPlanned, income, false)
            } else {
                balance += income - expense
                Day(date, expense, income, balance, entries, 0, 0, 0, 0, entries.any { it.unconfirmed })
            }
        }.toList()
    }

    private fun findRuleForEntry(period: Period, ruleId: String?): Rule? {
        if (ruleId == null) return null
        return rules.firstOrNull { it.id == ruleId } ?: period.rules.firstOrNull { it.id == ruleId }
    }

    fun isHolidayShiftedEntry(period: Period, entry: Entry): Boolean {
        if (entry.kind != Kind.EXPENSE || entry.ruleId == null || entry.due == null) return false
        if (entry.date <= entry.due || !isHoliday(entry.due)) return false
        if (entry.date != nextBusinessDay(entry.due)) return false
        val rule = findRuleForEntry(period, entry.ruleId)
        return rule?.shiftHoliday ?: true
    }

    private fun bookedOccurrenceKeys(): Set<String> = buildSet {
        for (p in periods) {
            addAll(p.skippedOccurrences)
            for (e in p.entries) {
                e.occurrence?.let { (r, ym) -> add("$r|$ym") }
            }
        }
    }

    fun collectCandidateNotificationDates(): Set<LocalDate> {
        if (!reminder.enabled || (!reminder.dayBefore && !reminder.sameDay)) return emptySet()
        val booked = bookedOccurrenceKeys()
        return buildSet {
            for (period in periods) {
                for (entry in period.entries) {
                    if (entry.kind != Kind.EXPENSE || entry.ruleId == null) continue
                    val rule = findRuleForEntry(period, entry.ruleId)
                    if (rule != null && !rule.notify) continue
                    if (isHolidayShiftedEntry(period, entry)) {
                        val due = entry.due!!
                        if (reminder.dayBefore) add(due.minusDays(1))
                        if (reminder.sameDay) {
                            add(due)
                            add(entry.date)
                        }
                    } else {
                        if (reminder.dayBefore) add(entry.date.minusDays(1))
                        if (reminder.sameDay) add(entry.date)
                    }
                }
            }
            val current = latest ?: return@buildSet
            val finalMonth = YearMonth.from(current.end)
            for (month in generateSequence(YearMonth.from(current.start)) { if (it < finalMonth) it.plusMonths(1) else null }) {
                for (rule in current.rules) {
                    if (rule.id == current.allowanceId || rule.kind != Kind.EXPENSE) continue
                    val liveRule = rules.firstOrNull { it.id == rule.id } ?: rule
                    if (liveRule.kind != Kind.EXPENSE || !liveRule.shiftHoliday || !liveRule.notify) continue
                    val due = month.atDay(minOf(liveRule.day, month.lengthOfMonth()))
                    if (due !in current.start..current.end || !isHoliday(due)) continue
                    val bizDate = nextBusinessDay(due)
                    if (bizDate <= current.end) continue
                    if ("${rule.id}|$month" in booked) continue
                    if (reminder.dayBefore) add(due.minusDays(1))
                    if (reminder.sameDay) add(due)
                }
            }
        }
    }

    fun collectNotifications(triggerDate: LocalDate): List<ScheduledNotification> {
        if (!reminder.enabled) return emptyList()
        val booked = bookedOccurrenceKeys()
        val tomorrow = triggerDate.plusDays(1)
        return buildList {
            for (period in periods) {
                for (entry in period.entries) {
                    if (entry.kind != Kind.EXPENSE || entry.ruleId == null) continue
                    val rule = findRuleForEntry(period, entry.ruleId)
                    if (rule != null && !rule.notify) continue
                    if (isHolidayShiftedEntry(period, entry)) {
                        val due = entry.due!!
                        val dueDay = due.dayOfMonth
                        val bizDate = entry.date
                        val bizLabel = bizDayLabel(bizDate)
                        if (reminder.dayBefore && triggerDate == due.minusDays(1)) {
                            val amtText = if (entry.unconfirmed) "예상 ${formatWon(entry.amount)}" else formatWon(entry.amount)
                            add(ScheduledNotification(
                                "${entry.id}:shift-before",
                                "내일은 ${dueDay}일 ${entry.name}(${amtText}) 예정일이지만, 휴일이라 다음 영업일(${bizLabel})에 출금될 예정이에요.",
                                triggerDate,
                            ))
                        }
                        if (reminder.sameDay && triggerDate == due) {
                            val text = if (entry.unconfirmed) {
                                "오늘은 ${dueDay}일(휴일) ${entry.name} 예정일이지만, 휴일이라 다음 영업일(${bizLabel})에 출금될 예정이에요."
                            } else {
                                "오늘은 ${dueDay}일(휴일) ${entry.name} 예정일이지만, 휴일이라 다음 영업일(${bizLabel})에 ${formatWon(entry.amount)}이 출금될 예정이에요."
                            }
                            add(ScheduledNotification("${entry.id}:shift-due", text, triggerDate))
                        }
                        if (reminder.sameDay && triggerDate == bizDate) {
                            val text = if (entry.unconfirmed) {
                                "오늘(영업일) 이연된 ${entry.name} 결제일이에요. 실제 지출 금액을 입력해 주세요."
                            } else {
                                "오늘(영업일) 이연된 ${entry.name}으로 ${formatWon(entry.amount)} 지출이 있을 예정이에요."
                            }
                            add(ScheduledNotification("${entry.id}:shift-biz", text, triggerDate))
                        }
                    } else {
                        if (reminder.sameDay && entry.date == triggerDate) {
                            val day = entry.date.dayOfMonth
                            val text = if (entry.unconfirmed) {
                                "오늘은 ${day}일 ${entry.name} 결제일이에요. 실제 지출 금액을 입력해 주세요."
                            } else {
                                "오늘은 ${day}일 ${entry.name}으로 ${formatWon(entry.amount)} 지출이 있을 예정이에요."
                            }
                            add(ScheduledNotification(entry.id, text, triggerDate))
                        } else if (reminder.dayBefore && entry.date == tomorrow) {
                            val day = entry.date.dayOfMonth
                            add(ScheduledNotification(
                                "${entry.id}:before",
                                "내일은 ${day}일 ${entry.name}으로 ${formatWon(entry.amount)} 지출이 있을 예정이에요.",
                                triggerDate,
                            ))
                        }
                    }
                }
            }
            val current = latest ?: return@buildList
            val finalMonth = YearMonth.from(current.end)
            for (month in generateSequence(YearMonth.from(current.start)) { if (it < finalMonth) it.plusMonths(1) else null }) {
                for (rule in current.rules) {
                    if (rule.id == current.allowanceId || rule.kind != Kind.EXPENSE) continue
                    val liveRule = rules.firstOrNull { it.id == rule.id } ?: rule
                    if (liveRule.kind != Kind.EXPENSE || !liveRule.shiftHoliday || !liveRule.notify) continue
                    val due = month.atDay(minOf(liveRule.day, month.lengthOfMonth()))
                    if (due !in current.start..current.end || !isHoliday(due)) continue
                    val bizDate = nextBusinessDay(due)
                    if (bizDate <= current.end) continue
                    val occKey = "${rule.id}|$month"
                    if (occKey in booked) continue
                    val dueDay = due.dayOfMonth
                    val bizLabel = bizDayLabel(bizDate)
                    if (reminder.dayBefore && triggerDate == due.minusDays(1)) {
                        add(ScheduledNotification(
                            "overflow-before:$occKey",
                            "내일은 ${dueDay}일 ${liveRule.name}(${formatWon(liveRule.amount)}) 예정일이지만, 휴일이라 다음 영업일(${bizLabel})에 출금될 예정이에요. 기간 수정으로 날짜를 추가하거나 새 관리 월을 만들어 주세요.",
                            triggerDate,
                        ))
                    }
                    if (reminder.sameDay && triggerDate == due) {
                        add(ScheduledNotification(
                            "overflow-due:$occKey",
                            "오늘은 ${dueDay}일(휴일) ${liveRule.name} 예정일이지만, 휴일이라 다음 영업일(${bizLabel})에 ${formatWon(liveRule.amount)}이 출금될 예정이에요. 현재 관리 월 기간을 넘어가니 기간 수정으로 날짜를 추가하거나 새 관리 월을 만들어 주세요.",
                            triggerDate,
                        ))
                    }
                }
            }
        }
    }
}

private fun formatWon(value: Long): String =
    NumberFormat.getIntegerInstance(Locale.KOREA).format(value) + "원"

internal fun newId(): String = UUID.randomUUID().toString()

private fun List<Entry>.total(kind: Kind) = sumOf { if (it.kind == kind) it.amount else 0L }

internal fun initialDayIndex(start: LocalDate, end: LocalDate, today: LocalDate): Int {
    val count = ChronoUnit.DAYS.between(start, end).toInt() + 1
    val preferred = ChronoUnit.DAYS.between(start, today.minusDays(5)).toInt()
    return preferred.coerceIn(0, maxOf(0, count - VISIBLE_DAYS))
}

private fun seed(period: Period, from: LocalDate, through: LocalDate, history: List<Period>): Period {
    if (through < from) return period
    val booked = period.skippedOccurrences.toMutableSet()
    for (p in history) {
        for (e in p.entries) e.occurrence?.let { (r, ym) -> booked.add("$r|$ym") }
    }
    for (e in period.entries) {
        e.occurrence?.let { (r, ym) -> booked.add("$r|$ym") }
    }
    val startMonth = YearMonth.from(from).let { if (it.year == 1900 && it.monthValue == 1) it else it.minusMonths(1) }
    val finalMonth = YearMonth.from(through)
    val additions = buildList {
        for (month in generateSequence(startMonth) { if (it < finalMonth) it.plusMonths(1) else null }) {
            for (rule in period.rules) {
                if (rule.id == period.allowanceId) continue
                val (due, date) = effectiveDueDate(rule, month)
                if (date in from..through && booked.add("${rule.id}|$month")) {
                    add(Entry(
                        newId(), rule.name, rule.kind, rule.amount, date, rule.account, rule.id, due,
                        unconfirmed = rule.variable,
                    ))
                }
            }
        }
    }
    return period.copy(entries = period.entries + additions)
}
