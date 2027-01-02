package com.jokjebi.calendarbudget

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ImageDecoder
import android.net.Uri
import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.IOException
import kotlin.math.roundToInt

internal const val MAX_IMPORT_IMAGES = 5
private const val MAX_IMAGE_EDGE = 1600
private const val JPEG_QUALITY = 80

internal val GEMINI_API_KEY_REGEX = Regex("[a-zA-Z0-9._~+/=-]{1,512}")

internal class GeminiScreenshotImport(private val context: Context, private val cloud: CloudSync) {
    fun analyze(images: List<Uri>, prompt: String, schema: String): String {
        if (images.size !in 1..MAX_IMPORT_IMAGES || images.any { it.scheme != "content" }) {
            fail("사진을 최대 ${MAX_IMPORT_IMAGES}장까지 선택해 주세요.")
        }
        if (prompt.isBlank() || prompt.length > 8_000 || schema.length > 8_000) fail("인식 요청 형식을 확인해 주세요.")
        val encodedImages = images.mapIndexed { index, uri ->
            if (Thread.currentThread().isInterrupted) fail("사진 인식이 중단됐어요.")
            try {
                jpegData(uri)
            } catch (error: Exception) {
                AppLog.e(context, "Vision", "vision.prepare", error, if (error is CompressionFailure) "compress" else "decode")
                fail("${index + 1}번째 사진을 열지 못했어요. 사진을 다시 선택해 주세요.")
            }
        }
        val mode = JSONObject(schema).getJSONObject("properties").getJSONObject("mode").getJSONArray("enum").getString(0)
        if (encodedImages.sumOf { it.length } > 11_999_000) {
            AppLog.w(context, "Vision", "vision.prepare", code = "size")
            fail("사진 용량이 너무 커요. 나눠서 인식해 주세요.")
        }
        val response = cloud.perform("vision", JSONObject().put("mode", mode).put("images", JSONArray(encodedImages)).toString())
        if (response.has("error")) fail(response.getString("message"))
        return response.toString()
    }

    fun imagePreview(uri: Uri, maxEdge: Int, quality: Int): String =
        "data:image/jpeg;base64,${jpegData(uri, maxEdge, quality)}"

    private fun jpegData(uri: Uri, maxEdge: Int = MAX_IMAGE_EDGE, quality: Int = JPEG_QUALITY): String {
        val source = ImageDecoder.createSource(context.contentResolver, uri)
        val decoded = ImageDecoder.decodeBitmap(source) { decoder, info, _ ->
            decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
            val (width, height) = info.size.let { it.width to it.height }
            val longest = maxOf(width, height)
            if (longest > maxEdge) {
                val scale = maxEdge.toDouble() / longest
                decoder.setTargetSize((width * scale).roundToInt().coerceAtLeast(1), (height * scale).roundToInt().coerceAtLeast(1))
            }
        }
        try {
            val image = if (decoded.hasAlpha()) {
                Bitmap.createBitmap(decoded.width, decoded.height, Bitmap.Config.ARGB_8888).also {
                    val canvas = Canvas(it)
                    canvas.drawColor(Color.WHITE)
                    canvas.drawBitmap(decoded, 0f, 0f, null)
                }
            } else decoded
            try {
                val output = ByteArrayOutputStream()
                if (!image.compress(Bitmap.CompressFormat.JPEG, quality, output)) throw CompressionFailure()
                return Base64.encodeToString(output.toByteArray(), Base64.NO_WRAP)
            } finally {
                if (image !== decoded) image.recycle()
            }
        } finally {
            decoded.recycle()
        }
    }

    private class CompressionFailure : IOException()

    private fun fail(message: String): Nothing = throw ScreenshotImportException(message)
}

internal class ScreenshotImportException(message: String) : RuntimeException(message)
