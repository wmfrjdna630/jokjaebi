package com.jokjebi.calendarbudget

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test
import java.time.Instant
import java.time.LocalDate

class TransactionNotificationParserTest {
    private val receivedAt = Instant.parse("2027-01-01T04:00:00Z").toEpochMilli()
    private val sms = "com.google.android.apps.messaging"
    private val kakao = "com.kakao.talk"
    private val toss = "viva.republica.toss"

    private data class Example(
        val pkg: String,
        val title: String,
        val body: String,
        val institution: String,
        val amount: Long,
        val direction: DetectedDirection,
        val merchant: String
    )

    @Test
    fun bankNotifications() {
        val expense = DetectedDirection.EXPENSE
        val income = DetectedDirection.INCOME
        val examples = listOf(
            Example(toss, "입금", "10,000원이 입금되었어요. (토스뱅크통장)", "토스뱅크", 10_000, income, ""),
            Example(toss, "토스뱅크", "홍길동 님이 50,000원을 보냈어요.", "토스뱅크", 50_000, income, "홍길동"),
            Example(toss, "토스뱅크", "[토스뱅크] 출금 4,500원\n스타벅스강남점\n잔액 32,100원", "토스뱅크", 4500, expense, "스타벅스강남점"),
            Example(toss, "토스페이", "스타벅스 강남점 에서 5,100원 결제", "토스페이", 5100, expense, "스타벅스 강남점"),
            Example("com.kakaobank.channel", "입금", "[카카오뱅크] 입금\n카카오뱅크 입출금통장\n50,000원 입금되었습니다.\n잔액 175,400원", "카카오뱅크", 50_000, income, ""),
            Example("com.kakaobank.channel", "카카오뱅크", "[카카오뱅크 체크카드 승인]\n8,500원 일시불\n(주)파리바게뜨 역삼역점\n남은 잔액 234,000원", "카카오뱅크", 8500, expense, "(주)파리바게뜨 역삼역점"),
            Example("com.kbankwith.smartbank", "", "[케이뱅크]\n[입금] 100,000원\n01/01 12:30\n적요: 홍길동\n잔액: 500,000원", "케이뱅크", 100_000, income, "홍길동"),
            Example("com.kbstar.kbalert", "", "[KB국민] 01/01 12:34 123-**-4567 출금 50,000원 잔액 1,200,000원 (통신요금)", "KB국민은행", 50_000, expense, "통신요금"),
            Example("com.shinhan.sbanking", "", "[신한은행] 01/01 12:34 계좌(1234) 출금 10,000원 (스타벅스) 잔액 500,000원", "신한은행", 10_000, expense, "스타벅스"),
            Example("com.hanabank.ebk.channel.android.hananbank", "", "[하나원큐] 입금 20,000원 (토스) 123-****-5678 잔액 150,000원", "하나은행", 20_000, income, "토스"),
            Example("com.wooribank.smart.npib", "", "[우리은행] 01/01 12:34 100-***-123456 입금 100,000원(홍길동) 잔액 2,000,000원", "우리은행", 100_000, income, "홍길동"),
            Example("nh.smart.allone", "", "[NH농협] 01/01 12:34 출금 30,000원 (352-****-***1-2) 잔액 450,000원 적요:이마트", "NH농협은행", 30_000, expense, "이마트"),
            Example("com.IBK.SmartPush.app", "", "[IBK기업은행] [출금] 통장 25,000원 01/01 12:34 (배달의민족) 잔액: 300,000원", "IBK기업은행", 25_000, expense, "배달의민족"),
            Example("kr.go.epost.mobile.app", "", "[우체국예금] 입금 50,000원 01/01 12:34 잔액: 400,000원 (홍길동)", "우체국", 50_000, income, "홍길동"),
            Example("com.kfcc.smartbank", "", "[새마을금고] [출금] 11,900원 01/01 12:34 잔액: 170,000원 (교통비)", "새마을금고", 11_900, expense, "교통비")
        )
        examples.forEach(::assertNotification)
    }

    @Test
    fun cardsAndPaymentServices() {
        val expense = DetectedDirection.EXPENSE
        val examples = listOf(
            Example("com.hyundaicard.appcard", "", "[현대카드] 홍길동 님, 배민현대카드 승인 9,200원 일시불, 3/1 18:30 다이소아성산업 누적287,514원", "현대카드", 9200, expense, "다이소아성산업"),
            Example("com.shcard.smartpay", "", "[신한카드] 김*신 체크승인 12,000원 05/12 14:25 편의점CU", "신한카드", 12_000, expense, "편의점CU"),
            Example("kr.co.samsungcard.mpocket", "", "[삼성카드] 홍*동님 01/01 12:30 일시불 35,000원 스타벅스강남점 누적 450,000원", "삼성카드", 35_000, expense, "스타벅스강남점"),
            Example("com.kbcard.cxh.appcard", "", "[KB국민카드] 홍*동님 01/01 12:30 일시불 35,000원 스타벅스강남점 누적 150,000원", "KB국민카드", 35_000, expense, "스타벅스강남점"),
            Example("com.hanaskcard.paycla", "", "[하나카드] 홍길동 님 승인 50,000원 일시불 05/12 16:00 이마트 역삼점", "하나카드", 50_000, expense, "이마트 역삼점"),
            Example("com.lcacApp", "", "[롯데카드] 홍*동님 01/01 12:30 일시불 35,000원 스타벅스강남점 누적금액 510,000원", "롯데카드", 35_000, expense, "스타벅스강남점"),
            Example("com.wooricard.wpay", "", "[우리카드] 홍길동님 승인 35,000원 일시불 05/12 15:10 (주)올리브영", "우리카드", 35_000, expense, "(주)올리브영"),
            Example("nh.smart.nhallonepay", "", "[NH농협카드] 승인 14,000원 잔여한도 2,450,000원 사용처: 서점", "NH농협카드", 14_000, expense, "서점"),
            Example("kvp.jjy.MispAndroid320", "", "[BC카드] 체크승인 1200원 가맹점명: 씨유", "BC카드", 1200, expense, "씨유"),
            Example("com.samsung.android.spay", "결제 완료", "12,500원 (신한카드)", "삼성월렛", 12_500, expense, ""),
            Example("com.kakaopay.app", "카카오페이", "결제 완료\n결제 금액: 18,000원\n사용처: 배민\n결제 수단: 카카오페이머니", "카카오페이", 18_000, expense, "배민"),
            Example("com.kakaopay.app", "카카오페이", "홍길동님에게 10,000원을 보냈어요.", "카카오페이", 10_000, expense, "홍길동"),
            Example("com.naverfin.payapp", "", "[네이버페이] [결제완료]\n반달상점\n24,900원\n결제수단: 네이버페이 머니", "네이버페이", 24_900, expense, "반달상점"),
            Example(sms, "", "[Web발신]\n[현대카드] 승인 9,200원 일시불 다이소", "현대카드", 9200, expense, "다이소"),
            Example("com.samsung.android.messaging", "01012345678", "[신한은행] 출금 21,000원 적요:택시", "신한은행", 21_000, expense, "택시"),
            Example(kakao, "카카오페이", "결제 금액: 18,000원\n사용처: 배민", "카카오페이", 18_000, expense, "배민"),
            Example(kakao, "알림톡", "[신한카드] 체크승인 12,000원 05/12 14:25 편의점CU", "신한카드", 12_000, expense, "편의점CU")
        )
        examples.forEach(::assertNotification)
    }

    @Test
    fun ambiguousDirectionsAndDates() {
        val unknown = DetectedDirection.UNKNOWN
        assertEquals(unknown, parse(toss, "", "계좌이체 완료 20,000원")?.direction)
        assertEquals(unknown, parse(toss, "", "송금 완료 20,000원")?.direction)
        assertEquals(unknown, parse(toss, "", "20,000원")?.direction)
        assertEquals(unknown, parse(toss, "", "출금 20,000원\n입금 20,000원")?.direction)
        assertEquals(LocalDate.of(2026, 12, 31), parse(toss, "", "12/31 23:59 출금 1,000원")?.date)
        assertEquals(LocalDate.of(2025, 9, 7), parse(toss, "", "2025-09-07 출금 1,000원")?.date)
        assertEquals(LocalDate.of(2027, 1, 1), parse(toss, "", "02/30 출금 1,000원")?.date)
        assertEquals(LocalDate.of(2027, 1, 1), parse(toss, "", "출금 1,000원")?.date)
        assertEquals(999_999_999_999L, parse(toss, "", "입금 999,999,999,999원")?.amount)
    }

    @Test
    fun discardsNoiseAndNonTransactionAmounts() {
        val noise = listOf(
            "인증번호 5100, 승인 12,000원",
            "인증 코드 5100, 결제 12,000원",
            "12,000원 취소",
            "체크카드 승인 USD 15.00 (＄15.00)\nAmazon.com\n잔액 85,000원",
            "카드 승인 USD 15.00 누적금액 510,000원 잔여한도 950,000원",
            "잔액부족으로 45,000원 거절",
            "출금예정 12,000원",
            "결제 예정 12,000원 D-1",
            "[광고] 10,000원 이벤트",
            "12,000원 포인트 적립",
            "입금 0원",
            "입금 1,000,000,000,000원",
            "출금 -1,000원",
            "출금 1,02원",
            "출금 100.00원"
        )
        noise.forEach { assertNull(it, parse(toss, "", it)) }
        assertNull(parse(sms, "친구", "밥값 15,000원"))
        assertNull(parse(kakao, "가족 모임", "신한카드로 18,000원 결제했어요."))
        assertNull(parse(kakao, "토스 모임", "출금 15,000원"))
        assertNull(TransactionNotificationParser.parse(kakao, "신한카드", "승인 15,000원", receivedAt, allowKakao = false))
        assertNull(parse("com.nhn.android.search", "네이버", "오늘의 쇼핑 10,000원"))
        assertNull(parse("example.unknown", "현대카드", "승인 15,000원"))
    }

    private fun assertNotification(example: Example) {
        val entry = parse(example.pkg, example.title, example.body)
        assertNotNull(example.body, entry)
        requireNotNull(entry)
        assertEquals(example.body, example.institution, entry.institution)
        assertEquals(example.body, example.amount, entry.amount)
        assertEquals(example.body, example.direction, entry.direction)
        assertEquals(example.body, example.merchant, entry.merchant)
    }

    private fun parse(pkg: String, title: String, body: String) =
        TransactionNotificationParser.parse(pkg, title, body, receivedAt)
}
