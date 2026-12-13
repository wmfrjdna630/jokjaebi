package com.jokjebi.calendarbudget

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate
import java.time.YearMonth

class LedgerScenarioTest {
    @Test
    fun startsEarlyAndExtendsLateWithoutBookingTheSameFixedExpenseTwice() {
        val initial = Ledger()
        assertTrue(initial.periods.isEmpty())
        assertTrue(initial.rules.isEmpty())
        assertEquals(50_000L, initial.spendBudget)
        val novemberStart = date("2026-11-05")
        val allowance = Rule("allowance", "용돈", Kind.INCOME, 29, 500_000, "국민은행")
        val phone = Rule("phone", "휴대폰 요금", Kind.EXPENSE, 4, 24_000, "하나은행")
        val salary = Rule("salary", "월급", Kind.INCOME, 10, 100_000, "국민은행")
        val service = Rule("service", "구독료", Kind.EXPENSE, 31, 8_000, "하나은행")
        var ledger = initial.saveRule(allowance, true, novemberStart)
            .saveRule(phone, false, novemberStart)
            .saveRule(salary, false, novemberStart)
            .saveRule(service, false, novemberStart)
            .startPeriod(YearMonth.of(2026, 11), "11월 용돈", novemberStart, 0, novemberStart)
        val november = checkNotNull(ledger.latest)
        assertEquals(date("2026-12-04"), november.end)
        assertEquals(500_000L, ledger.totals(november, novemberStart).income)
        assertEquals(32_000L, ledger.totals(november, novemberStart).fixedExpense)
        assertEquals(600_000L, ledger.totals(november, date("2026-11-10")).income)

        val prepayDay = date("2026-11-28")
        val phoneBill = november.entries.single { it.ruleId == phone.id }
        ledger = ledger.saveEntry(november, phoneBill.copy(date = prepayDay, amount = 22_000), prepayDay, prepay = true)
        assertEquals(8_000L, ledger.totals(checkNotNull(ledger.latest), prepayDay).fixedExpense)
        assertEquals(22_000L, ledger.totals(checkNotNull(ledger.latest), prepayDay).expense)

        val start = date("2026-11-30")
        ledger = ledger.saveEntry(checkNotNull(ledger.latest), Entry("shopping", "지출", Kind.EXPENSE, 35_000, start), start)
        assertEquals(578_000L, ledger.carryFor(start, start))
        ledger = ledger.startPeriod(YearMonth.of(2026, 12), "12월의 기록", start, ledger.carryFor(start, start), start)
        val december = checkNotNull(ledger.latest)
        assertEquals(date("2026-11-29"), ledger.periods.first().end)
        assertEquals(date("2026-12-29"), december.end)
        assertEquals(30, ledger.days(december, start).size)
        assertEquals(500_000L, ledger.totals(december, start).income)
        assertEquals(43_000L, ledger.totals(december, start).expense)
        assertEquals(1_035_000L, ledger.days(december, start).first().balance)
        assertEquals(20L, ledger.totals(december, start).spends)
        assertEquals(35_000L, ledger.totals(december, start).remainder)
        assertFalse(december.entries.any { it.ruleId == phone.id })

        val salaryEntry = december.entries.single { it.ruleId == salary.id }
        ledger = ledger.saveEntry(december, salaryEntry.copy(amount = 110_000), start)
            .saveRule(service.copy(amount = 9_000), false, start)
            .extend().extend()
        val extended = checkNotNull(ledger.latest)
        assertEquals(date("2026-12-31"), extended.end)
        assertEquals(8_000L, extended.entries.single { it.date == extended.end }.amount)
        assertEquals(500_000L, ledger.totals(extended, date("2026-12-09")).income)
        assertEquals(610_000L, ledger.totals(extended, date("2026-12-10")).income)
        assertEquals(51_000L, ledger.totals(extended, date("2026-12-31")).expense)
        assertEquals(1_137_000L, ledger.totals(extended, date("2026-12-31")).balance)
        assertEquals(1, ledger.periods.flatMap { it.entries }.count { it.ruleId == phone.id })

        val january = date("2027-01-02")
        ledger = ledger.startPeriod(YearMonth.of(2027, 1), "1월", january, ledger.carryFor(january, january), january)
        val next = checkNotNull(ledger.latest)
        assertEquals(9_000L, next.entries.single { it.ruleId == service.id }.amount)
        assertEquals(100_000L, next.entries.single { it.ruleId == salary.id }.amount)
        assertEquals(1, next.entries.count { it.ruleId == allowance.id })
    }

    @Test
    fun startingANewPeriodRebuildsFuturePlansUsingTheNewDefaults() {
        val start = date("2026-11-15")
        val rule = Rule("utility", "전기 요금", Kind.EXPENSE, 12, 100, "")
        var ledger = Ledger().saveRule(rule, false, start).startPeriod(YearMonth.of(2026, 11), "11월", start, 0, start)
        val current = checkNotNull(ledger.latest)
        val plan = current.entries.single()
        ledger = ledger.saveEntry(current, plan.copy(amount = 120), start)
            .saveRule(rule.copy(amount = 150), false, start)
        val revised = checkNotNull(ledger.latest)
        assertEquals(120L, ledger.totals(revised, start).fixedExpense)
        assertEquals(-120L, ledger.totals(revised, start).available)
        assertEquals(0L, ledger.totals(revised, start).spends)
        assertEquals(0L, ledger.totals(revised, start).remainder)
        val nextDay = date("2026-11-30")
        ledger = ledger.startPeriod(YearMonth.of(2026, 12), "12월", nextDay, 0, nextDay)
        assertEquals(150L, checkNotNull(ledger.latest).entries.single().amount)
        assertTrue(ledger.periods.first().entries.isEmpty())
    }

    @Test
    fun clampsTheElevenDateWindowAtBothEnds() {
        val start = date("2026-11-30")
        val end = date("2026-12-29")
        for ((today, expected) in listOf("12-05" to 0, "12-06" to 1, "12-24" to 19, "12-25" to 19)) {
            assertEquals(expected, initialDayIndex(start, end, date("2026-$today")))
        }
        assertEquals(0, initialDayIndex(start, start.plusDays(6), end))
    }

    @Test
    fun removesOnlyTheNewestExtensionAndKeepsPaymentsRecordedOnOtherDates() {
        val start = date("2026-11-30")
        val baseEnd = date("2026-12-29")
        val firstAdded = baseEnd.plusDays(1)
        val lastAdded = firstAdded.plusDays(1)
        val bill = Rule("bill", "고정비", Kind.EXPENSE, 31, 10_000, "")
        val income = Rule("income", "고정 수입", Kind.INCOME, 31, 30_000, "")
        var ledger = Ledger(rules = listOf(bill, income))
            .startPeriod(YearMonth.of(2026, 12), "12월", start, 0, start)
        val periodId = checkNotNull(ledger.latest).id
        assertThrows(IllegalArgumentException::class.java) { ledger.removeAddedDay(periodId, baseEnd) }

        ledger = ledger.extend().extend()
        assertThrows(IllegalArgumentException::class.java) { ledger.removeAddedDay(periodId, firstAdded) }
        val extended = checkNotNull(ledger.latest)
        val plannedBill = extended.entries.single { it.date == lastAdded && it.ruleId == bill.id }
        ledger = ledger.saveEntry(extended, plannedBill.copy(date = start), start, prepay = true)
            .removeAddedDay(periodId, lastAdded)
        val shortened = checkNotNull(ledger.latest)
        assertEquals(firstAdded, shortened.end)
        assertEquals(1, shortened.extensionDays)
        assertFalse(shortened.entries.any { it.date == lastAdded })
        assertTrue(shortened.entries.any { it.id == plannedBill.id && it.date == start })

        val reopened = checkNotNull(ledger.extend().latest)
        assertEquals(income.id, reopened.entries.single { it.date == lastAdded }.ruleId)
        ledger = ledger.removeAddedDay(periodId, firstAdded)
        assertEquals(baseEnd, ledger.latest?.end)
        assertThrows(IllegalArgumentException::class.java) { ledger.removeAddedDay(periodId, baseEnd) }
    }

    @Test
    fun showsBothPendingAmountsAndMovesThemToActualTotalsWhenDue() {
        val start = date("2026-12-01")
        val due = start.plusDays(3)
        var ledger = Ledger(rules = listOf(
            Rule("bill", "고정비", Kind.EXPENSE, 4, 8_000, ""),
            Rule("salary", "고정 수입", Kind.INCOME, 4, 75_000, ""),
        )).startPeriod(YearMonth.of(2026, 12), "12월", start, 20_000, start)
        ledger = ledger.saveEntry(checkNotNull(ledger.latest), Entry("other", "지출", Kind.EXPENSE, 2_000, due), start)
        val current = checkNotNull(ledger.latest)
        val upcoming = ledger.days(current, due.minusDays(1)).single { it.date == due }
        assertEquals(10_000L, upcoming.pendingExpense)
        assertEquals(75_000L, upcoming.pendingIncome)
        assertEquals(0L, upcoming.expense)
        assertEquals(0L, upcoming.income)
        assertEquals(20_000L, upcoming.balance)
        assertEquals(20_000L, ledger.totals(current, due.minusDays(1)).balance)

        val completed = ledger.days(current, due).single { it.date == due }
        assertEquals(0L, completed.pendingExpense)
        assertEquals(0L, completed.pendingIncome)
        assertEquals(10_000L, completed.expense)
        assertEquals(75_000L, completed.income)
        assertEquals(85_000L, completed.balance)
    }

    @Test
    fun updatesCarryAmountAndSupportsFlexiblePeriodStartDatesAndMemos() {
        val today = date("2026-12-03")
        val allowance = Rule("allowance", "용돈", Kind.INCOME, 25, 500_000, "국민은행")
        val phone = Rule("phone", "휴대폰 요금", Kind.EXPENSE, 28, 30_000, "하나은행")

        // Create initial period on today (Dec 3), then edit its carry and move start date back to Nov 25.
        var ledger = Ledger()
            .saveRule(allowance, true, today)
            .saveRule(phone, false, today)
            .startPeriod(YearMonth.of(2026, 12), "12월 용돈", today, 0L, today)
        val firstId = checkNotNull(ledger.latest).id

        ledger = ledger.updateCarry(firstId, 120_000L)
        assertEquals(120_000L, ledger.latest?.carry)
        assertEquals(620_000L, ledger.totals(checkNotNull(ledger.latest), today).balance)

        ledger = ledger.saveEntry(
            checkNotNull(ledger.latest),
            Entry("lunch", "지출", Kind.EXPENSE, 12_000L, today, memo = "점심 김치찌개"),
            today,
        )
        assertEquals("점심 김치찌개", ledger.latest?.entries?.single { it.id == "lunch" }?.memo)

        // Move start date back to Nov 25 (e.g. allowance received on Nov 25).
        ledger = ledger.updatePeriod(firstId, YearMonth.of(2026, 12), "12월 용돈", date("2026-11-25"), 150_000L, today)
        val shifted = checkNotNull(ledger.latest)
        assertEquals(date("2026-11-25"), shifted.start)
        assertEquals(date("2026-12-24"), shifted.end)
        assertEquals(150_000L, shifted.carry)
        assertEquals(date("2026-11-25"), shifted.entries.single { it.ruleId == allowance.id }.date)
        assertEquals(date("2026-11-28"), shifted.entries.single { it.ruleId == phone.id }.date)
        assertEquals("점심 김치찌개", shifted.entries.single { it.id == "lunch" }.memo)
        // Balance on Dec 3 = carry 150k + allowance 500k - phone 30k (Nov 28) - lunch 12k (Dec 3) = 608k
        assertEquals(608_000L, ledger.totals(shifted, today).balance)

        // Also allows creating a future period (e.g. Dec 25 when today is Dec 3) and inserting an earlier period (Oct 25).
        ledger = ledger.startPeriod(YearMonth.of(2027, 1), "1월 용돈", date("2026-12-25"), ledger.carryFor(date("2026-12-25"), today), today)
        assertEquals(2, ledger.periods.size)
        assertEquals(608_000L, ledger.latest?.carry)

        ledger = ledger.startPeriod(YearMonth.of(2026, 11), "11월 용돈", date("2026-10-25"), 10_000L, today)
        assertEquals(3, ledger.periods.size)
        assertEquals(date("2026-10-25"), ledger.periods[0].start)
        assertEquals(date("2026-11-24"), ledger.periods[0].end)
        assertEquals(date("2026-11-25"), ledger.periods[1].start)
        assertEquals(date("2026-12-24"), ledger.periods[1].end)
        assertEquals(date("2026-12-25"), ledger.periods[2].start)

        // Deleting the middle period stitches the first period's end cleanly to the next period's start.
        ledger = ledger.deletePeriod(firstId)
        assertEquals(2, ledger.periods.size)
        assertEquals(date("2026-12-24"), ledger.periods[0].end)
        assertEquals(date("2026-12-25"), ledger.periods[1].start)
    }

    private fun date(value: String) = LocalDate.parse(value)
}
