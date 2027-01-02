package com.jokjebi.calendarbudget

import java.text.NumberFormat
import java.time.LocalDate
import java.time.temporal.ChronoUnit
import java.util.Locale

internal enum class BudgetWidgetTone {
    NORMAL,
    CAUTION,
    OVER_BUDGET,
    PERIOD_ENDED,
    EMPTY,
    HIDDEN,
}

internal data class BudgetWidgetSnapshot(
    val tone: BudgetWidgetTone,
    val headerLabel: String,
    val microBadgeText: String,
    val microBadgeCompactText: String,
    val microBadgeAmber: Boolean,
    val amountText: String,
    val countText: String,
    val countSubText: String,
    val countSubCompactText: String,
    val expandedFooterText: String,
    val contentDescription: String,
) {
    companion object {
        fun from(
            ledger: Ledger,
            today: LocalDate,
            pendingDetectedCount: Int = 0,
            config: WidgetConfig = WidgetConfig(),
        ): BudgetWidgetSnapshot {
            val safePending = maxOf(0, pendingDetectedCount)
            val active = ledger.periods.firstOrNull { today in it.start..it.end } ?: ledger.latest
            if (active == null) {
                val badge = buildBadge(0, safePending)
                return BudgetWidgetSnapshot(
                    tone = BudgetWidgetTone.EMPTY,
                    headerLabel = "족제비 가계부",
                    microBadgeText = badge.full,
                    microBadgeCompactText = badge.compact,
                    microBadgeAmber = badge.amber,
                    amountText = "첫 관리 월 시작",
                    countText = "시작",
                    countSubText = "탭해서 설정",
                    countSubCompactText = "설정",
                    expandedFooterText = "홈에서 바로 첫 관리 월을 시작해 보세요",
                    contentDescription = "족제비 가계부. 등록된 관리 월이 없습니다. 눌러서 첫 관리 월을 시작하세요.",
                )
            }

            val totals = ledger.totals(active, today)
            val badge = buildBadge(totals.unconfirmed.size, safePending)

            if (today > active.end) {
                val footer = if (config.privacyMode == WidgetPrivacyMode.SHOW_ALL) {
                    "${active.title} 마감 잔액 ${formatWon(totals.balance)}"
                } else {
                    "${active.title} 기간 종료 · 새 관리 월을 시작해 보세요"
                }
                val header = "${active.month.monthValue}월 기간 종료"
                return BudgetWidgetSnapshot(
                    tone = BudgetWidgetTone.PERIOD_ENDED,
                    headerLabel = header,
                    microBadgeText = badge.full,
                    microBadgeCompactText = badge.compact,
                    microBadgeAmber = badge.amber,
                    amountText = "새 관리 월 시작",
                    countText = "새 월",
                    countSubText = "탭해서 시작",
                    countSubCompactText = "시작",
                    expandedFooterText = footer,
                    contentDescription = "족제비 가계부. $header. 눌러서 새 관리 월을 시작하세요.",
                )
            }

            val dLabel = when {
                today < active.start -> "${ChronoUnit.DAYS.between(today, active.start)}일 후 시작"
                today == active.end -> "D-Day"
                else -> "D-${ChronoUnit.DAYS.between(today, active.end)}"
            }
            val rawTone = when {
                totals.available < 0L -> BudgetWidgetTone.OVER_BUDGET
                totals.spends <= 1L -> BudgetWidgetTone.CAUTION
                else -> BudgetWidgetTone.NORMAL
            }
            val footer = buildExpandedFooter(totals, today, config.privacyMode)

            return when (config.privacyMode) {
                WidgetPrivacyMode.SHOW_ALL -> {
                    val header = if (rawTone == BudgetWidgetTone.OVER_BUDGET) {
                        "소비 초과 · $dLabel"
                    } else {
                        "소비 가능 · $dLabel"
                    }
                    val amountText = formatWon(totals.available)
                    val countText = "${totals.spends}회"
                    val budgetShort = formatBudgetShort(ledger.spendBudget)
                    val remShort = formatRemainderShort(totals.remainder)
                    val countSub = when {
                        rawTone == BudgetWidgetTone.OVER_BUDGET -> "예산 초과"
                        remShort.isEmpty() -> "1회 $budgetShort"
                        else -> "$remShort · 1회 $budgetShort"
                    }
                    val countSubCompact = when {
                        rawTone == BudgetWidgetTone.OVER_BUDGET -> "초과"
                        remShort.isEmpty() -> "1회 $budgetShort"
                        else -> remShort
                    }
                    val remainderDesc = if (totals.available >= 0L && totals.remainder > 0L) {
                        ", 자투리 ${formatWon(totals.remainder)}"
                    } else {
                        ""
                    }
                    BudgetWidgetSnapshot(
                        tone = rawTone,
                        headerLabel = header,
                        microBadgeText = badge.full,
                        microBadgeCompactText = badge.compact,
                        microBadgeAmber = badge.amber,
                        amountText = amountText,
                        countText = countText,
                        countSubText = countSub,
                        countSubCompactText = countSubCompact,
                        expandedFooterText = footer,
                        contentDescription = "족제비 가계부. $header. 자유 소비 가능 금액 $amountText, 소비 가능 횟수 $countText$remainderDesc.",
                    )
                }

                WidgetPrivacyMode.COUNT_ONLY -> {
                    val header = if (rawTone == BudgetWidgetTone.OVER_BUDGET) {
                        "소비 초과 · $dLabel"
                    } else {
                        "소비 가능 · $dLabel"
                    }
                    val countText = "${totals.spends}회"
                    BudgetWidgetSnapshot(
                        tone = rawTone,
                        headerLabel = header,
                        microBadgeText = badge.full,
                        microBadgeCompactText = badge.compact,
                        microBadgeAmber = badge.amber,
                        amountText = "••••원",
                        countText = countText,
                        countSubText = if (rawTone == BudgetWidgetTone.OVER_BUDGET) "예산 초과" else "금액 숨김",
                        countSubCompactText = if (rawTone == BudgetWidgetTone.OVER_BUDGET) "초과" else "숨김",
                        expandedFooterText = footer,
                        contentDescription = "족제비 가계부. $header. 금액 숨김, 소비 가능 횟수 $countText.",
                    )
                }

                WidgetPrivacyMode.HIDE_ALL -> {
                    val header = "소비 가능 · $dLabel"
                    BudgetWidgetSnapshot(
                        tone = BudgetWidgetTone.HIDDEN,
                        headerLabel = header,
                        microBadgeText = badge.full,
                        microBadgeCompactText = badge.compact,
                        microBadgeAmber = badge.amber,
                        amountText = "금액 숨김",
                        countText = "•회",
                        countSubText = "탭해서 확인",
                        countSubCompactText = "확인",
                        expandedFooterText = footer,
                        contentDescription = "족제비 가계부. 금액과 소비 가능 횟수가 숨겨져 있습니다. 눌러서 앱에서 확인하세요.",
                    )
                }
            }
        }

        private data class MicroBadge(val full: String, val compact: String, val amber: Boolean)

        private fun buildBadge(unconfirmedCount: Int, pendingDetectedCount: Int): MicroBadge = when {
            unconfirmedCount > 0 && pendingDetectedCount > 0 ->
                MicroBadge("확인 $unconfirmedCount · 대기 $pendingDetectedCount", "확인 $unconfirmedCount", true)
            unconfirmedCount > 0 ->
                MicroBadge("확인 $unconfirmedCount", "확인 $unconfirmedCount", true)
            pendingDetectedCount > 0 ->
                MicroBadge("대기 $pendingDetectedCount", "대기 $pendingDetectedCount", false)
            else -> MicroBadge("", "", false)
        }

        private fun buildExpandedFooter(
            totals: Totals,
            today: LocalDate,
            privacyMode: WidgetPrivacyMode,
        ): String {
            val nextFixed = totals.pending.firstOrNull()
            if (nextFixed == null) {
                if (totals.plannedExpense > 0L) {
                    return if (privacyMode == WidgetPrivacyMode.SHOW_ALL) {
                        "남은 고정비 없음 · 예정 지출 ${totals.planned.size}건 ${formatWon(totals.plannedExpense)}"
                    } else {
                        "남은 고정비 없음 · 예정 지출 ${totals.planned.size}건"
                    }
                }
                return "이번 관리 월 남은 고정비가 없어요"
            }
            val days = ChronoUnit.DAYS.between(today, nextFixed.date)
            val dText = if (days <= 0L) "D-Day" else "D-$days"
            val totalCount = totals.pending.size
            return if (privacyMode == WidgetPrivacyMode.SHOW_ALL) {
                val extra = if (totalCount > 1) " 외 ${totalCount - 1}건" else ""
                "다음 고정비 $dText ${nextFixed.name} ${formatWon(nextFixed.amount)}$extra"
            } else {
                "다음 고정비 $dText · 남은 고정비 ${totalCount}건"
            }
        }

        internal fun formatBudgetShort(amount: Long): String {
            if (amount >= 100_000_000L && amount % 10_000_000L == 0L) {
                val eok = amount / 100_000_000L
                val decimal = (amount % 100_000_000L) / 10_000_000L
                return if (decimal == 0L) "${eok}억" else "${eok}.${decimal}억"
            }
            if (amount >= 10_000L && amount % 1_000L == 0L) {
                val man = amount / 10_000L
                val chun = (amount % 10_000L) / 1_000L
                return if (chun == 0L) "${man}만" else "${man}.${chun}만"
            }
            return NumberFormat.getIntegerInstance(Locale.KOREA).format(amount)
        }

        internal fun formatRemainderShort(remainder: Long): String {
            if (remainder <= 0L) return ""
            if (remainder >= 10_000L) {
                val man = remainder / 10_000L
                val chun = (remainder % 10_000L) / 1_000L
                return if (chun == 0L) "+${man}만" else "+${man}.${chun}만"
            }
            return "+${NumberFormat.getIntegerInstance(Locale.KOREA).format(remainder)}"
        }

        private fun formatWon(value: Long): String =
            NumberFormat.getIntegerInstance(Locale.KOREA).format(value) + "원"
    }
}

