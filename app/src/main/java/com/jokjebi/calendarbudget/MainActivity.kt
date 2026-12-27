package com.jokjebi.calendarbudget

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Insets
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.WindowInsets
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.Toast
import android.window.OnBackInvokedDispatcher
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.io.OutputStream
import java.time.LocalDate
import java.time.ZoneId
import java.util.concurrent.Executors

private const val SAVE_FILE = 1
private const val OPEN_BACKUP = 2
private const val REQ_POST_NOTIFICATIONS = 101
private const val ASSET_ORIGIN = "https://appassets.androidplatform.net"
private const val ASSET_PREFIX = "$ASSET_ORIGIN/assets/"
private const val APP_URL = "${ASSET_PREFIX}index.html"

class MainActivity : Activity() {
    private val store by lazy { LedgerStore(File(filesDir, "ledger.json")) }
    private val exportFile by lazy { File(cacheDir, "ledger-export") }
    private val io = Executors.newSingleThreadExecutor()
    private lateinit var webView: WebView
    private var exporting = false
    private var awaitingDestination = false

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        AlarmScheduler.ensureChannel(this)
        awaitingDestination = savedInstanceState?.getBoolean("awaitingDestination") == true
        exporting = awaitingDestination
        if (!exporting) exportFile.delete()

        @Suppress("DEPRECATION")
        if (Build.VERSION.SDK_INT < 35) window.setDecorFitsSystemWindows(false)

        val paperColor = Color.rgb(251, 246, 247)
        val frame = FrameLayout(this)
        frame.setBackgroundColor(paperColor)
        frame.setOnApplyWindowInsetsListener { view, insets ->
            val bars = WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout()
            val safe = insets.getInsets(bars)
            view.setPadding(safe.left, safe.top, safe.right, safe.bottom)
            WindowInsets.Builder(insets).setInsets(bars, Insets.NONE).setDisplayCutout(null).build()
        }

        webView = WebView(this).apply {
            setBackgroundColor(paperColor)
            overScrollMode = View.OVER_SCROLL_NEVER
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            settings.setSupportZoom(false)
            settings.builtInZoomControls = false
            addJavascriptInterface(Bridge(), "JokjebiAndroid")
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = true

                override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse {
                    val url = request.url.toString()
                    if (!url.startsWith(ASSET_PREFIX)) {
                        return WebResourceResponse("text/plain", "UTF-8", 404, "Not Found", emptyMap(), ByteArrayInputStream(ByteArray(0)))
                    }
                    val path = url.removePrefix(ASSET_PREFIX).substringBefore('?').substringBefore('#')
                    if (path.isEmpty() || path.contains("..") || path.startsWith('/')) {
                        return WebResourceResponse("text/plain", "UTF-8", 404, "Not Found", emptyMap(), ByteArrayInputStream(ByteArray(0)))
                    }
                    return try {
                        val stream = assets.open(path)
                        val (mime, encoding) = mimeFor(path)
                        WebResourceResponse(mime, encoding, stream)
                    } catch (_: IOException) {
                        WebResourceResponse("text/plain", "UTF-8", 404, "Not Found", emptyMap(), ByteArrayInputStream(ByteArray(0)))
                    }
                }
            }
        }

        frame.addView(webView, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        setContentView(frame)

        if (Build.VERSION.SDK_INT >= 33) {
            onBackInvokedDispatcher.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, ::goBack)
        }

        // Sync alarm schedule on startup for existing data (including 09:00 migration)
        io.execute {
            runCatching {
                synchronized(store) {
                    if (store.exists()) {
                        AlarmScheduler.scheduleNext(applicationContext, store.loadAndMigrateIfNeeded())
                    }
                }
            }
        }

        webView.loadUrl(APP_URL)
    }

    private fun mimeFor(path: String): Pair<String, String?> = when {
        path.endsWith(".html") -> "text/html" to "UTF-8"
        path.endsWith(".css") -> "text/css" to "UTF-8"
        path.endsWith(".js") -> "application/javascript" to "UTF-8"
        path.endsWith(".json") -> "application/json" to "UTF-8"
        path.endsWith(".svg") -> "image/svg+xml" to "UTF-8"
        path.endsWith(".png") -> "image/png" to null
        else -> "application/octet-stream" to null
    }

    private fun ensureNotificationPermission() {
        if (Build.VERSION.SDK_INT >= 33 &&
            checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), REQ_POST_NOTIFICATIONS)
        }
    }

    private inner class Bridge {
        @JavascriptInterface
        fun loadLedger(): String = synchronized(store) {
            if (!store.exists()) return ""
            return try {
                encodeBackup(store.load())
            } catch (_: Exception) {
                "__LOAD_ERROR__"
            }
        }

        @JavascriptInterface
        fun saveLedger(json: String): Boolean = synchronized(store) {
            try {
                val decoded = decodeBackup(JSONObject(json))
                store.save(decoded)
                AlarmScheduler.scheduleNext(applicationContext, decoded)
                if (decoded.reminder.enabled && decoded.rules.any { it.kind == Kind.EXPENSE && it.notify }) {
                    runOnUiThread { ensureNotificationPermission() }
                }
                true
            } catch (_: Exception) {
                false
            }
        }

        @JavascriptInterface
        fun requestNotificationPermission() {
            runOnUiThread { ensureNotificationPermission() }
        }

        @JavascriptInterface
        fun exportJson(filename: String, json: String) {
            runOnUiThread {
                stageExport(filename, "application/json") {
                    it.write(json.toByteArray(Charsets.UTF_8))
                }
            }
        }

        @JavascriptInterface
        fun exportExcel(filename: String, periodId: String, includeFuture: Boolean, todayIso: String) {
            val refToday = runCatching { LocalDate.parse(todayIso) }
                .getOrElse { LocalDate.now(ZoneId.of("Asia/Seoul")) }
            runOnUiThread {
                stageExport(filename, XLSX_MIME) { output ->
                    val ledger = synchronized(store) { store.load() }
                    val period = ledger.periods.first { it.id == periodId }
                    exportExcel(period, output, includeFuture, refToday)
                }
            }
        }

        @JavascriptInterface
        fun openBackup() {
            runOnUiThread {
                pick(Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"), OPEN_BACKUP)
            }
        }

        @JavascriptInterface
        fun isTestBuild(): Boolean = BuildConfig.IS_TEST_ENV

        @JavascriptInterface
        fun toast(value: String) {
            runOnUiThread { message(value) }
        }
    }

    private fun pick(intent: Intent, code: Int): Boolean = try {
        @Suppress("DEPRECATION")
        startActivityForResult(intent, code)
        true
    } catch (_: ActivityNotFoundException) {
        message("파일 선택 화면을 열지 못했어요.")
        false
    }

    private fun stageExport(filename: String, mime: String, write: (OutputStream) -> Unit) {
        if (exporting) return
        exporting = true
        io.execute {
            val success = runCatching { exportFile.outputStream().use(write) }.isSuccess
            runOnUiThread {
                if (isDestroyed) return@runOnUiThread
                if (!success) {
                    finishExport("파일을 만들지 못했어요.")
                } else {
                    awaitingDestination = true
                    val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                        .setType(mime).putExtra(Intent.EXTRA_TITLE, filename)
                    if (!pick(intent, SAVE_FILE)) finishExport()
                }
            }
        }
    }

    @Deprecated("Uses platform document-picker result callbacks.")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        val uri = data?.data?.takeIf { resultCode == RESULT_OK && it.scheme == "content" }
        when (requestCode) {
            SAVE_FILE -> {
                awaitingDestination = false
                if (uri == null) finishExport() else saveExport(uri)
            }
            OPEN_BACKUP -> if (uri != null) readBackup(uri)
        }
    }

    private fun saveExport(uri: Uri) {
        io.execute {
            val success = runCatching {
                val output = contentResolver.openOutputStream(uri, "wt") ?: throw IOException()
                output.use { out -> exportFile.inputStream().use { it.copyTo(out) } }
            }.isSuccess
            runOnUiThread { finishExport(if (success) "파일을 저장했어요." else "파일을 저장하지 못했어요.") }
        }
    }

    private fun finishExport(result: String? = null) {
        exportFile.delete()
        awaitingDestination = false
        exporting = false
        result?.let(::message)
    }

    private fun readBackup(uri: Uri) {
        io.execute {
            val rawText = runCatching {
                val input = contentResolver.openInputStream(uri) ?: throw IOException()
                input.buffered().use {
                    val limit = 32 * 1024 * 1024
                    val bytes = ByteArrayOutputStream()
                    val buffer = ByteArray(8192)
                    while (true) {
                        val count = it.read(buffer)
                        if (count == -1) break
                        require(bytes.size() + count <= limit)
                        bytes.write(buffer, 0, count)
                    }
                    val text = bytes.toString(Charsets.UTF_8.name()).removePrefix("\uFEFF")
                    decodeBackup(JSONObject(text))
                    text
                }
            }.getOrNull()
            runOnUiThread {
                if (isDestroyed) return@runOnUiThread
                if (rawText == null) {
                    webView.evaluateJavascript(
                        "window.jokjebiOnBackupError && window.jokjebiOnBackupError(${JSONObject.quote("가계부 JSON 백업을 읽지 못했어요.")})",
                        null,
                    )
                } else {
                    webView.evaluateJavascript(
                        "window.jokjebiOnBackupLoaded && window.jokjebiOnBackupLoaded(${JSONObject.quote(rawText)})",
                        null,
                    )
                }
            }
        }
    }

    private fun message(value: String) = Toast.makeText(this, value, Toast.LENGTH_SHORT).show()

    private fun goBack() {
        webView.evaluateJavascript("window.jokjebiHandleBack ? window.jokjebiHandleBack() : false") { result ->
            if (result != "true") finish()
        }
    }

    @SuppressLint("GestureBackNavigation") // Android 13+ uses the platform dispatcher registered in onCreate.
    @Deprecated("Back callback for Android 11 and 12.")
    override fun onBackPressed() = goBack()

    override fun onSaveInstanceState(outState: Bundle) {
        outState.putBoolean("awaitingDestination", awaitingDestination)
        super.onSaveInstanceState(outState)
    }

    override fun onDestroy() {
        webView.removeJavascriptInterface("JokjebiAndroid")
        webView.destroy()
        io.shutdown()
        super.onDestroy()
    }
}
