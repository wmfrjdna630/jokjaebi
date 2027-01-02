package com.jokjebi.calendarbudget

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.NotificationManager
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ClipDescription
import android.content.ClipboardManager
import android.os.PersistableBundle
import android.content.ComponentName
import android.content.Intent
import android.content.SharedPreferences
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Insets
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.MediaStore
import android.provider.Settings
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.WindowInsets
import android.webkit.ConsoleMessage
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.Toast
import android.window.OnBackInvokedDispatcher
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.io.OutputStream
import java.time.LocalDate
import java.time.ZoneId
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicReference

private const val SAVE_FILE = 1
private const val OPEN_BACKUP = 2
private const val PICK_IMPORT_IMAGES = 3
private const val REQ_POST_NOTIFICATIONS = 101
private const val ASSET_ORIGIN = "https://appassets.androidplatform.net"
private const val ASSET_PREFIX = "$ASSET_ORIGIN/assets/"
private const val APP_URL = "${ASSET_PREFIX}index.html"

class MainActivity : Activity() {
    private class BatchImage(val id: Int, val uri: Uri, var thumbnail: String = "")

    private val store by lazy { LedgerStore(File(filesDir, "ledger.json")) }
    private val exportFile by lazy { File(cacheDir, "ledger-export") }
    private val io = Executors.newSingleThreadExecutor()
    private val batchIo = Executors.newSingleThreadExecutor()
    private val batchPreviewIo = Executors.newSingleThreadExecutor()
    private val cloudIo = Executors.newSingleThreadExecutor()
    private val cloud by lazy { CloudSync(applicationContext) }
    private val gemini by lazy { GeminiScreenshotImport(applicationContext, cloud) }
    private lateinit var webView: WebView
    private var exporting = false
    private var awaitingDestination = false
    private var exportEvent = "backup.export"
    private var webReady = false
    private var webViewDisposed = false
    private val pendingGoogleCallback = AtomicReference<Uri?>()
    private var pendingDetectedId: String? = null
    private var pendingQuickAdd = false
    private var batchImages = emptyList<BatchImage>()
    private var nextBatchImageId = 0
    private var batchImageRevision = 0
    private var batchShareRevision = 0
    private var batchAnalysisRunning = false
    private var batchPickerRevision: Int? = null
    private var pendingBatchImageEvent: Pair<Boolean, String>? = null
    private val detectionListener = SharedPreferences.OnSharedPreferenceChangeListener { _, key ->
        if (key == DetectedEntryStore.ENTRIES_KEY) refreshAutoDetect(includeSettings = false)
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        AppLog.restoreLevel(applicationContext)
        AlarmScheduler.ensureChannel(this)
        AppLog.flow(this, AppLog.Level.DEBUG, "App", "app.start")
        pendingDetectedId = savedInstanceState?.getString(EXTRA_DETECTED_ENTRY_ID)
        pendingQuickAdd = savedInstanceState?.getBoolean("pendingQuickAdd") == true
        readDetectedIntent(intent)
        readWidgetQuickAdd(intent)
        if (savedInstanceState == null) {
            readBatchShare(intent)
        } else {
            val restoredImages = savedInstanceState.getStringArrayList("batchImages").orEmpty()
                .map(Uri::parse)
                .filter { uri ->
                    uri.scheme == "content" && runCatching {
                        contentResolver.openAssetFileDescriptor(uri, "r")?.use { true } ?: false
                    }.getOrDefault(false)
                }
            if (restoredImages.isNotEmpty()) updateBatchImages(restoredImages, shared = true)
        }
        if (savedInstanceState?.getBoolean("batchPickerOpen") == true) batchPickerRevision = batchImageRevision
        awaitingDestination = savedInstanceState?.getBoolean("awaitingDestination") == true
        if (savedInstanceState?.getBoolean("exportIsExcel") == true) exportEvent = "backup.excel"
        exporting = awaitingDestination
        if (!exporting) exportFile.delete()

        @Suppress("DEPRECATION")
        if (Build.VERSION.SDK_INT < 35) window.setDecorFitsSystemWindows(false)

        if (BuildConfig.IS_ADMIN_APP) window.addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE)
        val paperColor = Color.rgb(251, 246, 247)
        val frame = FrameLayout(this)
        frame.setBackgroundColor(paperColor)
        frame.setOnApplyWindowInsetsListener { view, insets ->
            val bars = WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout()
            val safe = insets.getInsets(bars)
            val ime = insets.getInsets(WindowInsets.Type.ime())
            view.setPadding(safe.left, safe.top, safe.right, maxOf(safe.bottom, ime.bottom))
            WindowInsets.Builder(insets)
                .setInsets(bars, Insets.NONE)
                .setInsets(WindowInsets.Type.ime(), Insets.NONE)
                .setDisplayCutout(null)
                .build()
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
            webChromeClient = object : WebChromeClient() {
                override fun onConsoleMessage(message: ConsoleMessage): Boolean {
                    val sourceId = message.sourceId().orEmpty()
                    val text = message.message().orEmpty()
                    if (message.messageLevel() == ConsoleMessage.MessageLevel.ERROR &&
                        sourceId.startsWith(ASSET_PREFIX) &&
                        !(webReady && text.startsWith("Uncaught "))
                    ) {
                        val file = sourceId.removePrefix(ASSET_PREFIX)
                        AppLog.web(applicationContext, "web.console", "", "$file:${message.lineNumber()}")
                    }
                    return true
                }
            }
            webViewClient = object : WebViewClient() {
                override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                    AppLog.e(applicationContext, "Web", "web.renderer")
                    webReady = false
                    webViewDisposed = true
                    frame.removeView(view)
                    view.destroy()
                    finish()
                    return true
                }

                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = true

                override fun onPageFinished(view: WebView, url: String) {
                    if (url != APP_URL || view !== webView) return
                    webReady = true
                    deliverGoogleCallback()
                    refreshAutoDetect()
                    deliverDetectedDraft()
                    deliverWidgetQuickAdd()
                    deliverBatchImages()
                }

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
                        val headers = if (mime == "text/html") {
                            mapOf(
                                "Content-Security-Policy" to
                                    "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
                            )
                        } else emptyMap()
                        WebResourceResponse(mime, encoding, 200, "OK", headers, stream)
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
                if (store.exists()) {
                    AlarmScheduler.scheduleNext(applicationContext, store.loadAndMigrateIfNeeded())
                }
            }
            BudgetWidgetUpdater.refreshAll(applicationContext)
        }

        webView.loadUrl(APP_URL)
        readGoogleCallback(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        readGoogleCallback(intent)
        readDetectedIntent(intent)
        deliverDetectedDraft()
        readWidgetQuickAdd(intent)
        deliverWidgetQuickAdd()
        readBatchShare(intent)
    }

    override fun onStart() {
        super.onStart()
        DetectedEntryStore.preferences(this).registerOnSharedPreferenceChangeListener(detectionListener)
    }

    override fun onResume() {
        super.onResume()
        AppLogUploader.kick(applicationContext)
        refreshAutoDetect()
        if (webReady) webView.evaluateJavascript("window.jokjebiCloudResume?.()", null)
    }

    override fun onStop() {
        DetectedEntryStore.preferences(this).unregisterOnSharedPreferenceChangeListener(detectionListener)
        super.onStop()
    }

    private fun readGoogleCallback(intent: Intent) {
        if (intent.action != Intent.ACTION_VIEW) return
        val uri = intent.data ?: return
        if (uri.scheme != "jokjebi-${BuildConfig.FLAVOR}" || uri.encodedAuthority != "auth" ||
            !uri.path.isNullOrEmpty() || uri.fragment != null) return
        intent.data = null
        if (!cloud.hasMatchingGoogleState(uri.getQueryParameter("state"))) return
        pendingGoogleCallback.set(uri)
        deliverGoogleCallback()
    }

    private fun deliverGoogleCallback() {
        if (webReady && pendingGoogleCallback.get() != null) {
            webView.evaluateJavascript("window.jokjebiGoogleReady?.()", null)
        }
    }

    private fun readDetectedIntent(intent: Intent) {
        if (intent.action != ACTION_OPEN_DETECTED_ENTRY) return
        // The launcher Activity is exported. Use the inbox's copy of the draft.
        val id = intent.getStringExtra(EXTRA_DETECTED_ENTRY_ID) ?: return
        intent.removeExtra(EXTRA_DETECTED_ENTRY_ID)
        if (id.length == 36) pendingDetectedId = id
    }

    private fun deliverDetectedDraft() {
        if (!webReady) return
        val id = pendingDetectedId ?: return
        pendingDetectedId = null
        val entry = DetectedEntryStore.pending(this).find { it.id == id }
        if (entry == null) {
            message("대기함에서 이 알림을 찾지 못했어요.")
            return
        }
        DetectedEntryNotifications.cancel(this, id)
        val argument = JSONObject.quote(entry.toJson().toString())
        webView.evaluateJavascript("window.jokjebiOpenEntryDraft?.($argument)", null)
    }

    private fun readWidgetQuickAdd(intent: Intent) {
        if (intent.action != ACTION_WIDGET_QUICK_ADD) return
        intent.action = Intent.ACTION_MAIN
        if (!BuildConfig.IS_ADMIN_APP) pendingQuickAdd = true
    }

    private fun deliverWidgetQuickAdd() {
        if (!webReady || !pendingQuickAdd) return
        pendingQuickAdd = false
        webView.evaluateJavascript("window.jokjebiOpenQuickAdd?.()", null)
    }

    private fun refreshAutoDetect(includeSettings: Boolean = true) {
        if (webReady) webView.evaluateJavascript("window.jokjebiRefreshAutoDetect?.($includeSettings)", null)
    }

    private fun readBatchShare(intent: Intent) {
        if (intent.action != Intent.ACTION_SEND && intent.action != Intent.ACTION_SEND_MULTIPLE) return
        if (intent.type?.startsWith("image/") != true) return
        if (batchAnalysisRunning) {
            message("사진 인식이 끝난 뒤 다시 공유해 주세요.")
            return
        }
        val images = runCatching { imageUris(intent) }.getOrDefault(emptyList())
        updateBatchImages(images, shared = true)
    }

    @Suppress("DEPRECATION") // Uri type is checked before reading and the decoder validates image contents.
    private fun imageUris(intent: Intent): List<Uri> = (when {
        intent.clipData != null -> intent.clipData!!.let { clip ->
            (0 until clip.itemCount).asSequence().map { clip.getItemAt(it).uri ?: Uri.EMPTY }
        }
        intent.action == Intent.ACTION_SEND -> sequenceOf(intent.getParcelableExtra<Uri>(Intent.EXTRA_STREAM) ?: Uri.EMPTY)
        intent.action == Intent.ACTION_SEND_MULTIPLE -> intent.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM)
            .orEmpty().asSequence()
        else -> sequenceOf(intent.data ?: Uri.EMPTY)
    }).distinct().take(MAX_IMPORT_IMAGES + 1).toList()

    private fun updateBatchImages(images: List<Uri>, shared: Boolean) {
        val existing = if (shared) emptyList() else batchImages
        if (images.isEmpty() || images.any { it.scheme != "content" }) {
            setBatchImages(existing, shared, "선택한 사진을 열 수 없어요. 다시 선택해 주세요.")
            return
        }
        val existingUris = existing.map { it.uri }.toSet()
        val additions = images.filterNot { it in existingUris }
        val remaining = MAX_IMPORT_IMAGES - existing.size
        val error = if (additions.size > remaining) "사진은 최대 ${MAX_IMPORT_IMAGES}장까지 추가할 수 있어요." else ""
        setBatchImages(existing + additions.take(remaining).map { BatchImage(++nextBatchImageId, it) }, shared, error)
    }

    private fun setBatchImages(images: List<BatchImage>, shared: Boolean = false, error: String = "") {
        val added = images.filterNot { it in batchImages }
        batchImages = images
        batchImageRevision++
        if (shared) batchShareRevision = batchImageRevision
        pendingBatchImageEvent = (shared || !webReady) to error
        deliverBatchImages()
        added.forEach { image ->
            batchPreviewIo.execute {
                val thumbnail = runCatching { gemini.imagePreview(image.uri, maxEdge = 200, quality = 72) }.getOrDefault("")
                runOnUiThread {
                    if (image !in batchImages) return@runOnUiThread
                    image.thumbnail = thumbnail
                    if (webReady && thumbnail.isNotEmpty()) {
                        webView.evaluateJavascript("window.jokjebiOnBatchThumbnail?.(${image.id}, ${JSONObject.quote(thumbnail)})", null)
                    }
                }
            }
        }
    }

    private fun deliverBatchImages() {
        if (!webReady) return
        val (shared, error) = pendingBatchImageEvent ?: return
        pendingBatchImageEvent = null
        val images = JSONArray().apply {
            batchImages.forEach { put(JSONObject().put("id", it.id).put("thumbnail", it.thumbnail)) }
        }
        webView.evaluateJavascript(
            "window.jokjebiOnBatchImages?.($images, $batchImageRevision, $shared, ${JSONObject.quote(error)})", null,
        )
    }

    private fun openBatchImagePicker() {
        if (batchPickerRevision != null || batchAnalysisRunning) return
        if (Build.VERSION.SDK_INT >= 33) {
            val photoPicker = Intent(MediaStore.ACTION_PICK_IMAGES).setType("image/*")
                .putExtra(MediaStore.EXTRA_PICK_IMAGES_MAX, MAX_IMPORT_IMAGES)
            if (pick(photoPicker, PICK_IMPORT_IMAGES, showFailure = false)) {
                batchPickerRevision = batchImageRevision
                return
            }
        }
        val documentPicker = Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
            .setType("image/*").putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
        if (pick(documentPicker, PICK_IMPORT_IMAGES)) batchPickerRevision = batchImageRevision
    }

    private fun loadBatchImagePreview(id: Int) {
        val image = batchImages.find { it.id == id } ?: return
        batchPreviewIo.execute {
            val preview = runCatching { gemini.imagePreview(image.uri, maxEdge = 1200, quality = 85) }.getOrDefault("")
            runOnUiThread {
                if (webReady && image in batchImages) {
                    webView.evaluateJavascript("window.jokjebiOnBatchImagePreview?.($id, ${JSONObject.quote(preview)})", null)
                }
            }
        }
    }

    private fun analyzeBatchImages(id: Int, revision: Int, prompt: String, schema: String) {
        if (batchAnalysisRunning || revision != batchImageRevision) {
            deliverBatchAnalysis(id, "", "선택한 사진을 확인한 뒤 다시 시도해 주세요.")
            return
        }
        val selected = batchImages.map { it.uri }
        batchAnalysisRunning = true
        batchIo.execute {
            val result = runCatching { gemini.analyze(selected, prompt, schema) }
            runOnUiThread {
                batchAnalysisRunning = false
                val failure = result.exceptionOrNull()
                val message = if (failure == null) "" else (failure as? ScreenshotImportException)?.message
                    ?: "Gemini 인식 결과를 읽지 못했어요."
                deliverBatchAnalysis(id, result.getOrDefault(""), message)
            }
        }
    }

    private fun deliverBatchAnalysis(id: Int, raw: String, error: String) {
        if (!webReady) return
        webView.evaluateJavascript("window.jokjebiOnBatchAnalysis?.($id, ${JSONObject.quote(raw)}, ${JSONObject.quote(error)})", null)
    }

    private fun openDetectionSettings(intent: Intent) {
        runOnUiThread {
            try {
                startActivity(intent)
            } catch (_: ActivityNotFoundException) {
                message("이 기기에서 해당 설정 화면을 열지 못했어요.")
            } catch (_: SecurityException) {
                message("이 기기에서 해당 설정 화면을 열지 못했어요.")
            }
        }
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
        fun isAdminBuild(): Boolean = BuildConfig.IS_ADMIN_APP

        @JavascriptInterface
        fun versionCode(): Int = BuildConfig.VERSION_CODE

        @JavascriptInterface
        fun pickBatchImages() = runOnUiThread { openBatchImagePicker() }

        @JavascriptInterface
        fun removeBatchImage(id: Int) = runOnUiThread {
            if (!batchAnalysisRunning && batchImages.any { it.id == id }) setBatchImages(batchImages.filterNot { it.id == id })
        }

        @JavascriptInterface
        fun clearBatchImages(revision: Int) = runOnUiThread {
            // Preserve images while analysis is active or if a newer share arrived after close.
            if (!batchAnalysisRunning && revision >= batchShareRevision) setBatchImages(emptyList())
        }

        @JavascriptInterface
        fun getBatchImagePreview(id: Int) = runOnUiThread { loadBatchImagePreview(id) }

        @JavascriptInterface
        fun analyzeBatchImages(id: Int, revision: Int, prompt: String, schema: String) = runOnUiThread {
            this@MainActivity.analyzeBatchImages(id, revision, prompt, schema)
        }

        @JavascriptInterface
        fun copyBatchPrompt(prompt: String) = runOnUiThread {
            getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("사진 등록 프롬프트", prompt))
            if (Build.VERSION.SDK_INT < 33) message("AI 프롬프트를 복사했어요.")
        }

        @JavascriptInterface
        fun copyText(label: String, text: String) = runOnUiThread {
            val clip = ClipData.newPlainText(label, text)
            if (Build.VERSION.SDK_INT >= 33) {
                clip.description.extras = PersistableBundle().apply {
                    putBoolean(ClipDescription.EXTRA_IS_SENSITIVE, true)
                }
            }
            getSystemService(ClipboardManager::class.java).setPrimaryClip(clip)
            if (Build.VERSION.SDK_INT < 33) message("클립보드에 복사했어요.")
        }

        @JavascriptInterface
        fun cloudSettings(): String = cloud.settings()

        @JavascriptInterface
        fun cloudLoadState(): String = runCatching(cloud::loadState).getOrElse { "__LOAD_ERROR__" }

        @JavascriptInterface
        fun cloudSaveState(value: String): Boolean = cloud.saveState(value)

        @JavascriptInterface
        fun cloudLockAdmin() = cloud.lockAdmin()

        @JavascriptInterface
        fun logEvent(event: String, type: String, callsite: String) {
            if (event.length <= 64 && type.length <= 64 && callsite.length <= 80) {
                AppLog.web(applicationContext, event, type, callsite)
            }
        }

        @JavascriptInterface
        fun getLocalLogs(): String? = if (BuildConfig.IS_ADMIN_APP) {
            runCatching { AppLogStore.local(applicationContext) }.getOrNull()
        } else "[]"

        @JavascriptInterface
        fun isDebugBuild(): Boolean = BuildConfig.DEBUG

        @JavascriptInterface
        fun appVersionCode(): Int = BuildConfig.VERSION_CODE

        @JavascriptInterface
        fun appVersionName(): String = BuildConfig.VERSION_NAME.substringBefore('-')

        @JavascriptInterface
        fun cloudRequest(id: Int, action: String, body: String) {
            cloudIo.execute {
                val result = runCatching {
                    when (action) {
                        "google-start" -> cloud.beginGoogleLogin()
                        "google-exchange" -> pendingGoogleCallback.getAndSet(null)?.let(cloud::finishGoogleLogin)
                            ?: JSONObject().put("error", "google_cancelled").put("message", "진행 중인 Google 로그인이 없어요.")
                        else -> cloud.perform(action, body)
                    }
                }.getOrElse { error ->
                    AppLog.e(applicationContext, "Sync", "sync.request", error)
                    JSONObject().put("error", "cloud_error").put("message", "클라우드 요청을 처리하지 못했어요.")
                }
                runOnUiThread {
                    if (isDestroyed) return@runOnUiThread
                    if (action == "google-start" && !result.has("error")) {
                        val url = result.remove("url") as String
                        try {
                            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
                        } catch (error: ActivityNotFoundException) {
                            AppLog.w(applicationContext, "Auth", "auth.browser", error)
                            result.put("error", "browser_missing").put("message", "Google 로그인에 사용할 브라우저가 필요해요.")
                        }
                    }
                    if (webReady) webView.evaluateJavascript("window.jokjebiCloudResponse?.($id, ${JSONObject.quote(result.toString())})", null)
                }
            }
        }

        @JavascriptInterface
        fun loadLedger(): String = synchronized(LedgerStore.lock) {
            if (!store.exists()) return ""
            return try {
                encodeBackup(store.load())
            } catch (error: Exception) {
                AppLog.e(applicationContext, "Ledger", "ledger.load", error)
                "__LOAD_ERROR__"
            }
        }

        @JavascriptInterface
        fun saveLedger(json: String): Boolean = synchronized(LedgerStore.lock) {
            val decoded = try {
                decodeBackup(JSONObject(json))
            } catch (error: Exception) {
                AppLog.w(applicationContext, "Ledger", "ledger.validation", error)
                return@synchronized false
            }
            try {
                store.save(decoded)
            } catch (error: Exception) {
                AppLog.e(applicationContext, "Ledger", "ledger.save", error)
                return@synchronized false
            }
            try {
                AlarmScheduler.scheduleNext(applicationContext, decoded)
            } catch (error: RuntimeException) {
                AppLog.e(applicationContext, "Alarm", "alarm.schedule", error)
            }
            BudgetWidgetUpdater.refreshAll(applicationContext)
            if (decoded.reminder.enabled && decoded.rules.any { it.kind == Kind.EXPENSE && it.notify }) {
                runOnUiThread { ensureNotificationPermission() }
            }
            true
        }

        @JavascriptInterface
        fun requestNotificationPermission() {
            runOnUiThread { ensureNotificationPermission() }
        }

        @JavascriptInterface
        fun isNotificationListenerEnabled(): Boolean =
            getSystemService(NotificationManager::class.java).isNotificationListenerAccessGranted(
                ComponentName(this@MainActivity, BankNotificationListenerService::class.java)
            )

        @JavascriptInterface
        fun openNotificationListenerSettings() = openDetectionSettings(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))

        @JavascriptInterface
        fun canDrawOverlays(): Boolean = Settings.canDrawOverlays(this@MainActivity)

        @JavascriptInterface
        fun openOverlaySettings() = openDetectionSettings(
            Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.fromParts("package", packageName, null))
        )

        @JavascriptInterface
        fun openBatteryOptimizationSettings() = openDetectionSettings(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))

        @JavascriptInterface
        fun canShowDetectedNotifications(): Boolean = DetectedEntryNotifications.isAllowed(this@MainActivity)

        @JavascriptInterface
        fun openDetectedNotificationSettings() = openDetectionSettings(DetectedEntryNotifications.settingsIntent(this@MainActivity))

        @JavascriptInterface
        fun getAutoDetectConfig(): String = DetectedEntryStore.config(this@MainActivity).toJson().toString()

        @JavascriptInterface
        fun saveAutoDetectConfig(json: String): Boolean {
            val config = runCatching { AutoDetectConfig.fromJson(JSONObject(json)) }.getOrNull() ?: return false
            if (!DetectedEntryStore.saveConfig(this@MainActivity, config)) return false
            runOnUiThread { DetectedEntryPrompts.get(this@MainActivity).configChanged(config) }
            return true
        }

        @JavascriptInterface
        fun getPendingDetectedEntries(): String =
            JSONArray(DetectedEntryStore.pending(this@MainActivity).asReversed().map(DetectedEntry::toJson)).toString()

        @JavascriptInterface
        fun dismissDetectedEntry(id: String): Boolean = DetectedEntryStore.dismiss(this@MainActivity, id)

        @JavascriptInterface
        fun clearPendingDetectedEntries(): Boolean = DetectedEntryStore.clear(this@MainActivity)

        @JavascriptInterface
        fun showTestDetectedPopup() {
            runOnUiThread {
                DetectedEntryPrompts.get(this@MainActivity).test(DetectedEntryStore.config(this@MainActivity))
            }
        }

        @JavascriptInterface
        fun getWidgetConfig(): String = WidgetConfigStore.load(this@MainActivity).toJson().toString()

        @JavascriptInterface
        fun saveWidgetConfig(json: String): Boolean {
            val config = runCatching { WidgetConfig.fromJson(JSONObject(json)) }.getOrNull() ?: return false
            if (!WidgetConfigStore.save(this@MainActivity, config)) return false
            BudgetWidgetUpdater.refreshAll(applicationContext)
            return true
        }

        @JavascriptInterface
        fun canPinWidget(): Boolean = BudgetWidgetUpdater.canRequestPin(this@MainActivity)

        @JavascriptInterface
        fun requestPinWidget(): Boolean = BudgetWidgetUpdater.requestPin(this@MainActivity)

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

    private fun pick(intent: Intent, code: Int, showFailure: Boolean = true): Boolean = try {
        @Suppress("DEPRECATION")
        startActivityForResult(intent, code)
        true
    } catch (error: ActivityNotFoundException) {
        if (code != PICK_IMPORT_IMAGES) AppLog.w(applicationContext, "Backup", "backup.picker", error)
        if (showFailure) message("파일 선택 화면을 열지 못했어요.")
        false
    }

    private fun stageExport(filename: String, mime: String, write: (OutputStream) -> Unit) {
        if (exporting) return
        exporting = true
        exportEvent = if (mime == XLSX_MIME) "backup.excel" else "backup.export"
        io.execute {
            val success = runCatching { exportFile.outputStream().use(write) }
                .onFailure { AppLog.e(applicationContext, "Backup", exportEvent, it) }.isSuccess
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
            PICK_IMPORT_IMAGES -> {
                val revision = batchPickerRevision
                batchPickerRevision = null
                if (revision == batchImageRevision && resultCode == RESULT_OK && data != null) {
                    val images = runCatching { imageUris(data) }.getOrDefault(emptyList())
                    updateBatchImages(images, shared = false)
                }
            }
        }
    }

    private fun saveExport(uri: Uri) {
        io.execute {
            val success = runCatching {
                val output = contentResolver.openOutputStream(uri, "wt") ?: throw IOException()
                output.use { out -> exportFile.inputStream().use { it.copyTo(out) } }
            }.onFailure { AppLog.e(applicationContext, "Backup", exportEvent, it) }.isSuccess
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
                        if (bytes.size() + count > limit) throw BackupFormatException("size")
                        bytes.write(buffer, 0, count)
                    }
                    val text = bytes.toString(Charsets.UTF_8.name()).removePrefix("\uFEFF")
                    decodeBackup(JSONObject(text))
                    text
                }
            }.onFailure {
                AppLog.w(applicationContext, "Backup", "backup.restore", it, (it as? BackupFormatException)?.code.orEmpty())
            }.getOrNull()
            runOnUiThread {
                if (isDestroyed || webViewDisposed) return@runOnUiThread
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
        outState.putBoolean("exportIsExcel", exportEvent == "backup.excel")
        outState.putString(EXTRA_DETECTED_ENTRY_ID, pendingDetectedId)
        outState.putBoolean("pendingQuickAdd", pendingQuickAdd)
        outState.putStringArrayList("batchImages", ArrayList(batchImages.map { it.uri.toString() }))
        outState.putBoolean("batchPickerOpen", batchPickerRevision == batchImageRevision)
        super.onSaveInstanceState(outState)
    }

    override fun onDestroy() {
        webReady = false
        if (!webViewDisposed) {
            webView.removeJavascriptInterface("JokjebiAndroid")
            webView.destroy()
        }
        batchIo.shutdownNow()
        batchPreviewIo.shutdownNow()
        cloudIo.shutdownNow()
        io.shutdown()
        super.onDestroy()
    }
}
