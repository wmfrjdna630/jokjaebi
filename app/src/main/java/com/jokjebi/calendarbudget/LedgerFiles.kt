package com.jokjebi.calendarbudget

import android.util.AtomicFile
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.OutputStream
import java.time.LocalDate
import java.time.YearMonth
import java.time.ZoneId
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream

internal class LedgerStore(private val file: File) {
    private val storage = AtomicFile(file)

    fun exists() = synchronized(lock) { file.exists() || File(file.path + ".bak").exists() }

    fun load(): Ledger = synchronized(lock) {
        val raw = JSONObject(storage.readFully().toString(Charsets.UTF_8))
        decodeBackup(raw)
    }

    fun loadAndMigrateIfNeeded(): Ledger = synchronized(lock) {
        val raw = JSONObject(storage.readFully().toString(Charsets.UTF_8))
        val rem = raw.optJSONObject("state")?.optJSONObject("reminder")
        val needsMigration = rem == null ||
            !rem.has("defaultHourVersion") ||
            rem.isNull("defaultHourVersion") ||
            rem.optInt("defaultHourVersion", 1) < REMINDER_TIME_VERSION
        val decoded = decodeBackup(raw)
        if (needsMigration) {
            save(decoded)
        }
        decoded
    }

    fun save(ledger: Ledger) = synchronized(lock) {
        val bytes = encodeBackup(ledger).toByteArray(Charsets.UTF_8)
        val output = storage.startWrite()
        try {
            output.write(bytes)
            storage.finishWrite(output)
        } catch (error: Exception) {
            storage.failWrite(output)
            throw error
        }
    }

    companion object {
        val lock = Any()
    }
}

internal fun encodeBackup(ledger: Ledger): String = JSONObject()
    .put("version", 2)
    .put("state", JSONObject()
        .put("spendBudget", ledger.spendBudget)
        .put("allowanceId", ledger.allowanceId ?: JSONObject.NULL)
        .put("reminder", ledger.reminder.asJson())
        .put("rules", JSONArray(ledger.rules.map(Rule::asJson)))
        .put("periods", JSONArray(ledger.periods.map(Period::asJson))))
    .toString(2)

private fun ReminderSettings.asJson() = JSONObject()
    .put("enabled", enabled)
    .put("hour", hour)
    .put("minute", minute)
    .put("dayBefore", dayBefore)
    .put("sameDay", sameDay)
    .put("defaultHourVersion", defaultHourVersion)

private fun Rule.asJson(): JSONObject {
    val shift = effectiveHolidayShift
    return JSONObject()
        .put("id", id).put("name", name).put("kind", kind.name)
        .put("day", day).put("amount", amount).put("account", account)
        .put("variable", variable)
        .put("holidayShift", shift.name)
        .put("shiftHoliday", shift == HolidayShift.NEXT)
        .put("notify", if (kind == Kind.EXPENSE) notify else false)
}

private fun Entry.asJson() = JSONObject()
    .put("id", id).put("name", name).put("kind", kind.name)
    .put("amount", amount).put("date", date.toString()).put("account", account)
    .put("ruleId", ruleId ?: JSONObject.NULL).put("due", due?.toString() ?: JSONObject.NULL)
    .put("memo", memo).put("unconfirmed", unconfirmed)

private fun Period.asJson() = JSONObject()
    .put("id", id).put("month", month.toString()).put("title", title)
    .put("start", start.toString()).put("end", end.toString()).put("carry", carry)
    .put("entries", JSONArray(entries.map(Entry::asJson)))
    .put("rules", JSONArray(rules.map(Rule::asJson)))
    .put("allowanceId", allowanceId ?: JSONObject.NULL)
    .put("extensionDays", extensionDays)
    .put("skippedOccurrences", JSONArray(skippedOccurrences))

internal class BackupFormatException(val code: String) : IllegalStateException("지원하지 않는 백업 형식이에요.")

internal fun decodeBackup(bundle: JSONObject): Ledger {
    val state = bundle.getJSONObject("state")
    val ledger = when (bundle.integer("version")) {
        1L -> decodeLegacy(state)
        2L -> {
            val periods = state.objects("periods")
            Ledger(
                periods.map(::decodePeriod),
                state.objects("rules").map(::decodeRule),
                state.optional("allowanceId"),
                state.integer("spendBudget"),
                decodeReminder(state.optJSONObject("reminder")),
            )
        }
        else -> throw BackupFormatException("version")
    }
    validate(ledger)
    return ledger
}

private fun decodeReminder(value: JSONObject?): ReminderSettings {
    if (value == null) return ReminderSettings()
    val ver = if (value.has("defaultHourVersion") && !value.isNull("defaultHourVersion")) {
        Math.toIntExact(value.integer("defaultHourVersion"))
    } else 1
    val migrated = ver < REMINDER_TIME_VERSION
    return ReminderSettings(
        enabled = value.optBoolean("enabled", true),
        hour = if (migrated) 9 else if (value.has("hour") && !value.isNull("hour")) Math.toIntExact(value.integer("hour")) else 9,
        minute = if (migrated) 0 else if (value.has("minute") && !value.isNull("minute")) Math.toIntExact(value.integer("minute")) else 0,
        dayBefore = value.optBoolean("dayBefore", true),
        sameDay = value.optBoolean("sameDay", true),
        defaultHourVersion = REMINDER_TIME_VERSION,
    )
}

private fun decodePeriod(value: JSONObject): Period {
    val start = value.date("start")
    val end = value.date("end")
    val extensionDays = if (value.has("extensionDays") && !value.isNull("extensionDays")) {
        Math.toIntExact(value.integer("extensionDays")).coerceAtLeast(0)
    } else 0
    val skipped = value.optJSONArray("skippedOccurrences")?.let { arr ->
        List(arr.length()) { arr.optString(it) }.filter { it.isNotBlank() }
    } ?: emptyList()
    return Period(
        value.text("id"), YearMonth.parse(value.text("month")), value.text("title"), start, end, value.integer("carry"),
        value.objects("entries").map(::decodeEntry), value.objects("rules").map(::decodeRule),
        value.optional("allowanceId"), extensionDays, skipped,
    )
}

private fun decodeRule(value: JSONObject): Rule {
    val kind = Kind.valueOf(value.text("kind"))
    val isExpense = kind == Kind.EXPENSE
    val rawShift = value.optional("holidayShift")
    val holidayShift = when (rawShift) {
        "NONE" -> HolidayShift.NONE
        "PREV" -> HolidayShift.PREV
        "NEXT" -> HolidayShift.NEXT
        else -> if (value.optBoolean("shiftHoliday", false)) HolidayShift.NEXT else HolidayShift.NONE
    }
    return Rule(
        value.text("id"), value.text("name"), kind,
        Math.toIntExact(value.integer("day")), value.integer("amount"), value.text("account"),
        value.optBoolean("variable", false),
        holidayShift == HolidayShift.NEXT,
        if (isExpense) value.optBoolean("notify", true) else false,
        holidayShift,
    )
}

private fun decodeEntry(value: JSONObject) = Entry(
    value.text("id"), value.text("name"), Kind.valueOf(value.text("kind")), value.integer("amount"),
    value.date("date"), value.text("account"), value.optional("ruleId"),
    value.optional("due")?.let(LocalDate::parse),
    value.optional("memo").orEmpty(),
    value.optBoolean("unconfirmed", false),
)

private fun decodeLegacy(state: JSONObject): Ledger {
    val accounts = state.objects("accounts").associate { it.text("id") to it.text("name") }
    val oldRules = state.objects("rules")
    val templates = mapOf(
        "r0" to listOf("휴대폰 요금", "expense", "4", "24000", "a2", "월 4일은 임시 설정"),
        "r1" to listOf("엔화 환전", "exchange", "4", "100000", "a2", "하나 트래블로그"),
        "r2" to listOf("월급", "income", "10", "400000", "a1", "예상 금액"),
        "r3" to listOf("SCHG 3주 자동매수", "investment", "11", "150000", "a1", "실제 체결일과 금액은 달라질 수 있음"),
        "r4" to listOf("K-패스 교통비", "expense", "15", "90000", "a1", "20시 · 예상 80,000~100,000원"),
        "r5" to listOf("용돈", "income", "29", "500000", "a0", "28~30일 · 실제 수령일에 새 관리 월 시작"),
    )
    val months = state.objects("months").sortedBy { it.date("start") }
    val activeRules = oldRules.filter { rule ->
        val fields = listOf("name", "type", "day", "amount", "account", "note").map { rule.optString(it) }
        rule.optBoolean("active", true) && rule.text("type") != "transfer" &&
            (months.isNotEmpty() || templates[rule.text("id")] != fields)
    }
    val rules = activeRules.map {
        Rule(it.text("id"), it.text("name"), legacyKind(it.text("type")), Math.toIntExact(it.integer("day")),
            it.integer("amount"), accounts[it.text("account")].orEmpty())
    }
    val allowanceIds = oldRules.filter { it.optBoolean("startsMonth") && it.text("type") == "income" }
        .map { it.text("id") }.toSet()
    val allowance = rules.firstOrNull { it.id in allowanceIds }?.id
    val entriesByMonth = months.associate { it.text("id") to mutableListOf<Entry>() }
    for ((index, month) in months.withIndex()) {
        val monthStart = month.date("start")
        val nextStart = months.getOrNull(index + 1)?.date("start")
        for (item in month.objects("entries")) {
            val type = item.text("type")
            val status = item.text("status")
            if (type == "transfer" || status == "canceled") continue
            val date = item.date("date")
            require(date in monthStart..LAST_DATE)
            val target = if (nextStart != null && date >= nextStart) {
                if (status != "done") continue
                months.last { it.date("start") <= date }
            } else month
            val ruleId = item.optional("ruleId")
            val due = if (ruleId == null || ruleId in allowanceIds && date == monthStart) null else date
            entriesByMonth.getValue(target.text("id")).add(Entry(
                item.text("id"), item.text("name"), legacyKind(type), item.integer("amount"), date,
                accounts[item.text("account")].orEmpty(), ruleId, due,
            ))
        }
    }
    val periods = months.mapIndexed { index, month ->
        val label = YearMonth.parse(month.text("title"))
        val start = month.date("start")
        val entries = entriesByMonth.getValue(month.text("id"))
        val end = months.getOrNull(index + 1)?.date("start")?.minusDays(1)
            ?: maxOf(minOf(start.plusDays(29), LAST_DATE), entries.maxOfOrNull { it.date } ?: start)
        Period(month.text("id"), label, "${label.monthValue}월 달력 가계부", start, end,
            month.integer("carry"), entries, rules, allowance)
    }
    return Ledger(periods, rules, allowance, state.integer("dateCost"))
}

private fun legacyKind(type: String) = when (type) {
    "income" -> Kind.INCOME
    "expense", "investment", "exchange", "saving" -> Kind.EXPENSE
    else -> error("알 수 없는 거래 유형이에요.")
}

private const val MAX_ID_LEN = 128
private const val MAX_TEXT_LEN = 200
private const val MAX_MEMO_LEN = 2000

private fun validate(ledger: Ledger) {
    fun checkRules(rules: List<Rule>, allowanceId: String?) {
        require(rules.distinctBy { it.id }.size == rules.size)
        require(rules.all {
            it.id.isNotBlank() && it.id.length <= MAX_ID_LEN &&
                it.name.isNotBlank() && it.name.length <= MAX_TEXT_LEN &&
                it.account.length <= MAX_TEXT_LEN &&
                it.day in 1..31 && it.amount in 1..MAX_AMOUNT
        })
        require(allowanceId == null || rules.any { it.id == allowanceId && it.kind == Kind.INCOME })
    }
    require(ledger.spendBudget in 1..MAX_AMOUNT)
    require(ledger.reminder.hour in 0..23 && ledger.reminder.minute in 0..59)
    checkRules(ledger.rules, ledger.allowanceId)
    require(ledger.periods.distinctBy { it.id }.size == ledger.periods.size)
    require(ledger.periods.distinctBy { it.month }.size == ledger.periods.size)
    // Gaps between periods are allowed; overlaps are not.
    require(ledger.periods.zipWithNext().all { (left, right) -> left.end < right.start })
    val entryIds = mutableSetOf<String>()
    for (period in ledger.periods) {
        require(
            period.id.isNotBlank() && period.id.length <= MAX_ID_LEN &&
                period.title.isNotBlank() && period.title.length <= MAX_TEXT_LEN &&
                period.month.year in 1900..9999
        )
        require(period.start >= FIRST_DATE && period.end in period.start..LAST_DATE)
        require(period.carry in -MAX_AMOUNT..MAX_AMOUNT)
        checkRules(period.rules, period.allowanceId)
        require(period.entries.all {
            it.id.isNotBlank() && it.id.length <= MAX_ID_LEN && entryIds.add(it.id) &&
                it.name.isNotBlank() && it.name.length <= MAX_TEXT_LEN &&
                it.account.length <= MAX_TEXT_LEN && it.memo.length <= MAX_MEMO_LEN &&
                it.date in period.start..period.end &&
                it.amount in 1..MAX_AMOUNT && (it.due == null || it.ruleId != null && it.due in FIRST_DATE..LAST_DATE)
        })
    }
}

private fun JSONObject.text(key: String) = get(key) as String
private fun JSONObject.optional(key: String) = if (!has(key) || isNull(key)) null else text(key)
private fun JSONObject.integer(key: String): Long = when (val value = get(key)) {
    is Int -> value.toLong()
    is Long -> value
    else -> error("정수가 필요해요.")
}
private fun JSONObject.date(key: String) = LocalDate.parse(text(key))
private fun JSONObject.objects(key: String) = getJSONArray(key).let { list ->
    List(list.length()) { list.getJSONObject(it) }
}

internal const val XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"

internal fun exportExcel(
    period: Period,
    destination: OutputStream,
    includeFuture: Boolean = true,
    today: LocalDate = LocalDate.now(ZoneId.of("Asia/Seoul")),
) {
    val packageNamespace = "http://schemas.openxmlformats.org/package/2006"
    val documentNamespace = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
    val sheetNamespace = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
    val entriesToExport = (if (includeFuture) period.entries else period.entries.filter { it.date <= today })
        .sortedBy { it.date }
    ZipOutputStream(destination).use { zip ->
        fun part(path: String, body: String) {
            zip.putNextEntry(ZipEntry(path))
            zip.write(("<?xml version=\"1.0\" encoding=\"UTF-8\"?>" + body.trimIndent()).toByteArray(Charsets.UTF_8))
            zip.closeEntry()
        }
        part("[Content_Types].xml", """
            <Types xmlns="$packageNamespace/content-types">
                <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
                <Default Extension="xml" ContentType="application/xml"/>
                <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
                <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
            </Types>
        """)
        part("_rels/.rels", """
            <Relationships xmlns="$packageNamespace/relationships">
                <Relationship Id="rId1" Type="$documentNamespace/officeDocument" Target="xl/workbook.xml"/>
            </Relationships>
        """)
        part("xl/workbook.xml", """
            <workbook xmlns="$sheetNamespace" xmlns:r="$documentNamespace">
                <sheets><sheet name="거래 내역" sheetId="1" r:id="rId1"/></sheets>
            </workbook>
        """)
        part("xl/_rels/workbook.xml.rels", """
            <Relationships xmlns="$packageNamespace/relationships">
                <Relationship Id="rId1" Type="$documentNamespace/worksheet" Target="worksheets/sheet1.xml"/>
            </Relationships>
        """)
        part("xl/worksheets/sheet1.xml", buildString {
            append("<worksheet xmlns=\"$sheetNamespace\"><cols>")
            append("<col min=\"1\" max=\"2\" width=\"15\" customWidth=\"1\"/>")
            append("<col min=\"3\" max=\"3\" width=\"28\" customWidth=\"1\"/>")
            append("<col min=\"4\" max=\"6\" width=\"17\" customWidth=\"1\"/>")
            append("<col min=\"7\" max=\"7\" width=\"24\" customWidth=\"1\"/>")
            append("</cols><sheetData>")
            fun row(number: Int, cells: List<Any>) {
                append("<row r=\"$number\">")
                for ((index, cell) in cells.withIndex()) {
                    val ref = "${'A' + index}$number"
                    if (cell is Long) append("<c r=\"$ref\"><v>$cell</v></c>")
                    else append("<c r=\"$ref\" t=\"inlineStr\"><is><t xml:space=\"preserve\">${xml(cell.toString())}</t></is></c>")
                }
                append("</row>")
            }
            row(1, listOf("날짜", "관리 월", "거래 이름", "수입·지출 구분", "금액", "계좌명", "메모"))
            for ((index, entry) in entriesToExport.withIndex()) {
                val kindLabel = if (entry.date > today) "${entry.kind.label} (예정)" else entry.kind.label
                row(index + 2, listOf(entry.date, period.month, entry.name, kindLabel, entry.amount, entry.account, entry.memo))
            }
            append("</sheetData></worksheet>")
        })
    }
}

private fun xml(value: String): String = buildString {
    value.codePoints().forEachOrdered { code ->
        when (code) {
            38 -> append("&amp;")
            60 -> append("&lt;")
            62 -> append("&gt;")
            13 -> append("&#13;")
            9, 10, in 32..0xD7FF, in 0xE000..0xFFFD, in 0x10000..0x10FFFF -> appendCodePoint(code)
        }
    }
}
