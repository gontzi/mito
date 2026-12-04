package es.anselmo.mito

import android.Manifest
import android.accessibilityservice.AccessibilityService
import android.annotation.SuppressLint
import android.app.KeyguardManager
import android.content.ActivityNotFoundException
import android.content.BroadcastReceiver
import android.content.Context
import android.content.IntentFilter
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.media.AudioManager
import android.os.BatteryManager
import android.provider.MediaStore
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.RectF
import android.hardware.display.DisplayManager
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.Settings
import android.util.Base64
import android.util.DisplayMetrics
import android.util.Log
import android.view.Display
import android.view.Gravity
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.WindowInsets
import android.view.WindowManager
import android.view.accessibility.AccessibilityEvent
import android.webkit.ConsoleMessage
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.concurrent.Executors
import kotlin.math.ceil
import kotlin.math.roundToInt

/**
 * La isla: una ventana encima de todo, alrededor de la cámara, con la misma página que en el escritorio
 * (assets/ui, copiada de escritorio/ui al compilar) y el puente MitoNative (assets/movil/bridge.js hace con él
 * window.anselmo).
 *
 * Es un servicio de accesibilidad porque solo esas ventanas (TYPE_ACCESSIBILITY_OVERLAY) van por encima de la barra
 * de estado, que es donde está la cámara: una ventana flotante normal quedaría debajo y la barra se quedaría los
 * toques. No lee la pantalla (canRetrieveWindowContent="false").
 *
 * La ventana mide lo que la isla (compacta o estirada): lo de alrededor sigue siendo de las apps de debajo. Abierta,
 * ocupa la pantalla entera (para escribir con el teclado y que un toque fuera la cierre).
 */
class IslandService : AccessibilityService() {
    companion object {
        private const val HOST = "mito.local"
        private const val PAGE = "https://$HOST/ui/island.html"
        /** La ventana de la isla sin abrir: ni toques ni teclado. */
        private const val UNTOUCHED = WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE
        /** Inicio, Recientes, el asistente, bloquear: se va de lo que tenía delante. */
        private val LEAVE_REASONS = setOf("homekey", "recentapps", "assist", "voiceinteraction", "lock", "dream")
        var instance: IslandService? = null
            private set
    }

    private lateinit var wm: WindowManager
    private var root: FrameLayout? = null
    private var web: WebView? = null
    /**
     * Dos ventanas. La de la isla (lo que se ve) ocupa siempre la pantalla entera y no cambia nunca de tamaño: si
     * cambiara, Android la enseña vacía unos fotogramas hasta que la página se vuelve a pintar, y la isla parpadea o
     * se salta la animación. Sin abrir, no coge los toques (pasan a la app de debajo); los coge una segunda ventana,
     * invisible y del tamaño de la isla (esa sí cambia de tamaño, pero no pinta nada), que se los pasa a la página.
     * Abierta, la de la isla coge los toques y el teclado.
     */
    private lateinit var lp: WindowManager.LayoutParams
    private var pad: FrameLayout? = null
    private lateinit var padLp: WindowManager.LayoutParams
    private val main = Handler(Looper.getMainLooper())
    private val pool = Executors.newCachedThreadPool()
    private var keyboardPx = 0
    private var hidden = false
    private var opened = false
    /** Justo después de llamarla con el botón de encendido: lo que hace Android al volver de la pantalla del asistente
     *  (la app de antes otra vez delante, «cerrar diálogos» por el asistente) no la recoge. */
    private var wokenUntil = 0L
    private var appsCache: JSONArray? = null
    private var appsAt = 0L

    // ── Lo que hace en el móvil, para que Mito reaccione: la app de delante (solo su categoría: juego, vídeo,
    // chat…), la batería y si está en una llamada. Se queda en el móvil: a la página solo le llega la categoría. ──
    private var fg: String? = null
    private val categories = HashMap<String, String?>()
    private var batteryLevel = -1
    private var charging = false
    private var inCall = false
    private val power = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            val scale = intent.getIntExtra(BatteryManager.EXTRA_SCALE, 100).coerceAtLeast(1)
            val level = intent.getIntExtra(BatteryManager.EXTRA_LEVEL, -1) * 100 / scale
            val plugged = intent.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) != 0
            if (level == batteryLevel && plugged == charging) return
            // Al enchufarlo, unos segundos con la carga en la isla (Live); al desenchufarlo, se quita.
            if (plugged != charging && batteryLevel >= 0) Live.power(context, level, plugged)
            batteryLevel = level
            charging = plugged
            pushActivity()
        }
    }
    private val modes = AudioManager.OnModeChangedListener { mode -> callMode(mode) }

    /**
     * La isla abierta se recoge al apagar la pantalla (con el móvil bloqueado nunca se queda abierta) y al pulsar
     * Inicio o Recientes, con botones o con gestos: el botón de Inicio no llega a las apps, pero Android avisa de que
     * cierra los diálogos del sistema, con la razón.
     */
    private val leave = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            if (intent.action == Intent.ACTION_SCREEN_ON) return Link.nudge()
            if (intent.action == Intent.ACTION_SCREEN_OFF) close()
            else if (intent.getStringExtra("reason") in LEAVE_REASONS && SystemClock.uptimeMillis() > wokenUntil) close()
        }
    }

    override fun onServiceConnected() {
        instance = this
        wm = getSystemService(WINDOW_SERVICE) as WindowManager
        @Suppress("DEPRECATION")
        val leaving = IntentFilter(Intent.ACTION_SCREEN_OFF).apply {
            addAction(Intent.ACTION_CLOSE_SYSTEM_DIALOGS)
            addAction(Intent.ACTION_SCREEN_ON)
        }
        registerReceiver(leave, leaving, RECEIVER_EXPORTED)
        registerReceiver(power, IntentFilter(Intent.ACTION_BATTERY_CHANGED), RECEIVER_NOT_EXPORTED)
        getSystemService(AudioManager::class.java).let {
            it.addOnModeChangedListener(mainExecutor, modes)
            callMode(it.mode)
        }
        createWindow()
        Link.start(this)
        // Tras actualizar la app, Android a veces no vuelve a conectar el que mira lo que suena: se le pide.
        val listener = android.content.ComponentName(this, MediaListener::class.java)
        val allowed = Settings.Secure.getString(contentResolver, "enabled_notification_listeners")?.contains(listener.flattenToString()) == true
        if (allowed) runCatching { android.service.notification.NotificationListenerService.requestRebind(listener) }
    }

    private fun callMode(mode: Int) {
        val now = mode == AudioManager.MODE_IN_CALL || mode == AudioManager.MODE_IN_COMMUNICATION
        if (now == inCall) return
        inCall = now
        pushActivity()
    }

    private fun activity(): JSONObject = JSONObject()
        .put("fg", fg ?: JSONObject.NULL)
        .put("call", inCall)
        .put("battery", if (batteryLevel < 0) JSONObject.NULL else JSONObject().put("level", batteryLevel).put("charging", charging))

    private fun pushActivity() = event("activity", activity())

    /** La app de delante → «game», «video», «chat», «maps», «photo», «code», «work» o null. */
    private fun category(pkg: String): String? {
        if (categories.containsKey(pkg)) return categories[pkg]
        val c = Activities.byPackage(pkg) ?: run {
            if (pkg in cameras()) return@run "photo"
            val info = try {
                packageManager.getApplicationInfo(pkg, 0)
            } catch (_: PackageManager.NameNotFoundException) {
                null
            }
            when (info?.category) {
                ApplicationInfo.CATEGORY_GAME -> "game"
                ApplicationInfo.CATEGORY_VIDEO -> "video"
                ApplicationInfo.CATEGORY_SOCIAL -> "chat"
                ApplicationInfo.CATEGORY_MAPS -> "maps"
                ApplicationInfo.CATEGORY_PRODUCTIVITY -> "work"
                else -> null
            }
        }
        categories[pkg] = c
        return c
    }

    /** Las apps de cámara del móvil (las que abren la cámara de fotos). */
    private fun cameras(): Set<String> = packageManager
        .queryIntentActivities(Intent(MediaStore.INTENT_ACTION_STILL_IMAGE_CAMERA), 0)
        .map { it.activityInfo.packageName }.toSet()

    /** Si cambia la app de delante (Inicio, otra app), Mito reacciona a ella y la isla abierta o estirada se recoge. */
    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (event?.eventType != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) return
        val pkg = event.packageName?.toString() ?: return
        val ime = Settings.Secure.getString(contentResolver, Settings.Secure.DEFAULT_INPUT_METHOD)?.substringBefore('/')
        if (pkg == packageName || pkg == ime || pkg == "com.android.systemui" || pkg == "android") return
        val c = category(pkg)
        if (c != fg) {
            fg = c
            pushActivity()
        }
        if (!opened || SystemClock.uptimeMillis() < wokenUntil) return
        close()
    }

    /** El botón de encendido (Mito de asistente): abrirse y escuchar, como «Hey Mito» en el PC. */
    fun wake() {
        main.post {
            showIsland()
            wokenUntil = SystemClock.uptimeMillis() + 2500
            event("wake", null)
        }
    }

    /**
     * Mientras está la pantalla ambiente (AmbientActivity), la isla se recoge y se aparta: si no, saldrían Mito y la
     * notificación dos veces. Al quitarse vuelve como estaba (si no la habían escondido).
     */
    fun ambient(on: Boolean) {
        main.post {
            val r = root ?: return@post
            if (hidden) return@post
            if (on) {
                close()
                r.visibility = android.view.View.INVISIBLE
                islandFlags(UNTOUCHED)
                padShape(false)
            } else {
                r.visibility = android.view.View.VISIBLE
                // La isla vuelve a mandar su forma (y con ella, dónde se la puede tocar).
                event("device", device())
            }
        }
    }

    private fun locked() = getSystemService(KeyguardManager::class.java).isKeyguardLocked

    /** Recoger la isla, pase lo que pase en la página (y la ventana, aunque la página no conteste). */
    fun close() {
        event("close", null)
        if (opened) applyShape(1.0, 1.0, false, 0.0, 0.0)
    }
    override fun onInterrupt() {}

    override fun onDestroy() {
        instance = null
        runCatching { unregisterReceiver(leave) }
        runCatching { unregisterReceiver(power) }
        runCatching { getSystemService(AudioManager::class.java).removeOnModeChangedListener(modes) }
        root?.let { runCatching { wm.removeView(it) } }
        pad?.let { runCatching { wm.removeView(it) } }
        web?.destroy()
        pool.shutdownNow()
        super.onDestroy()
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        // Ha girado la pantalla: otra vez las medidas de la cámara.
        main.postDelayed({ event("device", device()) }, 200)
    }

    // ── La ventana ──────────────────────────────────────────────────────────

    @SuppressLint("SetJavaScriptEnabled", "ClickableViewAccessibility")
    private fun createWindow() {
        val frame = object : FrameLayout(this) {
            override fun dispatchKeyEvent(e: KeyEvent): Boolean {
                if (e.keyCode == KeyEvent.KEYCODE_BACK) {
                    if (e.action == KeyEvent.ACTION_UP) event("back", null)
                    return true
                }
                return super.dispatchKeyEvent(e)
            }

            // Con el foco (la isla abierta y tocada), Android deja leer el portapapeles: si hay algo nuevo, al PC.
            override fun onWindowFocusChanged(hasWindowFocus: Boolean) {
                super.onWindowFocusChanged(hasWindowFocus)
                if (hasWindowFocus) main.postDelayed({ Link.clipFromPhone(this@IslandService) }, 150)
            }
        }
        frame.setOnApplyWindowInsetsListener { _, insets ->
            val ime = if (insets.isVisible(WindowInsets.Type.ime())) insets.getInsets(WindowInsets.Type.ime()).bottom else 0
            if (ime != keyboardPx) {
                keyboardPx = ime
                event("device", device())
            }
            insets
        }

        if (applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0) WebView.setWebContentsDebuggingEnabled(true)
        val w = WebView(this)
        w.setBackgroundColor(Color.TRANSPARENT)
        w.isVerticalScrollBarEnabled = false
        w.isHorizontalScrollBarEnabled = false
        w.overScrollMode = WebView.OVER_SCROLL_NEVER
        with(w.settings) {
            javaScriptEnabled = true
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = false
            allowFileAccess = false
            allowContentAccess = true
            textZoom = 100
            setSupportZoom(false)
            // La página dice su ancho (viewport, que pone build.gradle.kts): 1 px de CSS es 1 dp.
            useWideViewPort = true
            loadWithOverviewMode = false
        }
        w.addJavascriptInterface(Bridge(), "MitoNative")
        w.webViewClient = Client()
        w.webChromeClient = Chrome()
        frame.addView(w, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))

        // La isla: la pantalla entera, siempre; sin abrir, los toques la atraviesan.
        lp = overlay(WindowManager.LayoutParams.MATCH_PARENT, WindowManager.LayoutParams.MATCH_PARENT, UNTOUCHED, "Mito")
        wm.addView(frame, lp)
        root = frame
        web = w

        // Los toques de la isla compacta o estirada: invisible, del tamaño de la isla; se los pasa a la página en
        // coordenadas de la pantalla (la página ocupa la pantalla entera).
        val touches = object : FrameLayout(this) {
            override fun dispatchTouchEvent(e: MotionEvent): Boolean {
                // Un toque fuera de la isla: que se recoja.
                if (e.actionMasked == MotionEvent.ACTION_OUTSIDE) {
                    event("outside", null)
                    return false
                }
                val page = web ?: return false
                val moved = MotionEvent.obtain(e)
                moved.offsetLocation(e.rawX - e.x, e.rawY - e.y)
                page.dispatchTouchEvent(moved)
                moved.recycle()
                return true
            }
        }
        padLp = overlay(1, 1, WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_WATCH_OUTSIDE_TOUCH, "Mito: toques")
        wm.addView(touches, padLp)
        pad = touches
        w.loadUrl(PAGE)
    }

    private fun overlay(width: Int, height: Int, flags: Int, name: String) = WindowManager.LayoutParams(
        width,
        height,
        WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
        flags or
            WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or
            WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or
            WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS or
            WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED,
        PixelFormat.TRANSLUCENT,
    ).apply {
        gravity = Gravity.TOP or Gravity.START
        layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
        fitInsetsTypes = 0
        softInputMode = WindowManager.LayoutParams.SOFT_INPUT_ADJUST_NOTHING
        title = name
    }

    /** Pone las banderas de la ventana de la isla, solo si cambian (sin cambiar su tamaño). */
    private fun islandFlags(flags: Int) {
        val r = root ?: return
        val next = (lp.flags and UNTOUCHED.inv()) or flags
        if (next == lp.flags) return
        lp.flags = next
        runCatching { wm.updateViewLayout(r, lp) }
    }

    private fun padShape(on: Boolean, x: Int = 0, width: Int = 1, height: Int = 1) {
        val p = pad ?: return
        padLp.x = x
        padLp.y = 0
        padLp.width = width
        padLp.height = height
        padLp.flags = if (on) padLp.flags and WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE.inv() else padLp.flags or WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE
        runCatching { wm.updateViewLayout(p, padLp) }
    }

    /** La isla dice cuánto mide (px de CSS) y dónde: los toques van ahí; abierta, a toda la pantalla y al teclado. */
    private fun applyShape(w: Double, h: Double, open: Boolean, top: Double, x: Double) {
        if (root == null || hidden) return
        val d = resources.displayMetrics.density
        // Con el móvil bloqueado, nunca a pantalla completa ni con el teclado: se recoge.
        if (open && locked()) {
            event("close", null)
            return applyShape(w, h, false, 0.0, x)
        }
        opened = open
        if (open) {
            islandFlags(0)
            padShape(false)
        } else {
            islandFlags(UNTOUCHED)
            padShape(true, (x * d).roundToInt(), maxOf(1, ceil(w * d).toInt() + 1), maxOf(1, ceil((h + top) * d).toInt() + 1))
        }
    }

    /** «Esconder»: se quita hasta que la vuelva a enseñar desde la app. */
    fun hideIsland() {
        hidden = true
        opened = false
        root?.visibility = android.view.View.GONE
        islandFlags(UNTOUCHED)
        padShape(false)
    }

    fun showIsland() {
        if (!hidden) return
        hidden = false
        root?.visibility = android.view.View.VISIBLE
        // La isla vuelve a mandar su forma al recolocarse.
        event("device", device())
    }

    /** Mientras elige un fichero, la isla abierta (que ocupa toda la pantalla) no tapa el selector. */
    private fun stepAside(aside: Boolean) {
        val r = root ?: return
        r.visibility = if (aside) android.view.View.INVISIBLE else android.view.View.VISIBLE
        islandFlags(if (aside || !opened) UNTOUCHED else 0)
    }

    // ── El móvil: pantalla y cámara en px de CSS (dp) ──────────────────────

    @Suppress("DEPRECATION")
    private fun device(): JSONObject {
        val display = getSystemService(DisplayManager::class.java).getDisplay(Display.DEFAULT_DISPLAY)
        val dm = DisplayMetrics()
        display.getRealMetrics(dm)
        val d = dm.density
        val out = JSONObject()
            .put("width", dm.widthPixels / d)
            .put("height", dm.heightPixels / d)
            .put("keyboard", keyboardPx / d)
            .put("density", d)
        // El agujero de la cámara: el de arriba (con la pantalla girada no hay, y la isla va al centro).
        val cut = display.cutout
        var cam: RectF? = null
        cut?.cutoutPath?.let { path ->
            val b = RectF()
            path.computeBounds(b, true)
            if (!b.isEmpty && b.top < dm.heightPixels / 8f && b.width() < dm.widthPixels / 2f) cam = b
        }
        if (cam == null) {
            cut?.boundingRects
                ?.filter { it.top < dm.heightPixels / 8 && it.width() < dm.widthPixels / 2 && !it.isEmpty }
                ?.minByOrNull { it.top }
                ?.let { cam = RectF(it) }
        }
        cam?.let { c ->
            out.put("cam", JSONObject().put("x", c.left / d).put("y", c.top / d).put("w", c.width() / d).put("h", c.height() / d))
        }
        return out
    }

    // ── Hablar con la página ───────────────────────────────────────────────

    private fun js(code: String) = main.post { web?.evaluateJavascript(code, null) }

    private fun reply(id: Int, r: JSONObject) = js("window.__mitoReply && window.__mitoReply($id, ${JSONObject.quote(r.toString())})")

    /** Cuenta algo a la página: device, outside, back, media, media-art. */
    fun event(name: String, data: Any?) {
        val payload = when (data) {
            null -> "null"
            else -> JSONObject.quote(if (data is String) JSONObject.quote(data) else data.toString())
        }
        js("window.__mitoEvent && window.__mitoEvent(${JSONObject.quote(name)}, $payload)")
    }

    private fun open(intent: Intent): Boolean = try {
        startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        true
    } catch (_: ActivityNotFoundException) {
        false
    } catch (e: SecurityException) {
        Log.w("Mito", "no puedo abrir: ${e.message}")
        false
    }

    private fun installedApps(): JSONArray {
        appsCache?.let { if (System.currentTimeMillis() - appsAt < 10 * 60_000) return it }
        val pm = packageManager
        val list = JSONArray()
        val seen = HashSet<String>()
        for (ri in pm.queryIntentActivities(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER), 0)) {
            val pkg = ri.activityInfo.packageName
            if (pkg == packageName || !seen.add(pkg)) continue
            list.put(JSONObject().put("name", ri.loadLabel(pm).toString()).put("id", pkg))
        }
        appsCache = list
        appsAt = System.currentTimeMillis()
        return list
    }

    /** Lo baja a la caché y lo abre con la app que toque (por content://, Files). */
    private fun openFile(message: Int, index: Int, name: String): JSONObject {
        if (message <= 0 || index !in 0..9) return JSONObject().put("error", "Eso no vale.")
        // Con Claude, lo guardado está en este móvil; con Anselmo, se le pide al Worker.
        val bytes: ByteArray
        var type = ""
        if (Store.connector(this) == "claude") {
            bytes = Claude.readBytes(this, "files/$message-$index") ?: return JSONObject().put("error", "Ya no lo tengo.")
        } else {
            val r = Worker.request(this, "GET", "/escritorio/archivo?m=$message&i=$index", "application/json", null, true, 90_000)
            if (r.has("error")) return JSONObject().put("error", r.getString("error"))
            if (r.getInt("status") !in 200..299) return JSONObject().put("error", "Anselmo contesta ${r.getInt("status")}")
            bytes = Base64.decode(r.getString("b64"), Base64.NO_WRAP)
            type = r.optString("type")
        }
        val safe = name.replace(Regex("[\\\\/:*?\"<>|\\r\\n]"), "_").take(120).ifBlank { "fichero" }
        val dir = File(cacheDir, "abrir/$message-$index").apply { mkdirs() }
        val file = File(dir, safe)
        file.writeBytes(bytes)
        val uri = Uri.parse("content://${Files.AUTHORITY}/$message-$index/${Uri.encode(safe)}")
        type = type.substringBefore(';').ifBlank { Files.mime(safe) }
        val ok = open(Intent(Intent.ACTION_VIEW).setDataAndType(uri, type).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))
        return if (ok) JSONObject().put("ok", true) else JSONObject().put("error", "No hay ninguna app para abrir «$safe».")
    }

    /** Lo que suena ha cambiado (MediaListener). */
    fun media(now: JSONObject?) = event("media", now)
    fun mediaArt(b64: String?) = event("media-art", b64)

    /** Una notificación para la isla (MediaListener y Notifs), o que ya no está. */
    fun notification(n: JSONObject) = event("notification", n)
    fun notificationGone(key: String) = event("notification-gone", key)

    // ── El puente: lo que la página puede pedir (en el hilo del puente; lo de la ventana, al principal) ──

    inner class Bridge {
        @JavascriptInterface fun device(): String = this@IslandService.device().toString()

        @JavascriptInterface fun activity(): String = this@IslandService.activity().toString()

        @JavascriptInterface fun hasConfig(): Boolean = Store.hasConfig(this@IslandService)

        /** Con quién habla: «anselmo» o «claude». */
        @JavascriptInterface fun connector(): String = Store.connector(this@IslandService)

        // ── El conector de Claude (escritorio/lib/claude.js en la página; aquí la clave, lo guardado y la voz) ──

        @JavascriptInterface fun claude(id: Int, url: String, method: String, headers: String, body: String, timeout: Int) {
            pool.execute { reply(id, Claude.request(this@IslandService, url, method, headers, body, timeout)) }
        }

        @JavascriptInterface fun storeRead(name: String): String? = Claude.read(this@IslandService, name)

        @JavascriptInterface fun storeWrite(name: String, text: String) = Claude.write(this@IslandService, name, text.toByteArray(Charsets.UTF_8))

        @JavascriptInterface fun storeReadB64(name: String): String? = Claude.readB64(this@IslandService, name)

        @JavascriptInterface fun storeWriteB64(name: String, b64: String) {
            runCatching { Base64.decode(b64, Base64.NO_WRAP) }.getOrNull()?.let { Claude.write(this@IslandService, name, it) }
        }

        @JavascriptInterface fun storeRemove(name: String) {
            Claude.remove(this@IslandService, name)
        }

        @JavascriptInterface fun canListen(): Boolean = Claude.canListen(this@IslandService)

        @JavascriptInterface fun listen(id: Int, wavB64: String) {
            val wav = runCatching { Base64.decode(wavB64, Base64.NO_WRAP) }.getOrNull()
            if (wav == null) {
                reply(id, JSONObject().put("error", "Audio roto"))
                return
            }
            Claude.listen(this@IslandService, wav) { text -> reply(id, if (text != null) JSONObject().put("text", text) else JSONObject().put("error", "No le he entendido")) }
        }

        @JavascriptInterface fun speak(id: Int, text: String) {
            Claude.speak(this@IslandService, text) { b64 -> reply(id, if (b64 != null) JSONObject().put("b64", b64) else JSONObject().put("error", "Sin voz")) }
        }

        @JavascriptInterface fun configUrl(): String = Store.url(this@IslandService)

        @JavascriptInterface fun prefs(): String =
            JSONObject()
                .put("sound", Store.flag(this@IslandService, "sound", true))
                .put("voice", Store.flag(this@IslandService, "voice", false))
                .put("notifs", Notifs.enabled(this@IslandService))
                .toString()

        @JavascriptInterface fun setPref(name: String, value: Boolean) {
            if (name == "sound" || name == "voice") Store.setFlag(this@IslandService, name, value)
        }

        @JavascriptInterface fun request(id: Int, method: String, path: String, contentType: String, body: String, binary: Boolean, raw: Boolean, timeout: Int) {
            pool.execute {
                val bytes = when {
                    method == "GET" -> null
                    binary -> runCatching { Base64.decode(body, Base64.DEFAULT) }.getOrNull()
                    else -> body.toByteArray(Charsets.UTF_8)
                }
                reply(id, Worker.request(this@IslandService, method, path, contentType, bytes, raw, timeout))
            }
        }

        @JavascriptInterface fun setup(id: Int, url: String, token: String) {
            pool.execute { reply(id, Worker.setup(this@IslandService, url, token)) }
        }

        @JavascriptInterface fun shape(w: Double, h: Double, open: Boolean, top: Double, x: Double) {
            main.post { applyShape(w, h, open, top, x) }
        }

        @JavascriptInterface fun setOpen(open: Boolean) {}

        @JavascriptInterface fun openLink(url: String) {
            if (!Regex("^https?://", RegexOption.IGNORE_CASE).containsMatchIn(url)) return
            main.post { open(Intent(Intent.ACTION_VIEW, Uri.parse(url))) }
        }

        @JavascriptInterface fun copy(text: String) {
            main.post { getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("Mito", text.take(20_000))) }
        }

        @JavascriptInterface fun apps(): String = installedApps().toString()

        @JavascriptInterface fun launch(pkg: String): Boolean {
            val intent = packageManager.getLaunchIntentForPackage(pkg) ?: return false
            return open(intent)
        }

        @JavascriptInterface fun media(id: Int, cmd: String) {
            reply(id, MediaListener.command(cmd))
        }

        /** Abrir («open») o quitar («dismiss») la notificación que enseña. */
        @JavascriptInterface fun notification(id: Int, action: String, key: String) {
            main.post { reply(id, MediaListener.notification(action, key)) }
        }

        /** Abrir una actividad en directo (la ruta, el pedido…), como tocar su notificación. */
        @JavascriptInterface fun live(id: Int, action: String, key: String) {
            main.post { reply(id, MediaListener.live(action, key)) }
        }

        @JavascriptInterface fun openFile(id: Int, message: Int, index: Int, name: String) {
            pool.execute { reply(id, runCatching { openFile(message, index, name) }.getOrElse { JSONObject().put("error", it.message ?: "No he podido abrirlo.") }) }
        }

        @JavascriptInterface fun hide() {
            main.post { hideIsland() }
        }

        /** La página ya escucha: lo que suena, si sonaba algo. */
        @JavascriptInterface fun ready() {
            main.post {
                MediaListener.current?.let { media(it) }
                MediaListener.art?.let { mediaArt(it) }
                Live.resend()
            }
        }
    }

    // ── La página: de assets, con un origen https propio (para que el micrófono funcione) ──

    private inner class Client : WebViewClient() {
        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
            val u = request.url
            if (u.host != HOST) return null
            val path = u.path?.trimStart('/') ?: ""
            if (!(path.startsWith("ui/") || path.startsWith("movil/")) || path.contains("..")) return notFound()
            return try {
                WebResourceResponse(Files.mime(path), "utf-8", assets.open(path))
            } catch (_: Exception) {
                notFound()
            }
        }

        private fun notFound() = WebResourceResponse("text/plain", "utf-8", 404, "No", emptyMap(), "".byteInputStream())

        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            val u = request.url
            if (u.host == HOST) return false
            if (u.scheme == "http" || u.scheme == "https") open(Intent(Intent.ACTION_VIEW, u))
            return true
        }

        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            // Si se cae el motor de la página, se vuelve a montar la ventana entera.
            Log.w("Mito", "la página se ha caído; la vuelvo a cargar")
            root?.let { runCatching { wm.removeView(it) } }
            pad?.let { runCatching { wm.removeView(it) } }
            web?.destroy()
            root = null
            pad = null
            web = null
            main.post { createWindow() }
            return true
        }
    }

    private inner class Chrome : WebChromeClient() {
        override fun onPermissionRequest(request: PermissionRequest) {
            main.post {
                val mic = checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
                if (mic && request.resources.contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE)) request.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE))
                else {
                    request.deny()
                    if (!mic) open(Intent(this@IslandService, MainActivity::class.java).putExtra("mic", true))
                }
            }
        }

        override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
            PickActivity.pending?.onReceiveValue(null)
            PickActivity.pending = ValueCallback { uris ->
                stepAside(false)
                callback.onReceiveValue(uris)
            }
            stepAside(true)
            if (!open(Intent(this@IslandService, PickActivity::class.java).putExtra("multiple", params.mode == FileChooserParams.MODE_OPEN_MULTIPLE))) {
                PickActivity.pending?.onReceiveValue(null)
                PickActivity.pending = null
            }
            return true
        }

        override fun onConsoleMessage(m: ConsoleMessage): Boolean {
            Log.d("Mito", "${m.messageLevel()}: ${m.message()} (${m.sourceId()}:${m.lineNumber()})")
            return true
        }
    }
}
