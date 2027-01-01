package com.jokjebi.calendarbudget

import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.temporal.ChronoUnit
import java.util.Locale

internal enum class DetectedDirection(val label: String) {
    EXPENSE("지출 추정"),
    INCOME("수입 추정"),
    UNKNOWN("유형 확인 필요")
}

internal data class ParsedTransaction(
    val institution: String,
    val direction: DetectedDirection,
    val amount: Long,
    val merchant: String,
    val date: LocalDate,
    val rawText: String
)

internal object TransactionNotificationParser {
    val zone: ZoneId = ZoneId.of("Asia/Seoul")
    private const val KAKAO = "com.kakao.talk"
    private val smsPackages = setOf("com.samsung.android.messaging", "com.google.android.apps.messaging")
    private val institutions = mapOf(
        "viva.republica.toss" to "토스뱅크",
        "com.kakaobank.channel" to "카카오뱅크",
        "com.kbankwith.smartbank" to "케이뱅크",
        "com.kbankwith.kbank" to "케이뱅크",
        "com.kbstar.kbbank" to "KB국민은행",
        "com.kbstar.kbalert" to "KB국민은행",
        "com.shinhan.sbanking" to "신한은행",
        "com.shinhan.smartcaremgr" to "신한은행",
        "com.hanabank.ebk.channel.android.hananbank" to "하나은행",
        "com.wooribank.smart.npib" to "우리은행",
        "nh.smart.banking" to "NH농협은행",
        "nh.smart.allone" to "NH농협은행",
        "com.ibk.android.ionebank" to "IBK기업은행",
        "com.ibk.smartpush.app" to "IBK기업은행",
        "com.sc.mobile.banking.korea" to "SC제일은행",
        "com.epost.psf.sdsi" to "우체국",
        "kr.go.epost.mobile.app" to "우체국",
        "com.kfcc.smartbank" to "새마을금고",
        "kr.co.samsungcard.mpocket" to "삼성카드",
        "com.hyundaicard.appcard" to "현대카드",
        "com.shcard.smartpay" to "신한카드",
        "com.kbcard.cxh.appcard" to "KB국민카드",
        "com.hanaskcard.paycla" to "하나카드",
        "com.lcacapp" to "롯데카드",
        "com.wooricard.smartapp" to "우리카드",
        "com.wooricard.wpay" to "우리카드",
        "nh.smart.nhallonepay" to "NH농협카드",
        "kvp.jjy.mispandroid320" to "BC카드",
        "com.bccard.bcsmartapp" to "BC카드",
        "com.samsung.android.spay" to "삼성월렛",
        "com.kakaopay.app" to "카카오페이",
        "com.naverfin.payapp" to "네이버페이",
        "com.nhn.android.search" to "네이버페이"
    )
    private val institutionNames = (
        institutions.values + listOf("KB국민", "국민카드", "하나원큐", "NH농협", "농협", "IBK", "기업은행",
            "우체국예금", "토스페이", "토스", "삼성페이", "페이북", "카카오페이증권")
    ).distinct().sortedByDescending(String::length)
    private val institutionPattern = institutionNames.joinToString("|", transform = Regex::escape)
    private val institutionRegex = Regex(institutionPattern, RegexOption.IGNORE_CASE)
    private val sender = Regex(
        """^(?:\[\s*)?($institutionPattern)(?=$|[\s\]·:/-]|(?:알림톡|알림|체크카드|입출금|승인|결제))""",
        RegexOption.IGNORE_CASE
    )
    private val kakaoSender = Regex("""(?:$institutionPattern)(?:\s*(?:알림톡|알림|공식\s*채널))?""", RegexOption.IGNORE_CASE)
    private val kakaoHeader = Regex("""^\[\s*($institutionPattern)(?=[\s\]])[^\]\n]{0,30}]""", RegexOption.IGNORE_CASE)
    private val header = Regex("""\[\s*(?:$institutionPattern)[^\]\n]{0,35}]""", RegexOption.IGNORE_CASE)
    private val webSender = Regex("""\[\s*Web발신\s*]""", RegexOption.IGNORE_CASE)
    private val spaces = Regex("""[\p{Zs}\t]+""")
    private val financeKeyword = Regex("은행|카드|페이|입금|출금|승인|일시불|할부|체크|잔액|누적|계좌")
    private val noise = Regex(
        """인증\s*(?:번호|코드)|\bOTP\b|보안카드|로그인|비밀번호|본인확인|취소|거절|잔액\s*부족|한도\s*초과|출금\s*실패|실패했습니다|(?:출금|결제|납부|청구)\s*예정|예정\s*금액|\bD-\d|[(\[]광고[)\]]|이벤트|혜택|쿠폰|캐시백\s*안내|포인트\s*적립|추천|마케팅|명세서""",
        RegexOption.IGNORE_CASE
    )
    private const val WON = """(?<![\d,.\-])(\d{1,3}(?:,\d{3})+|\d+)\s*원"""
    private val money = Regex(WON)
    private val otherMoney = Regex(
        """(?:남은\s*잔액|잔액|(?:월\s*)?누적(?:\s*(?:이용)?\s*금액)?|(?:잔여|이용|사용\s*가능)\s*한도|한도)\s*[:：]?\s*[+-]?[\d,]+\s*원"""
    )
    private val leadingMoney = Regex("""(?:입금|출금|결제|승인|일시불|할부|체크|금액)[\]\s:：]*$""")
    private val trailingMoney = Regex("""^\s*(?:이|가|을|를)?\s*(?:입금|출금|결제|승인|송금|이체|보냈|받았)""")
    private val amountParticle = Regex("""^(?:이|가|을|를)(?=\s)""")
    private val neutralAccount = Regex("""입\s*[·/ㆍ]?\s*출금""")
    private val expense = Regex("""출금|결제|승인|일시불|할부|사용(?:처|했|되|하|액|\s|$)|납부|자동\s*이체|에게[^\n]{0,80}보냈""")
    private val incomingTransfer = Regex("""님\s*이[^\n]{0,80}보냈""")
    private val income = Regex("""입금|받았|송금\s*받|급여|월급|이자|환급|캐시백|배당""")
    private val datePattern = Regex("""(?<![\d/-])(?:(20\d{2})[-/.])?(\d{1,2})[-/.](\d{1,2})(?![\d/-])(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?""")
    private val clock = Regex("""\b\d{1,2}:\d{2}(?::\d{2})?\b""")
    private val labeledMemo = Regex(
        """(?:적요|사용처|가맹점(?:명)?)\s*[:：]?\s*([^\n]+?)(?=\s*(?:잔액|누적(?:금액)?|결제\s*수단|이용\s*한도)\s*[:：]?\s*(?:\d|[가-힣])|$)""",
        RegexOption.MULTILINE
    )
    private val paymentMethod = Regex("""결제\s*수단\s*[:：]?[^\n]*|\(\s*(?:삼성|현대|신한|KB국민|롯데|우리|하나|NH농협|BC)카드\s*\)|삼성월렛머니""")
    private val institutionLine = Regex("""(?m)^\s*(?:$institutionPattern)\s*$""", RegexOption.IGNORE_CASE)
    private val counterparty = Regex("""(?:^|\n|]\s*)([가-힣A-Za-z\d* ]{1,30}?)\s*님\s*(?:이|에게)\s*[\d,]+\s*원을?\s*보냈""")
    private val account = Regex("""(?:계좌|카드)?\s*\(\s*[\d*Xx-]{3,}\s*\)|(?<!\w)[\d*Xx]+(?:-[\d*Xx]+){1,}(?!\w)|(?<!\d)\d{4,}(?!\d)""")
    private val maskedName = Regex("""[가-힣*]{1,12}\s*님(?:에게|이)?|[가-힣]+\*+[가-힣]+""")
    private val details = Regex(
        """체크\s*카드|체크\s*승인|일시불|\d+\s*개월|(?:입금|출금|결제|승인|송금|이체|사용|납부|수신|수납)\s*(?:되었(?:습니다|어요)?|됐(?:습니다|어요)?|되었습니다|했습니다|했어요|완료|내역|알림|금액)?|(?:거래|승인)\s*금액|자동이체|보냈어요|받았어요|에서(?=\s|$)|(?:토스뱅크|카카오뱅크)?(?:입출금)?\s*통장"""
    )

    fun parse(packageName: String, title: String, body: String, receivedAt: Long, allowKakao: Boolean = true): ParsedTransaction? {
        val pkg = packageName.lowercase(Locale.ROOT)
        val appInstitution = institutions[pkg]
        if (appInstitution == null && pkg !in smsPackages && (pkg != KAKAO || !allowKakao)) return null

        val rawText = listOf(title.trim(), body.trim()).filter(String::isNotEmpty).distinct().joinToString("\n").take(3000)
        val normalized = spaces.replace(webSender.replace(rawText, "").replace("\r\n", "\n"), " ").trim()
        val bodyHeader = webSender.replace(body, "").trimStart().lineSequence().firstOrNull().orEmpty()
        val namedSender = if (pkg == KAKAO) {
            sender.find(title.trim()).takeIf { kakaoSender.matches(title.trim()) } ?: kakaoHeader.find(bodyHeader)
        } else {
            sender.find(title.trim()) ?: sender.find(bodyHeader)
        }
        if (pkg == KAKAO && namedSender == null) return null
        if (pkg in smsPackages && !financeKeyword.containsMatchIn(normalized)) return null
        if (pkg == "com.nhn.android.search" && namedSender?.groupValues?.get(1) != "네이버페이") return null
        if (noise.containsMatchIn(normalized)) return null

        val transactionText = otherMoney.replace(normalized, " ")
        val amounts = money.findAll(transactionText).toList()
        val amountMatch = amounts.firstOrNull { leadingMoney.containsMatchIn(transactionText.substring(0, it.range.first)) }
            ?: amounts.firstOrNull { trailingMoney.containsMatchIn(transactionText.substring(it.range.last + 1)) }
            ?: amounts.firstOrNull()
            ?: return null
        val amount = amountMatch.groupValues[1].replace(",", "").toLongOrNull()
            ?.takeIf { it in 1..999_999_999_999 } ?: return null

        val directionText = neutralAccount.replace(transactionText, "")
        val incoming = income.containsMatchIn(directionText) || incomingTransfer.containsMatchIn(directionText)
        val outgoing = expense.containsMatchIn(directionText) || "보냈" in incomingTransfer.replace(directionText, "")
        val direction = when {
            incoming && !outgoing -> DetectedDirection.INCOME
            outgoing && !incoming -> DetectedDirection.EXPENSE
            else -> DetectedDirection.UNKNOWN
        }
        val institution = when {
            pkg == KAKAO -> namedSender!!.groupValues[1]
            pkg in smsPackages -> namedSender?.groupValues?.get(1)
                ?: institutionRegex.find(normalized)?.value ?: "문자"
            pkg == "viva.republica.toss" && namedSender?.groupValues?.get(1) == "토스페이" -> "토스페이"
            else -> requireNotNull(appInstitution)
        }
        val receivedDate = Instant.ofEpochMilli(receivedAt).atZone(zone).toLocalDate()
        return ParsedTransaction(
            institution, direction, amount, merchant(transactionText, amountMatch), date(transactionText, receivedDate), rawText
        )
    }

    private fun date(text: String, receivedDate: LocalDate): LocalDate {
        for (match in datePattern.findAll(text)) {
            val year = match.groupValues[1].toIntOrNull()
            val month = match.groupValues[2].toInt()
            val day = match.groupValues[3].toInt()
            val years = if (year == null) (receivedDate.year - 1..receivedDate.year + 1).toList() else listOf(year)
            val closest = years.mapNotNull { runCatching { LocalDate.of(it, month, day) }.getOrNull() }
                .minByOrNull { kotlin.math.abs(ChronoUnit.DAYS.between(it, receivedDate)) }
            if (closest != null) return closest
        }
        return receivedDate
    }

    private fun merchant(text: String, amount: MatchResult): String {
        val labeled = labeledMemo.find(text)?.groupValues?.get(1)?.let(::cleanMemo).orEmpty()
        if (labeled.isNotEmpty()) return labeled
        counterparty.find(text)?.groupValues?.get(1)?.trim()?.let { return it }
        val after = cleanMemo(amountParticle.replace(text.substring(amount.range.last + 1), ""))
        if (after.isNotEmpty()) return after
        return cleanMemo(text.substring(0, amount.range.first))
    }

    private fun cleanMemo(text: String): String {
        val withoutHeaders = institutionLine.replace(header.replace(paymentMethod.replace(text, " "), " "), " ")
        val withoutDates = clock.replace(datePattern.replace(withoutHeaders, " "), " ")
        val withoutAccount = account.replace(maskedName.replace(money.replace(withoutDates, " "), " "), " ")
        val cleaned = details.replace(neutralAccount.replace(withoutAccount, " "), " ")
        return spaces.replace(cleaned.replace('\n', ' '), " ")
            .replace(Regex("""\(\s*\)|\[\s*]"""), "")
            .trim(' ', '\t', '\n', '\r', '-', ':', '：', '·', '/', '.', ',', '[', ']')
            .let { if (it.startsWith('(') && it.indexOf(')') == it.lastIndex) it.drop(1).dropLast(1).trim() else it }
            .take(120)
    }
}
