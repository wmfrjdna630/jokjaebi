package com.jokjebi.calendarbudget

import android.content.Context
import android.util.AtomicFile
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileNotFoundException

internal object AppLogStore {
    internal const val LIMIT = 300
    internal const val BATCH_LIMIT = 30
    internal const val MAX_BYTES = 24 * 1024
    data class Batch(val ids: Set<String>, val body: JSONObject)

    internal fun appendRows(rows: List<JSONObject>, log: JSONObject): List<JSONObject> =
        (rows + JSONObject().put("log", log)).takeLast(LIMIT)

    internal fun selectNextBatch(rows: List<JSONObject>, level: AppLog.Level?): Pair<Batch?, Boolean> {
        var changed = false
        val logs = JSONArray()
        val ids = mutableSetOf<String>()
        var bytes = 11 // {"logs":[]}
        for (entry in rows) {
            if (entry.optBoolean("sent")) continue
            val log = entry.getJSONObject("log")
            val severity = AppLog.Level.entries.firstOrNull { it.name == log.optString("level") }
            if (severity == null || level == null || severity < level) {
                entry.put("sent", true)
                changed = true
                continue
            }
            val itemBytes = log.toString().toByteArray(Charsets.UTF_8).size + 1
            if (11 + itemBytes > MAX_BYTES) {
                entry.put("sent", true)
                changed = true
                continue
            }
            if (bytes + itemBytes > MAX_BYTES || logs.length() == BATCH_LIMIT) break
            bytes += itemBytes
            logs.put(log)
            ids.add(log.getString("id"))
        }
        val batch = if (ids.isEmpty()) null else Batch(ids, JSONObject().put("logs", logs))
        return batch to changed
    }

    internal fun markAcknowledged(rows: List<JSONObject>, ids: Set<String>): List<JSONObject> {
        rows.filter { it.getJSONObject("log").optString("id") in ids }.forEach { it.put("sent", true) }
        return rows
    }

    internal fun markAllPendingSent(rows: List<JSONObject>): Pair<List<JSONObject>, Boolean> {
        val hadPending = rows.any { !it.optBoolean("sent") }
        if (hadPending) rows.forEach { it.put("sent", true) }
        return rows to hadPending
    }

    @Synchronized
    fun add(context: Context, log: JSONObject) {
        val file = file(context)
        write(file, appendRows(read(file), log))
    }

    @Synchronized
    fun local(context: Context): String =
        JSONArray(read(file(context)).asReversed().map { it.getJSONObject("log") }).toString()

    @Synchronized
    fun next(context: Context, level: AppLog.Level?): Batch? {
        val file = file(context)
        val rows = read(file)
        val (batch, changed) = selectNextBatch(rows, level)
        if (changed) write(file, rows)
        return batch
    }

    @Synchronized
    fun hasPending(context: Context) = read(file(context)).any { !it.optBoolean("sent") }

    @Synchronized
    fun acknowledge(context: Context, ids: Set<String>) {
        val file = file(context)
        write(file, markAcknowledged(read(file), ids))
    }

    @Synchronized
    fun finishPending(context: Context) {
        val file = file(context)
        val (rows, changed) = markAllPendingSent(read(file))
        if (changed) write(file, rows)
    }

    private fun file(context: Context) = AtomicFile(File(context.noBackupFilesDir, "app-logs.jsonl"))

    private fun read(file: AtomicFile): List<JSONObject> = try {
        file.openRead().bufferedReader(Charsets.UTF_8).useLines { lines ->
            lines.mapNotNull { line ->
                runCatching { JSONObject(line).takeIf { it.optJSONObject("log") != null } }.getOrNull()
            }.toList().takeLast(LIMIT)
        }
    } catch (_: FileNotFoundException) {
        emptyList()
    }

    private fun write(file: AtomicFile, entries: List<JSONObject>) {
        val output = file.startWrite()
        try {
            for (entry in entries) output.write((entry.toString() + "\n").toByteArray(Charsets.UTF_8))
            file.finishWrite(output)
        } catch (error: Exception) {
            file.failWrite(output)
            throw error
        }
    }
}
