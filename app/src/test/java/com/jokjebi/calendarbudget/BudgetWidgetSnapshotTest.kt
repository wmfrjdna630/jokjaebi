package com.jokjebi.calendarbudget

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate
import java.time.YearMonth

class BudgetWidgetSnapshotTest {
    private val today: LocalDate = LocalDate.of(2027, 1, 15)

    private fun baseLedger(
        carry: Long = 500_000L,
        spendBudget: Long = 50_000L,
        entries: List<Entry> = emptyList(),
        start: LocalDate = LocalDate.of(2027, 1, 1),
        end: LocalDate = LocalDate.of(2027, 1, 31),
    ): Ledger {
        val period = Period(
            id = "p-1",
            month = YearMonth.of(2027, 1),
            title = "1월 달력 가계부",
            start = start,
            end = end,
            carry = carry,
            entries = entries,
        )
        return Ledger(periods = listOf(period), spendBudget = spendBudget)
    }

    @Test
    fun emptyLedgerShowsStartPrompt() {
        val snap = BudgetWidgetSnapshot.from(Ledger(), today)
        assertEquals(BudgetWidgetTone.EMPTY, snap.tone)
        assertEquals("족제비 가계부", snap.headerLabel)
        assertEquals("첫 관리 월 시작", snap.amountText)
        assertEquals("시작", snap.countText)
        assertEquals("", snap.microBadgeText)
    }

    @Test
    fun activeNormalPeriodComputesAvailableSpendsRemainderAndNextFixed() {
        val entries = listOf(
            Entry("e1", "지출", Kind.EXPENSE, 16_000L, LocalDate.of(2027, 1, 10)),
            Entry("e2", "휴대폰 요금", Kind.EXPENSE, 24_000L, LocalDate.of(2027, 1, 18), ruleId = "r1", due = LocalDate.of(2027, 1, 18)),
            Entry("e3", "교통비", Kind.EXPENSE, 50_000L, LocalDate.of(2027, 1, 25), ruleId = "r2", due = LocalDate.of(2027, 1, 25)),
            Entry("e4", "약속", Kind.EXPENSE, 26_000L, LocalDate.of(2027, 1, 20)),
        )
        // balance = 500,000 - 16,000 = 484,000; fixed = 74,000; planned = 26,000 => available = 384,000
        // spendBudget = 50,000 => spends = 7, remainder = 34,000
        val snap = BudgetWidgetSnapshot.from(baseLedger(entries = entries), today)
        assertEquals(BudgetWidgetTone.NORMAL, snap.tone)
        assertEquals("소비 가능 · D-16", snap.headerLabel)
        assertEquals("384,000원", snap.amountText)
        assertEquals("7회", snap.countText)
        assertEquals("+3.4만 · 1회 5만", snap.countSubText)
        assertEquals("+3.4만", snap.countSubCompactText)
        assertEquals("다음 고정비 D-3 휴대폰 요금 24,000원 외 1건", snap.expandedFooterText)
    }

    @Test
    fun cautionAndOverBudgetTones() {
        // available = 75,000 => 1회 (CAUTION)
        val cautionSnap = BudgetWidgetSnapshot.from(baseLedger(carry = 75_000L), LocalDate.of(2027, 1, 31))
        assertEquals(BudgetWidgetTone.CAUTION, cautionSnap.tone)
        assertEquals("소비 가능 · D-Day", cautionSnap.headerLabel)
        assertEquals("75,000원", cautionSnap.amountText)
        assertEquals("1회", cautionSnap.countText)
        assertEquals("+2.5만 · 1회 5만", cautionSnap.countSubText)

        // available = -15,000 => OVER_BUDGET
        val overSnap = BudgetWidgetSnapshot.from(baseLedger(carry = -15_000L), today)
        assertEquals(BudgetWidgetTone.OVER_BUDGET, overSnap.tone)
        assertEquals("소비 초과 · D-16", overSnap.headerLabel)
        assertEquals("-15,000원", overSnap.amountText)
        assertEquals("0회", overSnap.countText)
        assertEquals("예산 초과", overSnap.countSubText)
        assertEquals("초과", overSnap.countSubCompactText)
    }

    @Test
    fun periodEndedPrompt() {
        val snap = BudgetWidgetSnapshot.from(baseLedger(carry = 120_000L), LocalDate.of(2027, 2, 1))
        assertEquals(BudgetWidgetTone.PERIOD_ENDED, snap.tone)
        assertEquals("1월 기간 종료", snap.headerLabel)
        assertEquals("새 관리 월 시작", snap.amountText)
        assertEquals("새 월", snap.countText)
        assertTrue(snap.expandedFooterText.contains("120,000원"))
    }

    @Test
    fun privacyModesMaskAmountsAndSensitiveDetails() {
        val entries = listOf(
            Entry("e1", "휴대폰 요금", Kind.EXPENSE, 24_000L, LocalDate.of(2027, 1, 18), ruleId = "r1", due = LocalDate.of(2027, 1, 18)),
        )
        val ledger = baseLedger(carry = 408_000L, entries = entries) // available = 384,000 -> 7회

        val countOnly = BudgetWidgetSnapshot.from(
            ledger,
            today,
            config = WidgetConfig(privacyMode = WidgetPrivacyMode.COUNT_ONLY),
        )
        assertEquals(BudgetWidgetTone.NORMAL, countOnly.tone)
        assertEquals("••••원", countOnly.amountText)
        assertEquals("7회", countOnly.countText)
        assertEquals("금액 숨김", countOnly.countSubText)
        assertEquals("숨김", countOnly.countSubCompactText)
        assertFalse(countOnly.expandedFooterText.contains("휴대폰"))
        assertFalse(countOnly.expandedFooterText.contains("24,000"))
        assertEquals("다음 고정비 D-3 · 남은 고정비 1건", countOnly.expandedFooterText)

        val hideAll = BudgetWidgetSnapshot.from(
            ledger,
            today,
            config = WidgetConfig(privacyMode = WidgetPrivacyMode.HIDE_ALL),
        )
        assertEquals(BudgetWidgetTone.HIDDEN, hideAll.tone)
        assertEquals("금액 숨김", hideAll.amountText)
        assertEquals("•회", hideAll.countText)
        assertEquals("탭해서 확인", hideAll.countSubText)
        assertFalse(hideAll.contentDescription.contains("384,000"))
        assertFalse(hideAll.contentDescription.contains("7회"))
    }

    @Test
    fun microBadgesReflectUnconfirmedAndDetectedPendingCounts() {
        val entries = listOf(
            Entry("u1", "교통비", Kind.EXPENSE, 90_000L, LocalDate.of(2027, 1, 15), ruleId = "r1", due = LocalDate.of(2027, 1, 15), unconfirmed = true),
        )
        val both = BudgetWidgetSnapshot.from(baseLedger(entries = entries), today, pendingDetectedCount = 2)
        assertEquals("확인 1 · 대기 2", both.microBadgeText)
        assertEquals("확인 1", both.microBadgeCompactText)
        assertTrue(both.microBadgeAmber)

        val detectedOnly = BudgetWidgetSnapshot.from(baseLedger(), today, pendingDetectedCount = 3)
        assertEquals("대기 3", detectedOnly.microBadgeText)
        assertEquals("대기 3", detectedOnly.microBadgeCompactText)
        assertFalse(detectedOnly.microBadgeAmber)
    }

    @Test
    fun remainderAndBudgetFormattingNeverOverstatesSpendableAmount() {
        // 34,900 must floor to +3.4만, not round up to +3.5만
        assertEquals("+3.4만", BudgetWidgetSnapshot.formatRemainderShort(34_900L))
        assertEquals("+3만", BudgetWidgetSnapshot.formatRemainderShort(30_000L))
        assertEquals("+4,500", BudgetWidgetSnapshot.formatRemainderShort(4_500L))
        assertEquals("", BudgetWidgetSnapshot.formatRemainderShort(0L))

        assertEquals("5만", BudgetWidgetSnapshot.formatBudgetShort(50_000L))
        assertEquals("3.5만", BudgetWidgetSnapshot.formatBudgetShort(35_000L))
        assertEquals("12,500", BudgetWidgetSnapshot.formatBudgetShort(12_500L))
        assertEquals("8,000", BudgetWidgetSnapshot.formatBudgetShort(8_000L))
        assertEquals("1억", BudgetWidgetSnapshot.formatBudgetShort(100_000_000L))
    }

    @Test
    fun widgetConfigJsonRoundTripsAndFallsBackSafely() {
        val config = WidgetConfig(WidgetPrivacyMode.COUNT_ONLY, WidgetThemeStyle.TRANSLUCENT)
        assertEquals(config, WidgetConfig.fromJson(config.toJson()))

        val invalid = WidgetConfig.fromJson(JSONObject().put("privacyMode", "UNKNOWN").put("themeStyle", "BAD"))
        assertEquals(WidgetConfig(WidgetPrivacyMode.SHOW_ALL, WidgetThemeStyle.SOLID), invalid)
    }
}

