package es.anselmo.mito

import android.accessibilityservice.AccessibilityService
import android.annotation.SuppressLint
import android.app.Activity
import android.app.KeyguardManager
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import org.json.JSONObject

/**
 * Con la pantalla apagada, una notificación la enciende como una pantalla ambiente (lo que Android llama AOD): negro,
 * poco brillo, la hora, Mito en grande reaccionando y el mensaje (assets/movil/ambient.html). Unos segundos después,
 * si no la ha tocado, se apaga sola (como bloquear con el botón). Tocarla enciende el móvil como siempre (la pantalla
 * de bloqueo, o donde estuviera), sin abrir nada; «Abrir» entra en la notificación (tras desbloquear).
 *
 * No se enciende con el móvil boca abajo o en el bolsillo (el sensor de proximidad), ni con «No molestar» (Notifs ya
 * no deja pasar esas), ni si se ha quitado en la app.
 */
class AmbientActivity : Activity() {
    companion object {
        private const val HOST = "mito.local"
        private const val PAGE = "https://$HOST/movil/ambient.html"
        private const val SHOW_MS = 9_000L
        private var pending: JSONObject? = null
        private var current: AmbientActivity? = null
        /** Desde que se decide encenderla hasta que se cierra (también mientras mira el sensor y arranca). */
        private var busy = false

        fun enabled(c: Context) = Store.flag(c, "ambient", true)

        /**
         * ¿Está puesta (o a punto)? Entonces las notificaciones que lleguen van aquí y no a la isla, aunque la
         * pantalla ya esté encendida: WhatsApp, por ejemplo, publica varias seguidas por cada mensaje.
         */
        fun active() = busy

        /** Una notificación con la pantalla apagada: si no está tapado, se enciende con ella. */
        fun show(c: Context, n: JSONObject) {
            if (!enabled(c)) return
            current?.let {
                it.update(n)
                return
            }
            // Ya se está encendiendo con otra: se queda con la última.
            if (busy) {
                pending = n
                return
            }
            busy = true
            pending = n
            covered(c) { near ->
                if (near) {
                    busy = false
                    pending = null
                    return@covered
                }
                runCatching {
                    c.startActivity(
                        Intent(c, AmbientActivity::class.java)
                            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_ANIMATION or Intent.FLAG_ACTIVITY_EXCLUDE_FROM_RECENTS),
                    )
                }
                // Si Android no la deja abrirse, que las siguientes vuelvan a la isla.
                Handler(Looper.getMainLooper()).postDelayed({
                    if (current == null && busy) {
                        busy = false
                        pending = null
                    }
                }, 3000)
            }
        }

        /** ¿Está tapado (bolsillo, boca abajo)? Una lectura del sensor de proximidad, o «no» si no contesta. */
        private fun covered(c: Context, done: (Boolean) -> Unit) {
            val sm = c.getSystemService(SensorManager::class.java)
            val sensor = sm?.getDefaultSensor(Sensor.TYPE_PROXIMITY) ?: return done(false)
            val main = Handler(Looper.getMainLooper())
            var answered = false
            val listener = object : SensorEventListener {
                override fun onSensorChanged(e: SensorEvent) {
                    if (answered) return
                    answered = true
                    sm.unregisterListener(this)
                    done(e.values[0] < minOf(sensor.maximumRange, 3f))
                }
                override fun onAccuracyChanged(s: Sensor?, a: Int) {}
            }
            sm.registerListener(listener, sensor, SensorManager.SENSOR_DELAY_FASTEST, main)
            main.postDelayed({
                if (answered) return@postDelayed
                answered = true
                sm.unregisterListener(listener)
                done(false)
            }, 400)
        }
    }

    private val main = Handler(Looper.getMainLooper())
    private var web: WebView? = null
    private var data: JSONObject? = null
    private var touched = false
    private val sleep = Runnable { goToSleep() }
    /** Despidiéndose, a punto de apagar la pantalla. */
    private var leaving = false
    private val lockIt = Runnable {
        if (isFinishing) return@Runnable
        // Se apaga la pantalla con esto aún delante (si se cerrara antes, se vería un instante el fondo de la pantalla
        // de bloqueo); al apagarse se cierra sola (onStop). Si no se pudiera apagar, se cierra igual.
        val locked = IslandService.instance?.performGlobalAction(AccessibilityService.GLOBAL_ACTION_LOCK_SCREEN) == true
        if (!locked) finish() else main.postDelayed({ if (!isFinishing) finish() }, 1500)
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        current = this
        busy = true
        data = pending
        pending = null
        // La isla se aparta mientras tanto, para que no salgan Mito y la notificación dos veces.
        IslandService.instance?.ambient(true)
        setShowWhenLocked(true)
        setTurnScreenOn(true)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        window.decorView.setBackgroundColor(Color.BLACK)
        // Poco brillo, como una pantalla ambiente.
        window.attributes = window.attributes.apply {
            screenBrightness = 0.12f
            layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
        }
        window.insetsController?.let {
            it.hide(WindowInsets.Type.systemBars())
            it.systemBarsBehavior = WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        }

        val w = WebView(this)
        w.setBackgroundColor(Color.BLACK)
        w.isVerticalScrollBarEnabled = false
        w.overScrollMode = WebView.OVER_SCROLL_NEVER
        with(w.settings) {
            javaScriptEnabled = true
            allowFileAccess = false
            textZoom = 100
            useWideViewPort = true
            loadWithOverviewMode = false
        }
        w.addJavascriptInterface(Bridge(), "MitoAmbient")
        w.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
                val u = request.url
                if (u.host != HOST) return null
                val path = u.path?.trimStart('/') ?: ""
                if (!(path.startsWith("ui/") || path.startsWith("movil/")) || path.contains("..")) return null
                return runCatching { WebResourceResponse(Files.mime(path), "utf-8", assets.open(path)) }.getOrNull()
            }

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = request.url.host != HOST
        }
        setContentView(w)
        web = w
        // Con la pantalla apagada, la isla para los temporizadores de JS de la app (son de todo el proceso): esta
        // pantalla se enciende sola y los necesita (el reloj, las palabras del bocadillo).
        w.resumeTimers()
        w.loadUrl(PAGE)
        main.postDelayed(sleep, SHOW_MS)
    }

    /** Otra notificación mientras está encendida: la enseña y vuelve a contar. */
    fun update(n: JSONObject) {
        // La misma otra vez (las apps a veces la vuelven a publicar igual): ni la cuenta de nuevo ni alarga el rato.
        val same = data?.let { d -> listOf("key", "title", "text").all { d.optString(it) == n.optString(it) } } == true
        data = n
        // Llega otra mientras se despedía: no se apaga.
        val back = leaving
        if (back) {
            leaving = false
            main.removeCallbacks(lockIt)
        }
        if (same && !back) return
        web?.evaluateJavascript("window.__ambient && window.__ambient(${JSONObject.quote(n.toString())})", null)
        main.removeCallbacks(sleep)
        if (!touched) main.postDelayed(sleep, SHOW_MS)
    }

    /** Se acabó el rato sin tocarla: la página se despide y se vuelve a apagar la pantalla. */
    private fun goToSleep() {
        leaving = true
        web?.evaluateJavascript("window.__ambientBye && window.__ambientBye()", null)
        main.postDelayed(lockIt, 750)
    }

    /** Encender el móvil, sin más: se quita esto y queda la pantalla de bloqueo (o lo que hubiera), con su brillo. */
    private fun turnOn() {
        touched = true
        main.removeCallbacks(sleep)
        main.removeCallbacks(lockIt)
        finish()
        @Suppress("DEPRECATION")
        overridePendingTransition(0, android.R.anim.fade_out)
    }

    /** Abrirla: primero desbloquear (si hace falta), luego lo mismo que tocarla en la barra. */
    private fun openIt() {
        touched = true
        main.removeCallbacks(sleep)
        main.removeCallbacks(lockIt)
        val key = data?.optString("key") ?: return finish()
        val km = getSystemService(KeyguardManager::class.java)
        val go = {
            MediaListener.notification("open", key)
            finish()
        }
        if (!km.isKeyguardLocked) return go()
        km.requestDismissKeyguard(this, object : KeyguardManager.KeyguardDismissCallback() {
            override fun onDismissSucceeded() = go()
            override fun onDismissCancelled() = finish()
            override fun onDismissError() = finish()
        })
    }

    override fun onStop() {
        super.onStop()
        // Ha pulsado el botón o se ha ido a otra cosa: fuera. Desde ya: Android puede tardar en destruirla, y mientras
        // tanto las notificaciones que llegaban iban a una pantalla que ya no se ve (y se perdían).
        release()
        if (!isFinishing) finish()
    }

    private fun release() {
        if (current !== this) return
        current = null
        busy = false
        IslandService.instance?.ambient(false)
    }

    override fun onDestroy() {
        main.removeCallbacks(sleep)
        main.removeCallbacks(lockIt)
        release()
        web?.destroy()
        web = null
        super.onDestroy()
    }

    inner class Bridge {
        @JavascriptInterface fun data(): String = data?.toString() ?: "null"

        @JavascriptInterface fun open() {
            main.post { openIt() }
        }

        @JavascriptInterface fun turnOn() {
            main.post { this@AmbientActivity.turnOn() }
        }

        /** La ha tocado sin abrirla: deja de contar para apagarse (la pantalla sigue con su tiempo normal). */
        @JavascriptInterface fun touched() {
            main.post {
                touched = true
                main.removeCallbacks(sleep)
                main.postDelayed(sleep, SHOW_MS)
            }
        }
    }
}
