package com.jokjebi.calendarbudget

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException

class AppLogTest {
    @Test
    fun stripsSensitiveExceptionMessagesAndDisallowedCodesOrCallsites() {
        val secretError = IOException("국민은행 123-456 50000원 스타벅스 /data/user/0/secret")
        assertEquals("IOException", AppLog.sanitizeType(secretError, ""))
        assertEquals("IOException", AppLog.sanitizeType(secretError, "SECRET_TOKEN_LEAK"))
        assertEquals("network", AppLog.sanitizeType(secretError, "network"))

        class CustomSensitiveException(msg: String) : RuntimeException(msg)
        assertEquals("Exception", AppLog.sanitizeType(CustomSensitiveException("계좌번호 110-222"), ""))
        assertEquals("", AppLog.sanitizeType(null, "내부 메모"))

        val entry = AppLog.buildEntry(
            level = AppLog.Level.ERROR,
            source = "android",
            component = "Ledger",
            event = "ledger.save",
            type = AppLog.sanitizeType(secretError, "API_KEY_SECRET"),
            callsite = AppLog.sanitizeCallsite(arrayOf(
                StackTraceElement("com.jokjebi.calendarbudget.AppLog", "record", "AppLog.kt", 10),
                StackTraceElement("com.jokjebi.calendarbudget.CloudSync", "uploadLogs", "CloudSync.kt", 205),
            )),
            channel = "prod",
            versionCode = 11,
            createdAt = 1_767_337_200_000L,
            id = "00000000-0000-4000-8000-000000000001",
        )
        val raw = entry.toString()
        assertFalse(raw.contains("국민은행"))
        assertFalse(raw.contains("50000"))
        assertFalse(raw.contains("API_KEY_SECRET"))
        assertEquals("IOException", entry.getString("error_type"))
        assertEquals("CloudSync.kt:205", entry.getString("callsite"))

        val outside = AppLog.sanitizeCallsite(arrayOf(
            StackTraceElement("java.io.File", "open", "C:/Users/private/File.java", 42),
        ))
        assertEquals("", outside)
    }

    @Test
    fun resolvesOnlyAllowedWebEventsTypesAndAssetCallsites() {
        assertNull(AppLog.resolveWebEvent("ledger.secret_note", "TypeError", "app.js:12"))

        val runtime = AppLog.resolveWebEvent("web.runtime", "TypeError", "app.js:123")
        assertNotNull(runtime)
        assertEquals(AppLog.Level.ERROR, runtime!!.level)
        assertEquals("Web", runtime.component)
        assertEquals("TypeError", runtime.type)
        assertEquals("app.js:123", runtime.callsite)

        val sanitized = AppLog.resolveWebEvent("sync.conflict", "비밀에러", "https://evil.test/app.js:10")
        assertNotNull(sanitized)
        assertEquals(AppLog.Level.WARN, sanitized!!.level)
        assertEquals("Sync", sanitized.component)
        assertEquals("", sanitized.type)
        assertEquals("", sanitized.callsite)

        val info = AppLog.resolveWebEvent("sync.complete", "", "cloud-sync.js:194")
        assertNotNull(info)
        assertEquals(AppLog.Level.INFO, info!!.level)
    }

    @Test
    fun evaluatesRecordingPolicyByUploadLevel() {
        assertTrue(AppLog.shouldRecord(AppLog.Level.ERROR, "OFF"))
        assertTrue(AppLog.shouldRecord(AppLog.Level.WARN, "OFF"))
        assertFalse(AppLog.shouldRecord(AppLog.Level.INFO, "OFF"))
        assertFalse(AppLog.shouldRecord(AppLog.Level.INFO, "WARN"))
        assertTrue(AppLog.shouldRecord(AppLog.Level.INFO, "INFO"))
        assertFalse(AppLog.shouldRecord(AppLog.Level.DEBUG, "INFO"))
        assertTrue(AppLog.shouldRecord(AppLog.Level.DEBUG, "DEBUG"))
    }

    @Test
    fun rotatesRingBufferAt300RowsAndSelectsFilteredBatchesSafely() {
        var rows = emptyList<JSONObject>()
        for (i in 1..350) {
            rows = AppLogStore.appendRows(rows, sampleLog("id-$i", AppLog.Level.ERROR, i.toLong()))
        }
        assertEquals(AppLogStore.LIMIT, rows.size)
        assertEquals("id-51", rows.first().getJSONObject("log").getString("id"))
        assertEquals("id-350", rows.last().getJSONObject("log").getString("id"))

        val mixed = listOf(
            JSONObject().put("log", sampleLog("info-1", AppLog.Level.INFO, 1L)),
            JSONObject().put("log", sampleLog("warn-1", AppLog.Level.WARN, 2L)),
            JSONObject().put("log", sampleLog("err-1", AppLog.Level.ERROR, 3L)),
        )
        val (batch, changed) = AppLogStore.selectNextBatch(mixed, AppLog.Level.WARN)
        assertTrue(changed)
        assertTrue(mixed[0].optBoolean("sent"))
        assertNotNull(batch)
        assertEquals(setOf("warn-1", "err-1"), batch!!.ids)

        AppLogStore.markAcknowledged(mixed, batch.ids)
        assertNull(AppLogStore.selectNextBatch(mixed, AppLog.Level.WARN).first)
    }

    @Test
    fun respectsBatchCountLimitSkipsOversizedEntryAndRetiresPendingOnAccountSwitch() {
        val many = (1..35).map { i -> JSONObject().put("log", sampleLog("m-$i", AppLog.Level.ERROR, i.toLong())) }
        val (firstBatch, _) = AppLogStore.selectNextBatch(many, AppLog.Level.WARN)
        assertNotNull(firstBatch)
        assertEquals(AppLogStore.BATCH_LIMIT, firstBatch!!.ids.size)

        val oversized = JSONObject().put("log", sampleLog("huge", AppLog.Level.ERROR, 1L)
            .put("pad", "x".repeat(AppLogStore.MAX_BYTES + 100)))
        val normal = JSONObject().put("log", sampleLog("ok-after-huge", AppLog.Level.ERROR, 2L))
        val queue = listOf(oversized, normal)
        val (afterHuge, changed) = AppLogStore.selectNextBatch(queue, AppLog.Level.WARN)
        assertTrue(changed)
        assertTrue(oversized.optBoolean("sent"))
        assertNotNull(afterHuge)
        assertEquals(setOf("ok-after-huge"), afterHuge!!.ids)

        val pending = listOf(
            JSONObject().put("log", sampleLog("acct-a-1", AppLog.Level.ERROR, 10L)),
            JSONObject().put("log", sampleLog("acct-a-2", AppLog.Level.WARN, 11L)),
        )
        val (_, retired) = AppLogStore.markAllPendingSent(pending)
        assertTrue(retired)
        assertTrue(pending.all { it.optBoolean("sent") })
        assertFalse(AppLogStore.markAllPendingSent(pending).second)
    }

    private fun sampleLog(id: String, level: AppLog.Level, at: Long): JSONObject =
        AppLog.buildEntry(
            level = level,
            source = "android",
            component = "Sync",
            event = "sync.request",
            type = "network",
            callsite = "CloudSync.kt:218",
            channel = "prod",
            versionCode = 11,
            createdAt = at,
            id = id,
        )
}
