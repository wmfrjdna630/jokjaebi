package com.jokjebi.calendarbudget

import java.time.LocalDate
import java.time.YearMonth
import java.time.temporal.ChronoUnit
import java.util.UUID

internal const val VISIBLE_DAYS = 11
internal const val MAX_AMOUNT = 999_999_999_999L
internal val FIRST_DATE: LocalDate = LocalDate.of(1900, 1, 1)
internal val LAST_DATE: LocalDate = LocalDate.of(9999, 12, 31)

internal enum class Kind(val label: String) {
    EXPENSE("지출"), INCOME("수입")
}

internal data class Rule(
    val id: String,
    val name: String,
    val kind: Kind,
    val day: Int,
    val amount: Long,
    val account: String,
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
) {
    fun isAdded(date: LocalDate) = date <= end && date > end.minusDays(extensionDays.toLong())
}

internal data class Totals(
    val income: Long,
    val expense: Long,
    val balance: Long,
    val pending: List<Entry>,
    val fixedExpense: Long,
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
    val pendingIncome: Long,
)

internal data class Ledger(
    val periods: List<Period> = emptyList(),
    val rules: List<Rule> = emptyList(),
    val allowanceId: String? = null,
    val spendBudget: Long = 50_000L,
) {
    val latest get() = periods.lastOrNull()

    fun carryFor(start: LocalDate, today: LocalDate, excludingPeriodId: String? = null): Long {
        val candidate = periods.filter { it.id != excludingPeriodId }
        val prevIndex = candidate.indexOfLast { it.start < start }
        if (prevIndex < 0) return 0L
        return totals(close(candidate[prevIndex], start, candidate.take(prevIndex)), today).balance
    }

    fun startPeriod(month: YearMonth, title: String, start: LocalDate, carry: Long, today: LocalDate): Ledger {
        require(start in FIRST_DATE..LAST_DATE.minusDays(29)) { "올바른 시작일을 선택해 주세요." }
        require(periods.none { it.start == start }) { "이미 같은 시작일의 관리 월이 있어요." }
        require(periods.none { it.month == month }) { "이미 저장된 관리 연월이에요." }
        require(title.isNotBlank()) { "제목을 입력해 주세요." }
        require(carry in -MAX_AMOUNT..MAX_AMOUNT) { "올바른 전월 이월금을 입력해 주세요." }

        val prevIndex = periods.indexOfLast { it.start < start }
        val previous = periods.getOrNull(prevIndex)
        val nextExisting = periods.getOrNull(prevIndex + 1)
        val end = nextExisting?.start?.minusDays(1) ?: start.plusDays(29)
        val before = if (prevIndex > 0) periods.take(prevIndex) else emptyList()
        val after = if (nextExisting != null) periods.drop(prevIndex + 1) else emptyList()
        val closed = previous?.let { close(it, start, before) }
        val history = before + listOfNotNull(closed)
        val displaced = previous?.entries.orEmpty().filter {
            it.date >= start && (it.ruleId == null || it.date <= today)
        }
        require(displaced.none { it.date > end }) { "새 기간 뒤에 옮길 거래가 있어요. 기존 거래 날짜를 먼저 확인해 주세요." }
        val allowance = rules.firstOrNull { it.id == allowanceId && it.kind == Kind.INCOME }
        val onStart = displaced.firstOrNull { allowance != null && it.ruleId == allowance.id && it.date == start }
        val moved = displaced.filterNot { it.id == onStart?.id }
        val allowanceEntry = allowance?.let {
            onStart?.copy(due = null) ?: Entry(newId(), it.name, it.kind, it.amount, start, it.account, it.id)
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
        carry: Long,
        today: LocalDate,
    ): Ledger {
        val index = periods.indexOfFirst { it.id == periodId }
        require(index >= 0) { "관리 월을 찾지 못했어요." }
        val old = periods[index]
        require(title.isNotBlank()) { "제목을 입력해 주세요." }
        require(carry in -MAX_AMOUNT..MAX_AMOUNT) { "올바른 전월 이월금을 입력해 주세요." }
        require(periods.none { it.id != periodId && it.month == month }) { "이미 저장된 관리 연월이에요." }
        require(start in FIRST_DATE..LAST_DATE.minusDays(29)) { "올바른 시작일을 선택해 주세요." }
        val previous = periods.getOrNull(index - 1)
        val nextPeriod = periods.getOrNull(index + 1)
        require(previous == null || start > previous.start) { "시작일은 직전 관리 월의 시작일보다 뒤여야 해요." }
        require(nextPeriod == null || start < nextPeriod.start) { "시작일은 다음 관리 월의 시작일보다 앞이어야 해요." }
        if (start == old.start) {
            return replace(old.copy(month = month, title = title.trim(), carry = carry))
        }

        val before = if (index > 1) periods.take(index - 1) else emptyList()
        val after = if (index + 1 < periods.size) periods.drop(index + 1) else emptyList()
        val oldAllowance = old.allowanceId?.let { aid ->
            old.entries.firstOrNull { it.ruleId == aid && it.date == old.start && it.due == null }
        }
        val otherOldEntries = old.entries.filterNot { it.id == oldAllowance?.id }
        val updatedPrev: Period?
        val candidateEntries: List<Entry>
        if (start < old.start) {
            updatedPrev = previous?.let { close(it, start, before) }
            val fromPrev = previous?.entries.orEmpty().filter {
                it.date >= start && (it.ruleId == null || it.date <= today)
            }
            candidateEntries = fromPrev + listOfNotNull(oldAllowance?.copy(date = start)) + otherOldEntries
        } else if (previous != null) {
            val movedToPrev = otherOldEntries.filter { it.date < start && (it.ruleId == null || it.date <= today) }
            val through = start.minusDays(1)
            val expandedPrev = previous.copy(end = through, entries = previous.entries + movedToPrev, extensionDays = 0)
            updatedPrev = seed(expandedPrev, old.start, through, before)
            candidateEntries = listOfNotNull(oldAllowance?.copy(date = start)) + otherOldEntries.filterNot { it.date < start }
        } else {
            val blocking = otherOldEntries.filter {
                it.date < start && (it.ruleId == null || it.due == null || it.date <= today)
            }
            require(blocking.isEmpty()) { "새 시작일 이전 날짜에 저장된 거래가 있어요." }
            updatedPrev = null
            candidateEntries = listOfNotNull(oldAllowance?.copy(date = start)) + otherOldEntries.filter { it.date >= start }
        }

        val newEnd: LocalDate
        val newExtensionDays: Int
        if (nextPeriod != null) {
            newEnd = nextPeriod.start.minusDays(1)
            newExtensionDays = 0
        } else {
            val baseEnd = minOf(LAST_DATE, start.plusDays(29L + old.extensionDays))
            val maxActual = candidateEntries
                .filter { it.ruleId == null || it.due == null || it.date <= today }
                .maxOfOrNull { it.date } ?: baseEnd
            newEnd = maxOf(baseEnd, maxActual)
            newExtensionDays = Math.toIntExact((ChronoUnit.DAYS.between(start, newEnd) - 29).coerceAtLeast(0))
        }
        val kept = candidateEntries.filter { it.date in start..newEnd }
        val updatedHistory = before + listOfNotNull(updatedPrev)
        val updatedPeriod = old.copy(
            month = month,
            title = title.trim(),
            start = start,
            end = newEnd,
            carry = carry,
            entries = kept,
            extensionDays = newExtensionDays,
        )
        return copy(periods = updatedHistory + seed(updatedPeriod, start, newEnd, updatedHistory + after) + after)
    }

    fun deletePeriod(periodId: String): Ledger {
        val index = periods.indexOfFirst { it.id == periodId }
        require(index >= 0) { "관리 월을 찾지 못했어요." }
        val before = periods.take(index)
        val after = periods.drop(index + 1)
        if (before.isEmpty() || after.isEmpty()) return copy(periods = before + after)
        val previous = before.last()
        val through = after.first().start.minusDays(1)
        val expanded = previous.copy(end = through, extensionDays = 0)
        val seeded = seed(expanded, previous.end.plusDays(1), through, before.dropLast(1) + after)
        return copy(periods = before.dropLast(1) + seeded + after)
    }

    private fun close(previous: Period, start: LocalDate, history: List<Period>): Period {
        val through = start.minusDays(1)
        val closed = previous.copy(end = through, entries = previous.entries.filter { it.date <= through }, extensionDays = 0)
        return seed(closed, previous.end.plusDays(1), through, history)
    }

    fun extend(): Ledger {
        val current = latest ?: return this
        require(current.end < LAST_DATE) { "더 추가할 수 있는 날짜가 없어요." }
        val end = current.end.plusDays(1)
        val extended = current.copy(end = end, extensionDays = current.extensionDays + 1)
        return replace(seed(extended, end, end, periods.dropLast(1)))
    }

    fun removeAddedDay(periodId: String, date: LocalDate): Ledger {
        val current = latest
        require(current != null && current.id == periodId && current.isAdded(date) && date == current.end) {
            "마지막으로 추가한 날짜부터 삭제할 수 있어요."
        }
        return replace(current.copy(
            end = date.minusDays(1),
            entries = current.entries.filterNot { it.date == date },
            extensionDays = current.extensionDays - 1,
        ))
    }

    fun saveRule(rule: Rule, makesAllowance: Boolean, today: LocalDate): Ledger {
        val exists = rules.any { it.id == rule.id }
        val updated = if (exists) rules.map { if (it.id == rule.id) rule else it } else rules + rule
        val picked = when {
            makesAllowance && rule.kind == Kind.INCOME -> rule.id
            allowanceId == rule.id -> null
            else -> allowanceId
        }
        val result = copy(rules = updated, allowanceId = picked)
        val current = latest
        if (exists || current == null || makesAllowance) return result
        // A newly added schedule can populate still-upcoming dates in the current period.
        val from = maxOf(current.start, today)
        val additions = seed(current.copy(rules = listOf(rule)), from, current.end, periods.dropLast(1))
        return result.replace(current.copy(entries = additions.entries, rules = current.rules + rule))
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
        } else if (old?.ruleId != null) {
            require(entry.date == old.date) { "고정 거래의 날짜는 유지돼요." }
        }
        val entries = if (old == null) current.entries + entry else current.entries.map {
            if (it.id == entry.id) entry else it
        }
        return replace(current.copy(entries = entries))
    }

    private fun replace(period: Period) = copy(periods = periods.map { if (it.id == period.id) period else it })

    fun totals(period: Period, today: LocalDate): Totals {
        val (actual, future) = period.entries.partition { it.date <= today }
        val income = actual.total(Kind.INCOME)
        val expense = actual.total(Kind.EXPENSE)
        val balance = period.carry + income - expense
        val pending = future.filter { it.kind == Kind.EXPENSE && it.due != null }.sortedBy { it.date }
        val fixed = pending.sumOf { it.amount }
        val available = balance - fixed
        val spendable = maxOf(0, available)
        return Totals(income, expense, balance, pending, fixed, available, spendable / spendBudget, spendable % spendBudget)
    }

    fun days(period: Period, today: LocalDate): List<Day> {
        val byDate = period.entries.groupBy { it.date }
        var balance = period.carry
        return generateSequence(period.start) { date -> if (date < period.end) date.plusDays(1) else null }.map { date ->
            val entries = byDate[date].orEmpty()
            val expense = entries.total(Kind.EXPENSE)
            val income = entries.total(Kind.INCOME)
            if (date > today) {
                Day(date, 0, 0, balance, entries, expense, income)
            } else {
                balance += income - expense
                Day(date, expense, income, balance, entries, 0, 0)
            }
        }.toList()
    }
}

internal fun newId(): String = UUID.randomUUID().toString()

private fun List<Entry>.total(kind: Kind) = sumOf { if (it.kind == kind) it.amount else 0L }

internal fun initialDayIndex(start: LocalDate, end: LocalDate, today: LocalDate): Int {
    val count = ChronoUnit.DAYS.between(start, end).toInt() + 1
    val preferred = ChronoUnit.DAYS.between(start, today.minusDays(5)).toInt()
    return preferred.coerceIn(0, maxOf(0, count - VISIBLE_DAYS))
}

private fun seed(period: Period, from: LocalDate, through: LocalDate, history: List<Period>): Period {
    if (through < from) return period
    val booked = (history.asSequence().flatMap { it.entries.asSequence() } + period.entries.asSequence())
        .mapNotNull { it.occurrence }.toMutableSet()
    val finalMonth = YearMonth.from(through)
    val additions = buildList {
        for (month in generateSequence(YearMonth.from(from)) { if (it < finalMonth) it.plusMonths(1) else null }) {
            for (rule in period.rules) {
                if (rule.id == period.allowanceId) continue
                val due = month.atDay(minOf(rule.day, month.lengthOfMonth()))
                if (due in from..through && booked.add(rule.id to month)) {
                    add(Entry(newId(), rule.name, rule.kind, rule.amount, due, rule.account, rule.id, due))
                }
            }
        }
    }
    return period.copy(entries = period.entries + additions)
}
