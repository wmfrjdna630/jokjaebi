package com.jokjebi.calendarbudget

import android.content.Context
import android.net.Uri
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import android.util.Base64
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileNotFoundException
import java.io.IOException
import java.net.URI
import java.util.Locale
import java.security.KeyStore
import java.security.MessageDigest
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import javax.net.ssl.HttpsURLConnection

internal class CloudSync(private val context: Context) {
    private val credentials = AtomicFile(File(context.noBackupFilesDir, "cloud-sync-credentials"))
    private val state = AtomicFile(File(context.noBackupFilesDir, "cloud-sync-state.json"))
    private val googlePending = AtomicFile(File(context.noBackupFilesDir, "cloud-google-pending.json"))
    @Volatile private var adminUnlocked = false

    fun settings(): String = runCatching {
        val config = readCredentials()
        JSONObject().put("connected", config != null).put("url", config?.origin ?: DEFAULT_ORIGIN)
            .put("google", config?.google == true).put("adminUnlocked", adminUnlocked)
            .put("managed", true).toString()
    }.getOrElse {
        AppLog.e(context, "Auth", "auth.credentials", it)
        JSONObject().put("connected", false).put("url", DEFAULT_ORIGIN).put("managed", true)
            .put("error", "클라우드 인증 정보를 읽지 못했어요. 다시 연결해 주세요.").toString()
    }

    fun loadState(): String = synchronized(credentialLock) {
        try {
            state.readFully().toString(Charsets.UTF_8)
        } catch (_: FileNotFoundException) {
            ""
        }
    }

    fun saveState(value: String): Boolean = synchronized(credentialLock) {
        runCatching { write(state, value.toByteArray(Charsets.UTF_8)) }
            .onFailure { AppLog.e(context, "Sync", "sync.state", it) }.isSuccess
    }

    fun lockAdmin() {
        adminUnlocked = false
    }

    fun beginGoogleLogin(): JSONObject = result("Auth", "auth.google") {
        val verifier = randomToken()
        val state = randomToken()
        val challenge = base64Url(MessageDigest.getInstance("SHA-256").digest(verifier.toByteArray(Charsets.US_ASCII)))
        val data = JSONObject().put("challenge", challenge).put("returnState", state).put("channel", BuildConfig.FLAVOR)
        val old = runCatching(::readCredentials).getOrNull()?.takeIf { it.origin == DEFAULT_ORIGIN }
        val response = request(DEFAULT_ORIGIN, "/auth/app/start", data, old?.token)
        val url = Uri.parse(response.getString("url"))
        if (url.scheme != "https" || url.encodedAuthority != Uri.parse(DEFAULT_ORIGIN).encodedAuthority ||
            url.path != "/auth/app/start" || !TOKEN.matches(url.getQueryParameter("ticket").orEmpty())) {
            fail("Google 로그인 주소를 확인하지 못했어요.")
        }
        val pending = JSONObject().put("verifier", verifier).put("state", state).put("createdAt", System.currentTimeMillis())
        synchronized(credentialLock) {
            writeEncrypted(googlePending, pending)
        }
        response
    }

    fun hasMatchingGoogleState(state: String?): Boolean {
        if (state.isNullOrBlank()) return false
        return synchronized(credentialLock) {
            val pending = runCatching { readEncrypted(googlePending) }.getOrNull() ?: return@synchronized false
            val age = System.currentTimeMillis() - pending.optLong("createdAt", -1L)
            age in 0..22 * 60_000L && pending.optString("state") == state
        }
    }

    fun finishGoogleLogin(uri: Uri): JSONObject = result("Auth", "auth.google") {
        val pending = synchronized(credentialLock) {
            readEncrypted(googlePending)
        } ?: throw CloudException("invalid_google_auth", "진행 중인 Google 로그인이 없어요.")
        val age = System.currentTimeMillis() - pending.getLong("createdAt")
        if (age !in 0..22 * 60_000L || uri.getQueryParameters("state").singleOrNull() != pending.getString("state")) {
            throw CloudException("invalid_google_auth", "Google 로그인 요청을 확인하지 못했어요. 앱에서 다시 시작해 주세요.")
        }
        synchronized(credentialLock) { googlePending.delete() }
        when (uri.getQueryParameter("error")) {
            "cancelled" -> throw CloudException("google_cancelled", "Google 로그인을 취소했어요.")
            "google_failed" -> fail("Google 계정을 확인하지 못했어요. 다시 시도해 주세요.")
        }
        val code = uri.getQueryParameters("code").singleOrNull().orEmpty()
        if (!TOKEN.matches(code)) fail("Google 로그인 결과를 확인하지 못했어요.")
        val data = JSONObject().put("code", code).put("verifier", pending.getString("verifier")).put("channel", BuildConfig.FLAVOR)
        val response = request(DEFAULT_ORIGIN, "/api/auth/google/exchange", data)
        val token = response.remove("token") as? String ?: fail("기기 인증 정보를 받지 못했어요.")
        if (!TOKEN.matches(token)) fail("기기 인증 정보를 확인해 주세요.")
        synchronized(credentialLock) {
            if (!response.optBoolean("sameAccount")) {
                state.delete()
                if (credentials.baseFile.exists()) retireLogQueue()
            }
            writeCredentials(Config(DEFAULT_ORIGIN, token, google = true))
        }
        AppLog.updateLevel(context, response.optString("uploadLevel"))
        AppLogUploader.kick(context, reconnect = true)
        adminUnlocked = BuildConfig.IS_ADMIN_APP && response.optString("tier") == "OWNER" && !response.optBoolean("blocked")
        response
    }

    fun perform(action: String, raw: String): JSONObject {
        val (component, event) = when (action) {
            "vision" -> "Vision" to "vision.request"
            "rollback" -> "Sync" to "sync.rollback"
            "dashboard", "users", "ai-config", "logs", "logs/clear", "owner-device" -> "Admin" to "admin.request"
            else -> "Sync" to "sync.request"
        }
        return result(component, event) { performRequest(action, raw) }
    }

    private fun performRequest(action: String, raw: String): JSONObject {
        val data = JSONObject(raw)
        return if (BuildConfig.IS_ADMIN_APP && action == "owner-device") {
            val owner = data.remove("owner") as? String ?: fail("관리자 인증이 필요해요.")
            if (!Regex("[A-Za-z0-9_+=/-]{32,128}").matches(owner)) fail("관리자 인증값을 확인해 주세요.")
            val result = request(DEFAULT_ORIGIN, "/api/admin/owner-device", data, owner)
            val token = result.remove("token") as? String ?: fail("관리자 기기 연결에 실패했어요.")
            if (!TOKEN.matches(token)) fail("기기 인증 정보를 확인해 주세요.")
            synchronized(credentialLock) {
                state.delete()
                if (credentials.baseFile.exists()) retireLogQueue()
                writeCredentials(Config(DEFAULT_ORIGIN, token))
            }
            result
        } else if (BuildConfig.IS_ADMIN_APP && action in setOf("dashboard", "users", "ai-config", "logs", "logs/clear")) {
            val supplied = (data.remove("owner") as? String).orEmpty()
            val owner = if (supplied.isNotEmpty() && Regex("[A-Za-z0-9_+=/-]{32,128}").matches(supplied)) supplied
                else if (supplied.isEmpty() && adminUnlocked) readCredentials()?.takeIf { it.google }?.token
                else null
            if (owner == null) throw CloudException("invalid_admin", "관리자 인증이 필요해요.")
            request(DEFAULT_ORIGIN, "/api/admin/$action", data, owner)
        } else if (action == "public") {
            request(DEFAULT_ORIGIN, "/api/public", JSONObject())
        } else {
            val config = readCredentials() ?: fail("클라우드 계정을 먼저 연결해 주세요.")
            if (config.origin != DEFAULT_ORIGIN) fail("공식 서버 연결을 확인해 주세요.")
            if (action == "apply") {
                if (BuildConfig.IS_ADMIN_APP) fail("관리자 앱은 신청 대신 관리자 계정 즉시 연결을 사용해 주세요.")
                if (!config.google) fail("Google 로그인 후 신청할 수 있어요.")
                data.put("channel", BuildConfig.FLAVOR)
            }
            val path = when (action) {
                "status" -> "/api/status"
                "apply" -> "/api/apply"
                "vision" -> "/api/vision/analyze"
                "pull" -> "/api/sync/pull"
                "push" -> "/api/sync/push"
                "rollback" -> "/api/sync/rollback"
                "revoke-dots" -> "/api/device/revoke-dots"
                "disconnect" -> "/api/device/disconnect"
                else -> fail("지원하지 않는 클라우드 요청이에요.")
            }
            val response = try {
                request(config.origin, path, data, config.token)
            } catch (error: CloudException) {
                if (action != "disconnect" || error.code != "invalid_device") throw error
                JSONObject().put("ok", true)
            }
            if (action == "status") AppLog.updateLevel(context, response.optString("uploadLevel"))
            if (action == "disconnect") synchronized(credentialLock) {
                retireLogQueue()
                credentials.delete()
                state.delete()
                googlePending.delete()
                lockAdmin()
            }
            response
        }
    }

    private fun retireLogQueue() {
        runCatching { AppLog.stopPendingUpload(context) }
            .onFailure { android.util.Log.w("Jokjebi.Logs", "Could not retire local upload queue") }
    }

    fun uploadLogs(): Boolean {
        if (!AppLogStore.hasPending(context)) return false
        val config = readCredentials()?.takeIf { it.google && it.origin == DEFAULT_ORIGIN } ?: return false
        val status = try {
            request(DEFAULT_ORIGIN, "/api/status", JSONObject(), config.token)
        } catch (error: CloudException) {
            if (error.code == "invalid_device") return false
            throw error
        }
        if (status.optBoolean("blocked")) return false
        val uploadLevel = status.optString("uploadLevel")
        AppLog.updateLevel(context, uploadLevel)
        val batch = synchronized(credentialLock) {
            if (readCredentials() != config) return false
            AppLogStore.next(context, AppLog.selectedLevel(uploadLevel)) ?: return false
        }
        val response = try {
            request(config.origin, "/api/logs/ingest", batch.body, config.token)
        } catch (error: CloudException) {
            when (error.code) {
                "blocked", "invalid_device" -> return false
                "invalid_logs", "body_too_large", "invalid_request" -> {
                    android.util.Log.w("Jokjebi.Logs", "Dropped rejected log batch")
                    AppLogStore.acknowledge(context, batch.ids)
                    return AppLogStore.hasPending(context)
                }
                else -> throw error
            }
        }
        AppLog.updateLevel(context, response.optString("uploadLevel"))
        AppLogStore.acknowledge(context, batch.ids)
        return true
    }

    private inline fun result(component: String, event: String, run: () -> JSONObject): JSONObject = try {
        run()
    } catch (error: CloudException) {
        when (error.code) {
            "google_cancelled", "vision_failed" -> Unit
            "invalid_device" -> AppLog.w(context, "Auth", "auth.device", code = error.code)
            else -> AppLog.w(context, component, event, code = error.code)
        }
        JSONObject().put("error", error.code).put("message", error.message)
    } catch (error: IOException) {
        AppLog.e(context, component, event, error, if (error is java.net.SocketTimeoutException) "timeout" else "network")
        JSONObject().put("error", "network").put("message", "클라우드에 연결하지 못했어요. 인터넷 연결을 확인해 주세요.")
    } catch (error: CredentialException) {
        AppLog.e(context, "Auth", "auth.credentials", error)
        JSONObject().put("error", "cloud_error").put("message", "클라우드 인증 정보를 다시 확인해 주세요.")
    } catch (error: Exception) {
        AppLog.e(context, component, event, error)
        JSONObject().put("error", "cloud_error").put("message", "클라우드 요청을 완료하지 못했어요.")
    }

    private fun normalizeOrigin(raw: String): String {
        val url = runCatching { URI(raw.trim()).normalize() }.getOrNull()
        val host = url?.host
        if (url == null || url.scheme?.lowercase(Locale.ROOT) != "https" || host.isNullOrBlank() ||
            url.rawUserInfo != null || url.rawQuery != null || url.rawFragment != null ||
            url.port !in -1..65535 || url.port == 0 || url.path !in listOf("", "/")) {
            fail("서버의 HTTPS 기본 주소를 입력해 주세요.")
        }
        val port = if (url.port == -1 || url.port == 443) "" else ":${url.port}"
        return "https://${host.lowercase(Locale.ROOT)}$port"
    }

    private data class Config(val origin: String, val token: String, val google: Boolean = false)

    private fun readEncrypted(file: AtomicFile): JSONObject? {
        val bytes = try {
            file.readFully()
        } catch (_: FileNotFoundException) {
            return null
        }
        try {
            val cipher = Cipher.getInstance(TRANSFORMATION)
            cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, bytes.copyOfRange(0, IV_BYTES)))
            return JSONObject(cipher.doFinal(bytes, IV_BYTES, bytes.size - IV_BYTES).toString(Charsets.UTF_8))
        } catch (error: Exception) {
            throw CredentialException(error)
        }
    }

    private fun writeEncrypted(file: AtomicFile, json: JSONObject) {
        try {
            val cipher = Cipher.getInstance(TRANSFORMATION)
            cipher.init(Cipher.ENCRYPT_MODE, key())
            check(cipher.iv.size == IV_BYTES)
            write(file, cipher.iv + cipher.doFinal(json.toString().toByteArray(Charsets.UTF_8)))
        } catch (error: Exception) {
            throw CredentialException(error)
        }
    }

    private fun readCredentials(): Config? = synchronized(credentialLock) {
        val json = readEncrypted(credentials) ?: return null
        try {
            Config(normalizeOrigin(json.getString("url")), json.getString("token"), json.optBoolean("google"))
        } catch (error: Exception) {
            throw CredentialException(error)
        }
    }

    private fun writeCredentials(config: Config) {
        writeEncrypted(
            credentials,
            JSONObject().put("url", config.origin).put("token", config.token).put("google", config.google),
        )
    }

    private fun key(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        return store.getKey(KEY_ALIAS, null) as? SecretKey ?: KeyGenerator.getInstance(
            KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore"
        ).apply {
            init(KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build())
        }.generateKey()
    }

    private fun write(file: AtomicFile, bytes: ByteArray) {
        val stream = file.startWrite()
        try {
            stream.write(bytes)
            file.finishWrite(stream)
        } catch (error: Exception) {
            file.failWrite(stream)
            throw error
        }
    }

    private fun request(origin: String, path: String, data: JSONObject, token: String? = null): JSONObject {
        val connection = URI(origin + path).toURL().openConnection() as HttpsURLConnection
        try {
            val bytes = data.toString().toByteArray(Charsets.UTF_8)
            connection.requestMethod = "POST"
            connection.connectTimeout = 12_000
            connection.readTimeout = if (path == "/api/vision/analyze") 95_000 else 20_000
            connection.instanceFollowRedirects = false
            connection.doOutput = true
            connection.setRequestProperty("Content-Type", "application/json; charset=utf-8")
            if (token != null) connection.setRequestProperty("Authorization", "Bearer $token")
            connection.setFixedLengthStreamingMode(bytes.size)
            connection.outputStream.use { it.write(bytes) }
            val status = connection.responseCode
            val output = ByteArrayOutputStream()
            val body = if (status in 200..299) connection.inputStream else connection.errorStream
            body?.use {
                val buffer = ByteArray(8192)
                while (true) {
                    val count = it.read(buffer)
                    if (count == -1) break
                    if (output.size() + count > MAX_RESPONSE_BYTES) fail("클라우드 응답이 너무 커요.")
                    output.write(buffer, 0, count)
                }
            }
            val response = runCatching { JSONObject(output.toString("UTF-8")) }.getOrNull()
            if (status !in 200..299) {
                throw CloudException(response?.optString("error")?.takeIf(String::isNotBlank) ?: "http_$status",
                    response?.optString("message")?.takeIf(String::isNotBlank) ?: "클라우드 서버가 응답하지 않았어요.")
            }
            return response ?: fail("클라우드 서버 응답 형식이 올바르지 않아요.")
        } finally {
            connection.disconnect()
        }
    }

    private class CredentialException(cause: Exception) : Exception(cause)

    private class CloudException(val code: String, message: String) : Exception(message)

    private fun fail(message: String): Nothing = throw CloudException("cloud_error", message)

    private fun base64Url(bytes: ByteArray) = Base64.encodeToString(bytes, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)

    private fun randomToken() = base64Url(ByteArray(32).also { SecureRandom().nextBytes(it) })

    companion object {
        private val credentialLock = Any()
        private const val DEFAULT_ORIGIN = "https://jokjebi-mcp.ehgns630.workers.dev"
        private const val TRANSFORMATION = "AES/GCM/NoPadding"
        private const val KEY_ALIAS = "jokjebi-cloud-sync-v1"
        private const val IV_BYTES = 12
        private const val MAX_RESPONSE_BYTES = 32 * 1024 * 1024
        private val TOKEN = Regex("[A-Za-z0-9_-]{43}")
    }
}
