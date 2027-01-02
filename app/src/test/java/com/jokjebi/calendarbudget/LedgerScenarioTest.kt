package com.jokjebi.calendarbudget

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.time.LocalDate
import java.time.YearMonth
import java.util.zip.ZipInputStream

class LedgerScenarioTest {
    @Test
    fun startsEarlyAndExtendsOrShortensWithoutBookingTheSameFixedExpenseTwice() {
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
            .updatePeriod(december.id, december.month, december.title, december.start, date("2026-12-31"), december.carry, start)
        val extended = checkNotNull(ledger.latest)
        assertEquals(date("2026-12-31"), extended.end)
        assertEquals(8_000L, extended.entries.single { it.date == extended.end }.amount)
        assertEquals(1, ledger.periods.flatMap { it.entries }.count { it.ruleId == phone.id })
    }

    @Test
    fun includesFuturePlannedExpensesInAvailableBudgetAndSpends() {
        val today = date("2026-12-01")
        val bill = Rule("bill", "고정비", Kind.EXPENSE, 10, 50_000, "하나은행")
        var ledger = Ledger(rules = listOf(bill), spendBudget = 50_000L)
            .startPeriod(YearMonth.of(2026, 12), "12월", today, 200_000L, today)
        ledger = ledger.saveEntry(
            checkNotNull(ledger.latest),
            Entry("promise", "지출", Kind.EXPENSE, 60_000L, date("2026-12-15"), memo = "친구 생일"),
            today,
        )
        val current = checkNotNull(ledger.latest)
        val totals = ledger.totals(current, today)
        assertEquals(50_000L, totals.fixedExpense)
        assertEquals(60_000L, totals.plannedExpense)
        assertEquals(90_000L, totals.available)
        assertEquals(1L, totals.spends)
        assertEquals(40_000L, totals.remainder)
    }

    @Test
    fun supportsVariableFixedExpenseConfirmationAndDeletionWithoutResurrection() {
        val start = date("2026-12-01")
        val transit = Rule("transit", "교통비", Kind.EXPENSE, 15, 90_000L, "국민은행", variable = true)
        var ledger = Ledger(rules = listOf(transit))
            .startPeriod(YearMonth.of(2026, 12), "12월", start, 300_000L, start)
        val dec = checkNotNull(ledger.latest)
        val transitEntry = dec.entries.single { it.ruleId == transit.id }
        assertTrue(transitEntry.unconfirmed)
        assertEquals(1, ledger.totals(dec, date("2026-12-15")).unconfirmed.size)

        // Confirm with actual amount 82,000
        ledger = ledger.saveEntry(dec, transitEntry.copy(amount = 82_000L, unconfirmed = false), date("2026-12-15"))
        val confirmed = checkNotNull(ledger.latest)
        assertTrue(ledger.totals(confirmed, date("2026-12-15")).unconfirmed.isEmpty())
        assertEquals(218_000L, ledger.totals(confirmed, date("2026-12-15")).balance)

        // Deleting a fixed entry marks it skipped so extending the period does not re-add it
        ledger = ledger.deleteEntry(confirmed.id, transitEntry.id)
        val afterDelete = checkNotNull(ledger.latest)
        assertTrue(afterDelete.entries.isEmpty())
        ledger = ledger.updatePeriod(afterDelete.id, afterDelete.month, afterDelete.title, afterDelete.start, date("2026-12-31"), afterDelete.carry, start)
        assertTrue(checkNotNull(ledger.latest).entries.none { it.ruleId == transit.id })
    }

    @Test
    fun allowsGapsBetweenPeriodsShortPeriodsAndOptionalNextCarrySync() {
        val today = date("2026-12-20")
        var ledger = Ledger()
            .startPeriod(YearMonth.of(2026, 11), "11월", date("2026-11-01"), 100_000L, today)
            .startPeriod(YearMonth.of(2026, 12), "12월", date("2026-12-01"), 100_000L, today)
        val nov = ledger.periods[0]
        ledger = ledger.saveEntry(nov, Entry("e1", "지출", Kind.EXPENSE, 40_000L, date("2026-11-25")), today)
        // Shorten November to Nov 1..Nov 20 (<30 days, leaves gap Nov 21..Nov 30) and sync next carry
        val novUpdated = ledger.periods[0]
        ledger = ledger.updatePeriod(
            novUpdated.id, novUpdated.month, novUpdated.title,
            date("2026-11-01"), date("2026-11-20"), novUpdated.carry, today, syncNextCarry = true,
        )
        assertEquals(date("2026-11-20"), ledger.periods[0].end)
        assertEquals(date("2026-12-01"), ledger.periods[1].start)
        assertEquals(100_000L, ledger.periods[1].carry)
        assertTrue(ledger.periods[0].entries.isEmpty())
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
    fun shiftsHolidayFixedExpenseAndFiresThreeStageNotifications() {
        // 2026-12-19 is Saturday -> next business day is 2026-12-21 (Monday)
        val today = date("2026-12-01")
        val phone = Rule("phone", "휴대폰 요금", Kind.EXPENSE, 19, 24_000L, "하나은행", shiftHoliday = true, notify = true)
        val silent = Rule("silent", "알림끈 고정비", Kind.EXPENSE, 19, 10_000L, "", shiftHoliday = true, notify = false)
        val ledger = Ledger(rules = listOf(phone, silent))
            .startPeriod(YearMonth.of(2026, 12), "12월 생활비", today, 100_000L, today)
        val dec = checkNotNull(ledger.latest)

        // Default reminder time is 09:00
        assertEquals(9, ledger.reminder.hour)
        assertEquals(0, ledger.reminder.minute)

        val phoneEntry = dec.entries.single { it.ruleId == phone.id }
        assertEquals(date("2026-12-19"), phoneEntry.due)
        assertEquals(date("2026-12-21"), phoneEntry.date)
        assertTrue(ledger.isHolidayShiftedEntry(dec, phoneEntry))

        // With dayBefore = true: fires 3 times (Fri 12/18, Sat 12/19, Mon 12/21) and NOT on Sun 12/20
        assertEquals(
            setOf(date("2026-12-18"), date("2026-12-19"), date("2026-12-21")),
            ledger.collectCandidateNotificationDates(),
        )
        assertEquals(1, ledger.collectNotifications(date("2026-12-18")).size)
        assertTrue(ledger.collectNotifications(date("2026-12-18")).single().text.contains("12/21(월)"))
        assertEquals(1, ledger.collectNotifications(date("2026-12-19")).size)
        assertTrue(ledger.collectNotifications(date("2026-12-19")).single().text.contains("휴일이라 다음 영업일(12/21(월))"))
        assertTrue(ledger.collectNotifications(date("2026-12-20")).isEmpty())
        assertEquals(1, ledger.collectNotifications(date("2026-12-21")).size)
        assertTrue(ledger.collectNotifications(date("2026-12-21")).single().text.contains("오늘(영업일) 이연된"))

        // With dayBefore = false: fires 2 times (Sat 12/19, Mon 12/21)
        val noDayBefore = ledger.copy(reminder = ledger.reminder.copy(dayBefore = false))
        assertEquals(
            setOf(date("2026-12-19"), date("2026-12-21")),
            noDayBefore.collectCandidateNotificationDates(),
        )
    }

    @Test
    fun guidesUserOnMonthEndHolidayOverflowAndSeedsOnceExtendedOrNewPeriodCreated() {
        // 2026-10-31 is Saturday -> next business day is 2026-11-02 (Monday), past Oct 1..Oct 31
        val octStart = date("2026-10-01")
        val bill = Rule("bill", "월말 공과금", Kind.EXPENSE, 31, 50_000L, "", shiftHoliday = true, notify = true)
        val ledger = Ledger(rules = listOf(bill))
            .startPeriod(YearMonth.of(2026, 10), "10월 생활비", octStart, 200_000L, octStart)
        val octFull = checkNotNull(ledger.latest)
        assertEquals(date("2026-10-31"), octFull.end)
        assertTrue(octFull.entries.isEmpty())

        // Overflow notifications on 10/30 and 10/31 guide user to extend or create new period
        val dueNotifs = ledger.collectNotifications(date("2026-10-31"))
        assertEquals(1, dueNotifs.size)
        assertTrue(dueNotifs.single().text.contains("기간 수정"))
        assertTrue(dueNotifs.single().text.contains("새 관리 월"))

        // Option 1: extending Oct to Nov 2 seeds the shifted entry on Nov 2
        val extendedLedger = ledger.updatePeriod(
            octFull.id, octFull.month, octFull.title, octFull.start, date("2026-11-02"), octFull.carry, octStart,
        )
        val extendedEntry = checkNotNull(extendedLedger.latest).entries.single { it.ruleId == bill.id }
        assertEquals(date("2026-10-31"), extendedEntry.due)
        assertEquals(date("2026-11-02"), extendedEntry.date)

        // Option 2: starting Nov period instead seeds the shifted Oct 31 bill on Nov 2 (alongside Nov's own Nov 30 bill)
        val novLedger = ledger.startPeriod(YearMonth.of(2026, 11), "11월 생활비", date("2026-11-01"), 200_000L, date("2026-11-01"))
        val novEntries = checkNotNull(novLedger.latest).entries.filter { it.ruleId == bill.id }.sortedBy { it.date }
        assertEquals(2, novEntries.size)
        assertEquals(date("2026-10-31"), novEntries[0].due)
        assertEquals(date("2026-11-02"), novEntries[0].date)
        assertEquals(date("2026-11-30"), novEntries[1].due)
        assertEquals(date("2026-11-30"), novEntries[1].date)

        // Starting Nov on Nov 3 after extending Oct to Nov 2 does NOT duplicate the Oct 31 occurrence
        val afterExtendedNov = extendedLedger.startPeriod(YearMonth.of(2026, 11), "11월 생활비", date("2026-11-03"), 200_000L, date("2026-11-03"))
        assertEquals(1, checkNotNull(afterExtendedNov.latest).entries.count { it.ruleId == bill.id })
        assertEquals(date("2026-11-30"), checkNotNull(afterExtendedNov.latest).entries.single { it.ruleId == bill.id }.date)
    }

    @Test
    fun migratesLegacyZeroHourReminderToNineOnceAndExportsFutureExcelProperly() {
        // Build legacy v2 backup with hour=0, minute=0 and no defaultHourVersion
        val legacyJson = JSONObject("""
            {
              "version": 2,
              "state": {
                "spendBudget": 50000,
                "allowanceId": null,
                "reminder": { "enabled": true, "hour": 0, "minute": 0, "dayBefore": true, "sameDay": true },
                "rules": [],
                "periods": []
              }
            }
        """.trimIndent())
        val migrated = decodeBackup(legacyJson)
        assertEquals(9, migrated.reminder.hour)
        assertEquals(0, migrated.reminder.minute)
        assertEquals(REMINDER_TIME_VERSION, migrated.reminder.defaultHourVersion)

        // After migration, an intentional user edit back to 00:00 is preserved
        val custom = migrated.copy(reminder = migrated.reminder.copy(hour = 0, minute = 0))
        val roundTripped = decodeBackup(JSONObject(encodeBackup(custom)))
        assertEquals(0, roundTripped.reminder.hour)
        assertEquals(0, roundTripped.reminder.minute)

        // Excel export with future entries
        val today = date("2026-12-10")
        val bill = Rule("bill", "통신비", Kind.EXPENSE, 20, 30_000L, "")
        var ledger = Ledger(rules = listOf(bill))
            .startPeriod(YearMonth.of(2026, 12), "12월 생활비", date("2026-12-01"), 100_000L, today)
        ledger = ledger.saveEntry(
            checkNotNull(ledger.latest),
            Entry("lunch", "지출", Kind.EXPENSE, 12_000L, date("2026-12-05"), memo = "점심"),
            today,
        )
        val dec = checkNotNull(ledger.latest)

        fun readSheetXml(includeFuture: Boolean): String {
            val out = ByteArrayOutputStream()
            exportExcel(dec, out, includeFuture = includeFuture, today = today)
            ZipInputStream(ByteArrayInputStream(out.toByteArray())).use { zip ->
                while (true) {
                    val entry = zip.nextEntry ?: break
                    if (entry.name == "xl/worksheets/sheet1.xml") {
                        return zip.readBytes().toString(Charsets.UTF_8)
                    }
                }
            }
            error("sheet1.xml not found")
        }

        val withFuture = readSheetXml(includeFuture = true)
        assertTrue(withFuture.contains("지출 (예정)"))
        assertTrue(withFuture.contains("통신비"))
        assertTrue(withFuture.contains("점심"))

        val withoutFuture = readSheetXml(includeFuture = false)
        assertFalse(withoutFuture.contains("지출 (예정)"))
        assertFalse(withoutFuture.contains("통신비"))
        assertTrue(withoutFuture.contains("점심"))
    }

    @Test
    fun shiftsIncomeToPreviousBusinessDayUsingOfficialKoreanHolidays() {
        // Official 2026-2027 holidays from KASI / holidays-kr
        assertTrue(isHoliday(date("2026-05-01"))) // 노동절
        assertTrue(isHoliday(date("2026-07-17"))) // 제헌절
        assertTrue(isHoliday(date("2026-12-25"))) // 기독탄신일
        assertTrue(isHoliday(date("2027-05-03"))) // 대체공휴일(노동절)
        assertTrue(isHoliday(date("2027-07-19"))) // 대체공휴일(제헌절)

        // 25일 월급 with PREV shift: 2026-12-25 (Christmas) -> 2026-12-24 (Thursday)
        val salary = Rule("salary", "월급", Kind.INCOME, 25, 3_000_000L, "국민은행", holidayShift = HolidayShift.PREV)
        // 1일 보너스 with PREV shift: 2027-01-01 (New Year) -> 2026-12-31 (Thursday, crosses month/year boundary!)
        val janBonus = Rule("bonus", "월초수당", Kind.INCOME, 1, 200_000L, "국민은행", holidayShift = HolidayShift.PREV)
        var ledger = Ledger(rules = listOf(salary, janBonus))
            .startPeriod(YearMonth.of(2026, 12), "12월 생활비", date("2026-12-01"), 0L, date("2026-12-10"))
            .let { l ->
                val p = checkNotNull(l.latest)
                l.updatePeriod(p.id, p.month, p.title, p.start, date("2026-12-31"), p.carry, date("2026-12-10"))
            }
        val dec = checkNotNull(ledger.latest)
        val salaryEntry = dec.entries.single { it.ruleId == salary.id }
        assertEquals(date("2026-12-25"), salaryEntry.due)
        assertEquals(date("2026-12-24"), salaryEntry.date)
        assertEquals(HolidayShift.PREV, ledger.holidayShiftDirection(dec, salaryEntry))

        val bonusEntries = dec.entries.filter { it.ruleId == janBonus.id }.sortedBy { it.date }
        assertEquals(2, bonusEntries.size) // 2026-12-01 + 2027-01-01 shifted to 2026-12-31
        assertEquals(date("2027-01-01"), bonusEntries[1].due)
        assertEquals(date("2026-12-31"), bonusEntries[1].date)

        // JSON backup round-trip preserves PREV / NEXT / NONE
        val decoded = decodeBackup(JSONObject(encodeBackup(ledger)))
        assertEquals(HolidayShift.PREV, decoded.rules.single { it.id == salary.id }.effectiveHolidayShift)
    }

    @Test
    fun deletesRuleWithOptionalCurrentMonthEntriesAndSyncsRemainingFixedExpense() {
        val today = date("2026-12-10")
        val salary = Rule("salary", "월급", Kind.INCOME, 25, 3_000_000L, "국민은행", holidayShift = HolidayShift.PREV)
        val rent = Rule("rent", "월세", Kind.EXPENSE, 20, 500_000L, "하나은행")
        val phone = Rule("phone", "통신비", Kind.EXPENSE, 28, 50_000L, "하나은행")

        var ledger = Ledger(rules = listOf(salary, rent, phone))
            .startPeriod(YearMonth.of(2026, 12), "12월 생활비", date("2026-12-01"), 100_000L, today)
            .startPeriod(YearMonth.of(2027, 1), "1월 생활비", date("2027-01-01"), 0L, today)

        val dec = ledger.periods[0]
        assertEquals(550_000L, ledger.totals(dec, today).fixedExpense)

        // Editing rent targeting dec specifically (even when Jan exists) updates dec's 남은 고정비 immediately
        ledger = ledger.saveRule(rent.copy(amount = 600_000L), false, today, applyToCurrent = true, targetPeriodId = dec.id)
        assertEquals(650_000L, ledger.totals(ledger.periods[0], today).fixedExpense)

        // Moving the phone bill before today removes it from December's pending totals and updates January too.
        ledger = ledger.saveRule(phone.copy(day = 5), false, today, applyToCurrent = true, targetPeriodId = dec.id)
        assertEquals(600_000L, ledger.totals(ledger.periods[0], today).fixedExpense)
        assertEquals(date("2026-12-05"), ledger.periods[0].entries.single { it.ruleId == phone.id }.date)
        assertEquals(date("2027-01-05"), ledger.periods[1].entries.single { it.ruleId == phone.id }.date)

        // Deleting fixed income (salary) with deleteEntries = true removes it from dec calendar & prevents resurrection on period edit
        ledger = ledger.deleteRule(salary.id, periodId = dec.id, deleteEntries = true)
        assertTrue(ledger.periods[0].entries.none { it.ruleId == salary.id })
        assertTrue(ledger.periods[0].rules.none { it.id == salary.id })
        ledger = ledger.updatePeriod(dec.id, dec.month, dec.title, dec.start, date("2026-12-31"), dec.carry, today)
        assertTrue(ledger.periods[0].entries.none { it.ruleId == salary.id })

        // Deleting fixed expense (rent) with deleteEntries = true immediately clears 남은 고정비
        ledger = ledger.deleteRule(rent.id, periodId = dec.id, deleteEntries = true)
        assertEquals(0L, ledger.totals(ledger.periods[0], today).fixedExpense)

        // Deleting a rule with deleteEntries = false keeps existing entry but removes from period.rules
        val gym = Rule("gym", "헬스장", Kind.EXPENSE, 22, 80_000L, "")
        ledger = ledger.saveRule(gym, false, today, targetPeriodId = dec.id)
        assertEquals(80_000L, ledger.totals(ledger.periods[0], today).fixedExpense)
        ledger = ledger.deleteRule(gym.id, periodId = dec.id, deleteEntries = false)
        assertEquals(80_000L, ledger.totals(ledger.periods[0], today).fixedExpense)
        assertTrue(ledger.periods[0].rules.none { it.id == gym.id })

        // Validate round-trip succeeds cleanly
        val roundTripped = decodeBackup(JSONObject(encodeBackup(ledger)))
        assertEquals(ledger.periods[0].entries.size, roundTripped.periods[0].entries.size)
    }

    @Test
    fun appliesAllowanceRuleToExistingPeriodOnCreateEditAndToggle() {
        val today = date("2027-01-10")
        val janStart = date("2027-01-01")

        // 1) Create January period first, then add salary with makesAllowance = true (default applyToCurrent = true)
        var ledger = Ledger()
            .startPeriod(YearMonth.of(2027, 1), "1월 생활비", janStart, 0L, today)
        val jan = checkNotNull(ledger.latest)
        val salary = Rule("salary", "월급", Kind.INCOME, 25, 3_000_000L, "국민은행")
        ledger = ledger.saveRule(salary, makesAllowance = true, today = today, targetPeriodId = jan.id)

        val janAfterCreate = ledger.periods.single()
        assertEquals(salary.id, janAfterCreate.allowanceId)
        assertTrue(janAfterCreate.rules.any { it.id == salary.id })
        val createdEntry = janAfterCreate.entries.single { it.ruleId == salary.id }
        assertEquals(janStart, createdEntry.date)
        assertEquals(null, createdEntry.due)
        assertEquals(3_000_000L, createdEntry.amount)
        assertEquals(3_000_000L, ledger.totals(janAfterCreate, today).income)

        // 2) Editing allowance salary amount updates the start-date entry even though janStart <= today
        ledger = ledger.saveRule(
            salary.copy(amount = 3_200_000L, name = "1월 월급"),
            makesAllowance = true,
            today = today,
            applyToCurrent = true,
            targetPeriodId = jan.id,
        )
        val janAfterEdit = ledger.periods.single()
        val editedEntry = janAfterEdit.entries.single { it.ruleId == salary.id }
        assertEquals(3_200_000L, editedEntry.amount)
        assertEquals("1월 월급", editedEntry.name)
        assertEquals(3_200_000L, ledger.totals(janAfterEdit, today).income)

        // 3) Switching allowance OFF moves salary from start-date to scheduled day (25th) without double counting
        ledger = ledger.saveRule(
            salary.copy(day = 25, amount = 3_200_000L),
            makesAllowance = false,
            today = today,
            applyToCurrent = true,
            targetPeriodId = jan.id,
        )
        val janAfterUncheck = ledger.periods.single()
        assertEquals(null, janAfterUncheck.allowanceId)
        val scheduledEntry = janAfterUncheck.entries.single { it.ruleId == salary.id }
        assertEquals(date("2027-01-25"), scheduledEntry.date)
        assertEquals(date("2027-01-25"), scheduledEntry.due)

        // 4) Switching an existing normal fixed income back ON to allowance drops the 25th seeded entry and adds start-date entry
        ledger = ledger.saveRule(
            salary.copy(amount = 3_500_000L),
            makesAllowance = true,
            today = today,
            applyToCurrent = true,
            targetPeriodId = jan.id,
        )
        val janAfterRecheck = ledger.periods.single()
        assertEquals(salary.id, janAfterRecheck.allowanceId)
        val recheckedEntry = janAfterRecheck.entries.single { it.ruleId == salary.id }
        assertEquals(janStart, recheckedEntry.date)
        assertEquals(null, recheckedEntry.due)
        assertEquals(3_500_000L, recheckedEntry.amount)

        // 5) Creating a new allowance rule with applyToCurrent = false leaves existing period untouched
        val bonus = Rule("bonus", "용돈", Kind.INCOME, 15, 500_000L, "하나은행")
        ledger = ledger.saveRule(
            bonus,
            makesAllowance = true,
            today = today,
            applyToCurrent = false,
            targetPeriodId = jan.id,
        )
        assertEquals(bonus.id, ledger.allowanceId)
        assertEquals(salary.id, ledger.periods.single().allowanceId)
        assertTrue(ledger.periods.single().entries.none { it.ruleId == bonus.id })

        // 6) Backup round-trip & validation pass cleanly
        val roundTripped = decodeBackup(JSONObject(encodeBackup(ledger)))
        assertEquals(ledger.periods.single().entries.size, roundTripped.periods.single().entries.size)
        assertEquals(salary.id, roundTripped.periods.single().allowanceId)
    }

    @Test
    fun defaultsToCalendarMonthEndOrClampedDayBeforeNextMonthlyStart() {
        val ranges = mapOf(
            "2027-01-01" to "2027-01-31",
            "2027-02-01" to "2027-02-28",
            "2028-02-01" to "2028-02-29",
            "2027-04-01" to "2027-04-30",
            "2026-12-25" to "2027-01-24",
            "2027-01-29" to "2027-02-28",
            "2027-01-30" to "2027-02-28",
            "2028-01-30" to "2028-02-29",
            "2027-01-31" to "2027-02-28",
            "2028-01-31" to "2028-02-29",
            "2027-03-31" to "2027-04-30",
            "9999-12-31" to "9999-12-31",
        )
        for ((startText, endText) in ranges) {
            val start = date(startText)
            val ledger = Ledger().startPeriod(YearMonth.from(start), "생활비", start, 0, start)
            assertEquals(startText, date(endText), checkNotNull(ledger.latest).end)
        }
    }

    @Test
    fun appliesSixFixedExpensesIncludingMonthEndAndHolidayShift() {
        val today = date("2027-01-10")
        var ledger = Ledger()
            .startPeriod(YearMonth.of(2027, 1), "1월", date("2027-01-01"), 0, today)
            .startPeriod(YearMonth.of(2027, 2), "2월", date("2027-02-01"), 0, today)
        val janId = ledger.periods.first().id
        for (day in listOf(5, 10, 20, 29, 30, 31)) {
            val shift = if (day == 30) HolidayShift.NEXT else HolidayShift.NONE
            val rule = Rule("bill-$day", "고정비 $day", Kind.EXPENSE, day, 10_000, "", holidayShift = shift)
            ledger = ledger.saveRule(rule, false, today, targetPeriodId = janId)
        }

        val (jan, feb) = ledger.periods
        assertEquals(listOf(5, 10, 20, 29, 31), jan.entries.map { it.date.dayOfMonth })
        assertEquals(20_000L, ledger.totals(jan, today).expense)
        assertEquals(listOf(20, 29, 31), ledger.totals(jan, today).pending.map { it.date.dayOfMonth })
        val shifted = feb.entries.single { it.due == date("2027-01-30") }
        assertEquals(date("2027-02-01"), shifted.date)
        assertTrue(shifted in ledger.totals(feb, today).pending)
        assertEquals(ledger, decodeBackup(JSONObject(encodeBackup(ledger))))
    }

    @Test
    fun reschedulesTodayAndManuallyAdjustedEntriesAcrossPeriodsWithoutDuplicates() {
        val today = date("2026-12-30")
        val bill = Rule("bill", "공과금", Kind.EXPENSE, 30, 50_000, "")
        var ledger = Ledger(rules = listOf(bill))
            .startPeriod(YearMonth.of(2026, 11), "11월", date("2026-11-01"), 0, today)
            .startPeriod(YearMonth.of(2026, 12), "12월", date("2026-12-01"), 0, today)
            .startPeriod(YearMonth.of(2027, 1), "1월", date("2027-01-01"), 0, today)
            .startPeriod(YearMonth.of(2027, 2), "2월", date("2027-02-01"), 0, today)
        val (nov, dec, jan, feb) = ledger.periods
        val decBill = dec.entries.single()
        val janBill = jan.entries.single().copy(date = date("2027-01-29"), memo = "수동 조정")
        val febBill = feb.entries.single()
        ledger = ledger.saveEntry(jan, janBill, today)
            .deleteEntry(feb.id, febBill.id)
            .saveRule(bill.copy(day = 31, holidayShift = HolidayShift.NEXT), false, today, true, dec.id)

        assertEquals(nov, ledger.periods[0])
        assertEquals(decBill.id, ledger.periods[1].entries.single().id)
        assertEquals(date("2026-12-31"), ledger.periods[1].entries.single().date)
        assertTrue(ledger.periods[2].entries.isEmpty())
        val moved = ledger.periods[3].entries.single { it.due == date("2027-01-31") }
        assertEquals(janBill.id, moved.id)
        assertEquals(janBill.memo, moved.memo)
        assertEquals(date("2027-02-01"), moved.date)
        assertTrue(ledger.periods[3].skippedOccurrences.isEmpty())

        val restored = ledger.saveRule(bill.copy(day = 27), false, today, true, dec.id)
        assertEquals(listOf("2026-11-30", "2026-12-27", "2027-01-27", "2027-02-27"),
            restored.periods.flatMap { it.entries }.map { it.date.toString() })
        assertEquals(4, restored.periods.flatMap { it.entries }.map { it.occurrence }.toSet().size)
        assertEquals(restored, decodeBackup(JSONObject(encodeBackup(restored))))
    }

    @Test
    fun restoresDeletedOccurrenceAndMovesOnlyUnconfirmedPastTransactions() {
        val today = date("2026-12-30")
        val start = date("2026-12-25")
        val bill = Rule("bill", "공과금", Kind.EXPENSE, 10, 50_000, "")
        val prepaid = Rule("prepaid", "선결제", Kind.EXPENSE, 15, 80_000, "")
        val variable = Rule("variable", "미확정", Kind.EXPENSE, 26, 100_000, "", variable = true)
        var ledger = Ledger(rules = listOf(bill, prepaid, variable))
            .startPeriod(YearMonth.of(2027, 1), "1월", start, 0, today)
        val period = checkNotNull(ledger.latest)
        val billEntry = period.entries.single { it.ruleId == bill.id }
        val prepaidEntry = period.entries.single { it.ruleId == prepaid.id }
            .copy(date = date("2026-12-27"), amount = 75_000)
        val variableEntry = period.entries.single { it.ruleId == variable.id }
        ledger = ledger.saveEntry(period, prepaidEntry, prepaidEntry.date, prepay = true)
            .deleteEntry(period.id, billEntry.id)
            .saveRule(bill.copy(day = 28), false, today, true, period.id)
            .saveRule(prepaid.copy(day = 20, amount = 100_000), false, today, true, period.id)
            .saveRule(variable.copy(day = 29), false, today, true, period.id)

        val updated = checkNotNull(ledger.latest)
        assertEquals(date("2026-12-28"), updated.entries.single { it.ruleId == bill.id }.date)
        assertEquals(prepaidEntry, updated.entries.single { it.ruleId == prepaid.id })
        assertEquals(
            variableEntry.copy(date = date("2026-12-29"), due = date("2026-12-29")),
            updated.entries.single { it.ruleId == variable.id },
        )
        assertTrue(updated.skippedOccurrences.isEmpty())
    }

    @Test
    fun preservesSameDayPrepaidEntryWhenRuleIsEdited() {
        val today = date("2026-12-10")
        val phone = Rule("phone", "통신비", Kind.EXPENSE, 25, 24_000L, "하나은행")
        var ledger = Ledger(rules = listOf(phone))
            .startPeriod(YearMonth.of(2026, 12), "12월 생활비", date("2026-12-01"), 100_000L, today)
        val dec = checkNotNull(ledger.latest)
        val bill = dec.entries.single { it.ruleId == phone.id }
        ledger = ledger.saveEntry(dec, bill.copy(date = today, amount = 22_000L), today, prepay = true)
            .saveRule(phone.copy(amount = 25_000L, day = 26), false, today, applyToCurrent = true, targetPeriodId = dec.id)
        val after = checkNotNull(ledger.latest).entries.single { it.ruleId == phone.id }
        assertEquals(today, after.date)
        assertEquals(date("2026-12-25"), after.due)
        assertEquals(22_000L, after.amount)
    }

    @Test
    fun deleteRulePropagatesToAlreadyCreatedFuturePeriods() {
        val today = date("2026-12-10")
        val sub = Rule("sub", "구독", Kind.EXPENSE, 15, 15_000L, "")
        var ledger = Ledger(rules = listOf(sub))
            .startPeriod(YearMonth.of(2026, 12), "12월", date("2026-12-01"), 100_000L, today)
            .startPeriod(YearMonth.of(2027, 1), "1월", date("2027-01-01"), 100_000L, today)
        val dec = ledger.periods[0]
        ledger = ledger.deleteRule(sub.id, periodId = dec.id, deleteEntries = true)
        assertTrue(ledger.rules.isEmpty())
        assertTrue(ledger.periods[0].rules.none { it.id == sub.id })
        assertTrue(ledger.periods[0].entries.none { it.ruleId == sub.id })
        assertTrue(ledger.periods[1].rules.none { it.id == sub.id })
        assertTrue(ledger.periods[1].entries.none { it.ruleId == sub.id })
    }

    @Test
    fun rejectsOversizedTextFieldsDuringBackupDecode() {
        val today = date("2026-12-10")
        val ledger = Ledger()
            .startPeriod(YearMonth.of(2026, 12), "12월", date("2026-12-01"), 0L, today)
        val raw = JSONObject(encodeBackup(ledger))
        raw.getJSONObject("state").getJSONArray("periods").getJSONObject(0).put("title", "가".repeat(250))
        var threw = false
        try {
            decodeBackup(raw)
        } catch (_: IllegalArgumentException) {
            threw = true
        }
        assertTrue(threw)
    }

    private fun date(value: String) = LocalDate.parse(value)
}
