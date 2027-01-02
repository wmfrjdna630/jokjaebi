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

// Official South Korean public holidays (2018-2027)
// Source: 우주항공청·한국천문연구원(KASI) 월력요항 / holidays-kr (https://holidays.hyunbin.page/basic.json, MIT License)
// BEGIN OFFICIAL_KR_HOLIDAYS
private const val KR_OFFICIAL_HOLIDAY_MIN_YEAR = 2018
private const val KR_OFFICIAL_HOLIDAY_MAX_YEAR = 2027
private val KR_OFFICIAL_HOLIDAYS = setOf(
    // 2018
    "2018-01-01", "2018-02-15", "2018-02-16", "2018-02-17", "2018-03-01", "2018-05-05", "2018-05-07", "2018-05-22", "2018-06-06", "2018-06-13", "2018-08-15", "2018-09-23", "2018-09-24", "2018-09-25", "2018-09-26", "2018-10-03", "2018-10-09", "2018-12-25",
    // 2019
    "2019-01-01", "2019-02-04", "2019-02-05", "2019-02-06", "2019-03-01", "2019-05-05", "2019-05-06", "2019-05-12", "2019-06-06", "2019-08-15", "2019-09-12", "2019-09-13", "2019-09-14", "2019-10-03", "2019-10-09", "2019-12-25",
    // 2020
    "2020-01-01", "2020-01-24", "2020-01-25", "2020-01-26", "2020-01-27", "2020-03-01", "2020-04-15", "2020-04-30", "2020-05-05", "2020-06-06", "2020-08-15", "2020-08-17", "2020-09-30", "2020-10-01", "2020-10-02", "2020-10-03", "2020-10-09", "2020-12-25",
    // 2021
    "2021-01-01", "2021-02-11", "2021-02-12", "2021-02-13", "2021-03-01", "2021-05-05", "2021-05-19", "2021-06-06", "2021-08-15", "2021-08-16", "2021-09-20", "2021-09-21", "2021-09-22", "2021-10-03", "2021-10-04", "2021-10-09", "2021-10-11", "2021-12-25",
    // 2022
    "2022-01-01", "2022-01-31", "2022-02-01", "2022-02-02", "2022-03-01", "2022-03-09", "2022-05-05", "2022-05-08", "2022-06-01", "2022-06-06", "2022-08-15", "2022-09-09", "2022-09-10", "2022-09-11", "2022-09-12", "2022-10-03", "2022-10-09", "2022-10-10", "2022-12-25",
    // 2023
    "2023-01-01", "2023-01-21", "2023-01-22", "2023-01-23", "2023-01-24", "2023-03-01", "2023-05-05", "2023-05-27", "2023-05-29", "2023-06-06", "2023-08-15", "2023-09-28", "2023-09-29", "2023-09-30", "2023-10-02", "2023-10-03", "2023-10-09", "2023-12-25",
    // 2024
    "2024-01-01", "2024-02-09", "2024-02-10", "2024-02-11", "2024-02-12", "2024-03-01", "2024-04-10", "2024-05-05", "2024-05-06", "2024-05-15", "2024-06-06", "2024-08-15", "2024-09-16", "2024-09-17", "2024-09-18", "2024-10-01", "2024-10-03", "2024-10-09", "2024-12-25",
    // 2025
    "2025-01-01", "2025-01-27", "2025-01-28", "2025-01-29", "2025-01-30", "2025-03-01", "2025-03-03", "2025-05-05", "2025-05-06", "2025-06-03", "2025-06-06", "2025-08-15", "2025-10-03", "2025-10-05", "2025-10-06", "2025-10-07", "2025-10-08", "2025-10-09", "2025-12-25",
    // 2026
    "2026-01-01", "2026-02-16", "2026-02-17", "2026-02-18", "2026-03-01", "2026-03-02", "2026-05-01", "2026-05-05", "2026-05-24", "2026-05-25", "2026-06-03", "2026-06-06", "2026-07-17", "2026-08-15", "2026-08-17", "2026-09-24", "2026-09-25", "2026-09-26", "2026-10-03", "2026-10-05", "2026-10-09", "2026-12-25",
    // 2027
    "2027-01-01", "2027-02-06", "2027-02-07", "2027-02-08", "2027-02-09", "2027-03-01", "2027-05-01", "2027-05-03", "2027-05-05", "2027-05-13", "2027-06-06", "2027-07-17", "2027-07-19", "2027-08-15", "2027-08-16", "2027-09-14", "2027-09-15", "2027-09-16", "2027-10-03", "2027-10-04", "2027-10-09", "2027-10-11", "2027-12-25", "2027-12-27",
)
// END OFFICIAL_KR_HOLIDAYS
private val KR_FIXED_HOLIDAYS = setOf(
    "01-01", "03-01", "05-05", "06-06", "08-15", "10-03", "10-09", "12-25",
)
private val KR_FIXED_HOLIDAYS_SINCE_2026 = setOf("05-01", "07-17")
private val KR_SUBSTITUTE_SOLAR = setOf(
    "03-01", "05-01", "05-05", "07-17", "08-15", "10-03", "10-09", "12-25",
)
private val KR_FUTURE_EXTRA_HOLIDAYS = setOf(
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
    if (date.year in KR_OFFICIAL_HOLIDAY_MIN_YEAR..KR_OFFICIAL_HOLIDAY_MAX_YEAR) {
        return iso in KR_OFFICIAL_HOLIDAYS
    }
    val mmdd = iso.substring(5)
    if (mmdd in KR_FIXED_HOLIDAYS) return true
    if (date.year >= 2026 && mmdd in KR_FIXED_HOLIDAYS_SINCE_2026) return true
    if (iso in KR_FUTURE_EXTRA_HOLIDAYS) return true
    if (date.year > KR_OFFICIAL_HOLIDAY_MAX_YEAR && date.dayOfWeek == DayOfWeek.MONDAY) {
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

internal fun prevBusinessDay(date: LocalDate): LocalDate {
    var cur = date
    var guard = 0
    while (guard < 31 && isHoliday(cur) && cur > FIRST_DATE) {
        cur = cur.minusDays(1)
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

internal enum class HolidayShift {
    NONE, PREV, NEXT
}

internal fun effectiveDueDate(rule: Rule, month: YearMonth): Pair<LocalDate, LocalDate> {
    val due = month.atDay(minOf(rule.day, month.lengthOfMonth()))
    val date = when (rule.effectiveHolidayShift) {
        HolidayShift.NEXT -> nextBusinessDay(due)
        HolidayShift.PREV -> prevBusinessDay(due)
        HolidayShift.NONE -> due
    }
    return due to date
}

internal fun defaultPeriodEnd(start: LocalDate): LocalDate {
    val month = YearMonth.from(start)
    if (start.dayOfMonth == 1) return month.atEndOfMonth()
    if (month == YearMonth.from(LAST_DATE)) return LAST_DATE
    val next = month.plusMonths(1)
    return next.atDay(minOf(start.dayOfMonth - 1, next.lengthOfMonth()))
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
    val holidayShift: HolidayShift = if (shiftHoliday) HolidayShift.NEXT else HolidayShift.NONE,
) {
    val effectiveHolidayShift: HolidayShift
        get() = if (holidayShift != HolidayShift.NONE) holidayShift else if (shiftHoliday) HolidayShift.NEXT else HolidayShift.NONE
}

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
        val defaultEnd = defaultPeriodEnd(start)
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

    fun saveRule(
        rule: Rule,
        makesAllowance: Boolean,
        today: LocalDate,
        applyToCurrent: Boolean? = null,
        targetPeriodId: String? = null,
    ): Ledger {
        val isExpense = rule.kind == Kind.EXPENSE
        val isAllowanceRule = makesAllowance && rule.kind == Kind.INCOME
        val resolvedShift = if (isAllowanceRule) HolidayShift.NONE else rule.effectiveHolidayShift
        val normalized = rule.copy(
            holidayShift = resolvedShift,
            shiftHoliday = resolvedShift == HolidayShift.NEXT,
            notify = if (isExpense) rule.notify else false,
        )
        val exists = rules.any { it.id == normalized.id }
        val shouldApply = applyToCurrent ?: !exists
        val updated = if (exists) rules.map { if (it.id == normalized.id) normalized else it } else rules + normalized
        val picked = when {
            isAllowanceRule -> normalized.id
            allowanceId == normalized.id -> null
            else -> allowanceId
        }
        val result = copy(rules = updated, allowanceId = picked)
        if (!shouldApply) return result
        val target = periods.firstOrNull { it.id == targetPeriodId } ?: latest ?: return result
        val targets = periods.filter { it.id == target.id || it.start > target.end }
        val targetIds = targets.map { it.id }.toSet()
        val oldGlobalRule = rules.firstOrNull { it.id == normalized.id }
        val moved = mutableMapOf<String, MutableList<Entry>>()
        fun updateDetails(entry: Entry) = entry.copy(
            name = normalized.name,
            kind = normalized.kind,
            amount = normalized.amount,
            account = normalized.account,
            unconfirmed = normalized.variable,
        )

        val updatedPeriods = periods.map { period ->
            if (period.id !in targetIds) return@map period
            val oldRule = period.rules.firstOrNull { it.id == normalized.id }
            val previousRule = oldRule ?: oldGlobalRule
            val scheduleChanged = previousRule == null || previousRule.day != normalized.day ||
                previousRule.effectiveHolidayShift != resolvedShift
            val wasAllowance = period.allowanceId == normalized.id
            val updatedEntries = mutableListOf<Entry>()
            for (entry in period.entries) {
                if (entry.ruleId != normalized.id) {
                    updatedEntries.add(entry)
                    continue
                }
                val isStartAllowance = entry.due == null && entry.date == period.start
                if (isStartAllowance && (wasAllowance || isAllowanceRule)) {
                    if (isAllowanceRule) updatedEntries.add(updateDetails(entry))
                    continue
                }
                val scheduledDate = if (previousRule != null && entry.due != null) {
                    effectiveDueDate(previousRule, YearMonth.from(entry.due)).second
                } else {
                    entry.due
                }
                val isSameDayPrepay = entry.date == today && scheduledDate != null && entry.date < scheduledDate
                if ((entry.date < today || isSameDayPrepay) && !entry.unconfirmed) {
                    updatedEntries.add(entry)
                    continue
                }
                if (entry.due == null || (!isAllowanceRule && !scheduleChanged)) {
                    updatedEntries.add(updateDetails(entry))
                    continue
                }
                if (isAllowanceRule) continue

                val (due, date) = effectiveDueDate(normalized, YearMonth.from(entry.due))
                val destination = targets.firstOrNull { date in it.start..it.end } ?: continue
                val retimed = updateDetails(entry).copy(due = due, date = date)
                if (destination.id == period.id) {
                    updatedEntries.add(retimed)
                } else {
                    moved.getOrPut(destination.id) { mutableListOf() }.add(retimed)
                }
            }
            if (isAllowanceRule && updatedEntries.none { it.ruleId == normalized.id }) {
                updatedEntries.add(Entry(
                    newId(), normalized.name, normalized.kind, normalized.amount, period.start, normalized.account,
                    normalized.id, unconfirmed = normalized.variable,
                ))
            }
            period.copy(
                entries = updatedEntries,
                rules = if (oldRule == null) period.rules + normalized
                    else period.rules.map { if (it.id == normalized.id) normalized else it },
                allowanceId = when {
                    isAllowanceRule -> normalized.id
                    wasAllowance -> null
                    else -> period.allowanceId
                },
                skippedOccurrences = period.skippedOccurrences.filterNot { it.startsWith("${normalized.id}|") },
            )
        }.map { period ->
            moved[period.id]?.let { period.copy(entries = period.entries + it) } ?: period
        }.toMutableList()

        // Use the final positions of existing occurrences before filling any newly eligible dates.
        for (i in updatedPeriods.indices) {
            val period = updatedPeriods[i]
            if (period.id !in targetIds || isAllowanceRule) continue
            val others = updatedPeriods.filterNot { it.id == period.id }
            val seeded = seed(period.copy(rules = listOf(normalized)), period.start, period.end, others)
            updatedPeriods[i] = period.copy(entries = seeded.entries)
        }
        return result.copy(periods = updatedPeriods)
    }

    fun deleteRule(ruleId: String, periodId: String? = null, deleteEntries: Boolean = false): Ledger {
        require(rules.any { it.id == ruleId }) { "고정비 일정을 찾지 못했어요." }
        var result = copy(
            rules = rules.filterNot { it.id == ruleId },
            allowanceId = if (allowanceId == ruleId) null else allowanceId,
        )
        val target = (periodId?.let { pid -> result.periods.firstOrNull { it.id == pid } }) ?: result.latest
        if (target != null) {
            val targetIds = result.periods.filter { it.id == target.id || it.start > target.end }.map { it.id }.toSet()
            result = result.copy(
                periods = result.periods.map { period ->
                    if (period.id !in targetIds) period else period.copy(
                        rules = period.rules.filterNot { it.id == ruleId },
                        allowanceId = if (period.allowanceId == ruleId) null else period.allowanceId,
                        entries = if (deleteEntries) period.entries.filterNot { it.ruleId == ruleId } else period.entries,
                        skippedOccurrences = if (deleteEntries) {
                            period.skippedOccurrences.filterNot { it.startsWith("$ruleId|") }
                        } else period.skippedOccurrences,
                    )
                },
            )
        }
        return result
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

    fun holidayShiftDirection(period: Period, entry: Entry): HolidayShift {
        val due = entry.due ?: return HolidayShift.NONE
        if (entry.ruleId == null || !isHoliday(due)) return HolidayShift.NONE
        val rule = findRuleForEntry(period, entry.ruleId)
        val mode = rule?.effectiveHolidayShift
        if (entry.date > due && entry.date == nextBusinessDay(due)) {
            if (mode == null || mode == HolidayShift.NEXT) return HolidayShift.NEXT
        }
        if (entry.date < due && entry.date == prevBusinessDay(due)) {
            if (mode == null || mode == HolidayShift.PREV) return HolidayShift.PREV
        }
        return HolidayShift.NONE
    }

    fun isHolidayShiftedEntry(period: Period, entry: Entry): Boolean =
        holidayShiftDirection(period, entry) != HolidayShift.NONE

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
                    when (holidayShiftDirection(period, entry)) {
                        HolidayShift.NEXT -> {
                            val due = entry.due!!
                            if (reminder.dayBefore) add(due.minusDays(1))
                            if (reminder.sameDay) {
                                add(due)
                                add(entry.date)
                            }
                        }
                        HolidayShift.PREV -> {
                            if (reminder.dayBefore) add(entry.date.minusDays(1))
                            if (reminder.sameDay) add(entry.date)
                        }
                        HolidayShift.NONE -> {
                            if (reminder.dayBefore) add(entry.date.minusDays(1))
                            if (reminder.sameDay) add(entry.date)
                        }
                    }
                }
            }
            val current = latest ?: return@buildSet
            val finalMonth = YearMonth.from(current.end)
            for (month in generateSequence(YearMonth.from(current.start)) { if (it < finalMonth) it.plusMonths(1) else null }) {
                for (rule in current.rules) {
                    if (rule.id == current.allowanceId || rule.kind != Kind.EXPENSE) continue
                    val liveRule = rules.firstOrNull { it.id == rule.id } ?: rule
                    if (liveRule.kind != Kind.EXPENSE || liveRule.effectiveHolidayShift != HolidayShift.NEXT || !liveRule.notify) continue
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
                    when (holidayShiftDirection(period, entry)) {
                        HolidayShift.NEXT -> {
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
                        }
                        HolidayShift.PREV -> {
                            val due = entry.due!!
                            val dueDay = due.dayOfMonth
                            val bizDate = entry.date
                            val bizLabel = bizDayLabel(bizDate)
                            if (reminder.dayBefore && triggerDate == bizDate.minusDays(1)) {
                                val amtText = if (entry.unconfirmed) "예상 ${formatWon(entry.amount)}" else formatWon(entry.amount)
                                add(ScheduledNotification(
                                    "${entry.id}:shift-prev-before",
                                    "${dueDay}일 ${entry.name}(${amtText}) 예정일이 휴일이라 내일 직전 영업일(${bizLabel})에 출금될 예정이에요.",
                                    triggerDate,
                                ))
                            }
                            if (reminder.sameDay && triggerDate == bizDate) {
                                val text = if (entry.unconfirmed) {
                                    "오늘(직전 영업일) 당겨진 ${entry.name} 결제일이에요. 실제 지출 금액을 입력해 주세요."
                                } else {
                                    "오늘(직전 영업일) 당겨진 ${entry.name}으로 ${formatWon(entry.amount)} 지출이 있을 예정이에요."
                                }
                                add(ScheduledNotification("${entry.id}:shift-prev-biz", text, triggerDate))
                            }
                        }
                        HolidayShift.NONE -> {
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
            }
            val current = latest ?: return@buildList
            val finalMonth = YearMonth.from(current.end)
            for (month in generateSequence(YearMonth.from(current.start)) { if (it < finalMonth) it.plusMonths(1) else null }) {
                for (rule in current.rules) {
                    if (rule.id == current.allowanceId || rule.kind != Kind.EXPENSE) continue
                    val liveRule = rules.firstOrNull { it.id == rule.id } ?: rule
                    if (liveRule.kind != Kind.EXPENSE || liveRule.effectiveHolidayShift != HolidayShift.NEXT || !liveRule.notify) continue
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
    val finalMonth = YearMonth.from(through).let { if (it.year == 9999 && it.monthValue == 12) it else it.plusMonths(1) }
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
