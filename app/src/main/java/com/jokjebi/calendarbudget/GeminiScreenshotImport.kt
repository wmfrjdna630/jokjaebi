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
import java.net.HttpURLConnection
import java.net.SocketTimeoutException
import java.net.URL
import kotlin.math.roundToInt

internal const val MAX_IMPORT_IMAGES = 5
private const val MAX_IMAGE_EDGE = 1600
private const val JPEG_QUALITY = 80
private const val DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite"
private const val MAX_REQUEST_BYTES = 20_000_000
private const val MAX_RESPONSE_BYTES = 2 * 1024 * 1024
private const val KEY = "apiKey"
private const val MODEL = "model"

internal val GEMINI_API_KEY_REGEX = Regex("[a-zA-Z0-9._~+/=-]{1,512}")

internal class GeminiScreenshotImport(private val context: Context, private val cloud: CloudSync) {
    private val settings = context.getSharedPreferences("gemini_screenshot_import", Context.MODE_PRIVATE)
    private val validModel = Regex("[a-zA-Z0-9][a-zA-Z0-9._-]{0,119}")
    private val validKey = GEMINI_API_KEY_REGEX

    fun settingsForWeb(): String = JSONObject()
        .put("hasKey", !settings.getString(KEY, null).isNullOrEmpty())
        .put("model", settings.getString(MODEL, DEFAULT_GEMINI_MODEL))
        .put("defaultModel", DEFAULT_GEMINI_MODEL)
        .toString()

    fun saveSettings(key: String, modelName: String): String {
        val trimmedKey = key.trim()
        val model = modelName.trim().removePrefix("models/").ifBlank { DEFAULT_GEMINI_MODEL }
        if (!validModel.matches(model)) return "올바른 Gemini 모델명을 입력해 주세요."
        if (trimmedKey.isNotEmpty() && !validKey.matches(trimmedKey)) return "Gemini API 키를 확인해 주세요."
        val editor = settings.edit().putString(MODEL, model)
        if (trimmedKey.isNotEmpty()) editor.putString(KEY, trimmedKey)
        return if (editor.commit()) "" else "Gemini 설정을 저장하지 못했어요."
    }

    fun clearKey(): Boolean = settings.edit().remove(KEY).commit()

    fun analyze(images: List<Uri>, prompt: String, schema: String): String {
        if (images.size !in 1..MAX_IMPORT_IMAGES || images.any { it.scheme != "content" }) {
            fail("사진을 최대 ${MAX_IMPORT_IMAGES}장까지 선택해 주세요.")
        }
        if (prompt.isBlank() || prompt.length > 8_000 || schema.length > 8_000) fail("인식 요청 형식을 확인해 주세요.")
        val encodedImages = images.mapIndexed { index, uri ->
            if (Thread.currentThread().isInterrupted) fail("사진 인식이 중단됐어요.")
            try {
                jpegData(uri)
            } catch (_: Exception) {
                fail("${index + 1}번째 사진을 열지 못했어요. 사진을 다시 선택해 주세요.")
            }
        }
        if (!BuildConfig.IS_TEST_ENV) {
            val mode = JSONObject(schema).getJSONObject("properties").getJSONObject("mode").getJSONArray("enum").getString(0)
            if (encodedImages.sumOf { it.length } > 11_999_000) fail("사진 용량이 너무 커요. 나눠서 인식해 주세요.")
            val response = cloud.perform("vision", JSONObject().put("mode", mode).put("images", JSONArray(encodedImages)).toString())
            if (response.has("error")) fail(response.getString("message"))
            return response.toString()
        }
        val config = settings.all
        val key = config[KEY] as? String ?: fail("Gemini API 키를 먼저 등록해 주세요.")
        val model = config[MODEL] as? String ?: DEFAULT_GEMINI_MODEL
        if (!validModel.matches(model) || !validKey.matches(key)) fail("Gemini API 키와 모델 설정을 확인해 주세요.")
        val parts = JSONArray().put(JSONObject().put("text", prompt))
        encodedImages.forEach { encoded ->
            parts.put(JSONObject().put("inlineData", JSONObject().put("mimeType", "image/jpeg").put("data", encoded)))
        }
        val payload = JSONObject()
            .put("contents", JSONArray().put(JSONObject().put("role", "user").put("parts", parts)))
            .put("generationConfig", JSONObject()
                .put("responseMimeType", "application/json")
                .put("responseJsonSchema", JSONObject(schema))
                .put("maxOutputTokens", 16384))
            .toString().toByteArray(Charsets.UTF_8)
        if (payload.size > MAX_REQUEST_BYTES) fail("사진 용량이 너무 커요. 더 적은 장수로 나눠 인식해 주세요.")
        if (Thread.currentThread().isInterrupted) fail("사진 인식이 중단됐어요.")
        return request(model, key, payload)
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
                if (!image.compress(Bitmap.CompressFormat.JPEG, quality, output)) throw IOException()
                return Base64.encodeToString(output.toByteArray(), Base64.NO_WRAP)
            } finally {
                if (image !== decoded) image.recycle()
            }
        } finally {
            decoded.recycle()
        }
    }

    private fun request(model: String, key: String, payload: ByteArray): String {
        val connection = URL("https://generativelanguage.googleapis.com/v1beta/models/$model:generateContent")
            .openConnection() as HttpURLConnection
        try {
            connection.requestMethod = "POST"
            connection.connectTimeout = 15_000
            connection.readTimeout = 90_000
            connection.instanceFollowRedirects = false
            connection.doOutput = true
            connection.setRequestProperty("x-goog-api-key", key)
            connection.setRequestProperty("Content-Type", "application/json; charset=utf-8")
            connection.setFixedLengthStreamingMode(payload.size)
            connection.outputStream.use { it.write(payload) }

            val status = connection.responseCode
            if (status !in 200..299) fail(when (status) {
                400 -> "Gemini가 요청을 처리하지 못했어요. API 키와 모델 설정을 확인해 주세요."
                401, 403 -> "Gemini API 키 또는 프로젝트 권한을 확인해 주세요."
                402 -> "Gemini 선불 크레딧이 부족해요. AI Studio 결제(Billing)에서 크레딧을 충전해 주세요."
                404 -> "Gemini 모델을 찾을 수 없어요. 설정에서 모델명을 확인해 주세요."
                413 -> "사진 용량이 너무 커요. 더 적은 장수로 나눠 인식해 주세요."
                429 -> "Gemini 사용 한도에 도달했어요. AI Studio에서 요금제와 한도를 확인해 주세요."
                else -> "Gemini에서 사진을 인식하지 못했어요. 잠시 후 다시 시도해 주세요."
            })
            val output = ByteArrayOutputStream()
            connection.inputStream.use { input ->
                val buffer = ByteArray(8192)
                while (true) {
                    val count = input.read(buffer)
                    if (count < 0) break
                    if (output.size() + count > MAX_RESPONSE_BYTES) fail("인식 결과가 너무 커요. 사진을 나눠 인식해 주세요.")
                    output.write(buffer, 0, count)
                }
            }
            val response = JSONObject(output.toString(Charsets.UTF_8.name()))
            val candidate = response.optJSONArray("candidates")?.optJSONObject(0)
                ?: fail("Gemini가 인식 결과를 보내지 않았어요.")
            if (candidate.optString("finishReason") == "MAX_TOKENS") fail("인식 결과가 잘렸어요. 사진을 나눠 인식해 주세요.")
            val parts = candidate.optJSONObject("content")?.optJSONArray("parts")
                ?: fail("Gemini에서 읽을 수 있는 결과를 받지 못했어요.")
            return buildString {
                for (i in 0 until parts.length()) {
                    val part = parts.optJSONObject(i) ?: continue
                    if (!part.optBoolean("thought")) append(part.optString("text"))
                }
            }.ifBlank { fail("Gemini에서 읽을 수 있는 결과를 받지 못했어요.") }
        } catch (_: SocketTimeoutException) {
            fail("Gemini 응답을 기다리다 시간이 초과됐어요.")
        } catch (_: IOException) {
            fail("Gemini에 연결하지 못했어요. 인터넷 연결을 확인해 주세요.")
        } finally {
            connection.disconnect()
        }
    }

    private fun fail(message: String): Nothing = throw ScreenshotImportException(message)
}

internal class ScreenshotImportException(message: String) : RuntimeException(message)
