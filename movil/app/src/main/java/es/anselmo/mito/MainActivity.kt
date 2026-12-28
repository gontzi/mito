package es.anselmo.mito

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.role.RoleManager
import android.content.ComponentName
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.ColorStateList
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.ColorDrawable
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.text.Editable
import android.text.InputType
import android.text.TextUtils
import android.text.TextWatcher
import android.text.method.PasswordTransformationMethod
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.window.OnBackInvokedCallback
import android.window.OnBackInvokedDispatcher
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * Los ajustes de Mito en el móvil, con el aspecto de Nothing: negro (o blanco), grises, el rojo para lo que falta y la
 * tipografía de puntos para títulos y cifras. La portada dice cómo está todo y lleva a cada sección: la isla, las
 * notificaciones, la pantalla ambiente, la voz y el sonido, con quién habla (Anselmo o Claude, con su clave), el
 * enlace con el PC, los permisos, la apariencia y «Acerca de».
 *
 * Todo se guarda en Store con las mismas claves de siempre (la isla las lee). La clave se pone aquí y no en la isla:
 * la isla vive encima de todo (también de la pantalla de bloqueo) y no debe pedir teclado sola.
 */
class MainActivity : Activity() {
    private lateinit var scroll: ScrollView
    private lateinit var list: LinearLayout
    private lateinit var p: Palette
    private lateinit var doto: Typeface
    private var page = HOME
    private var backCallback: Any? = null

    /** Cambiando la dirección o la clave (aunque ya estén puestas). */
    private var editing = false
    private var connecting = false
    private var connectProblem: String? = null
    /** Lo escrito en los campos: la pantalla se repinta entera (al volver de Ajustes, al probar) y no se pierde. */
    private var draftUrl: String? = null
    private var draftToken = ""
    /** Con quién va a hablar: «anselmo» o «claude». */
    private var draftConnector = "anselmo"

    /** Enlazando con el PC: buscándolo, con el código en pantalla, o lo que ha pasado. */
    private var pairing: String? = null
    private var pairCode: String? = null
    private var pairProblem: String? = null
    /** «Olvidar el PC» pide un segundo toque. */
    private var forgetArmed = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        doto = resources.getFont(R.font.doto)
        draftConnector = Store.connector(this)
        // «page»: abrir directamente una sección (p. ej. desde la isla o con adb: am start -e page voz).
        page = savedInstanceState?.getString("page") ?: intent.getStringExtra("page")?.takeIf { it in PAGES } ?: HOME
        window.setDecorFitsSystemWindows(false)
        @Suppress("DEPRECATION")
        run {
            window.statusBarColor = Color.TRANSPARENT
            window.navigationBarColor = Color.TRANSPARENT
        }
        list = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        scroll = ScrollView(this).apply {
            isVerticalScrollBarEnabled = false
            isFillViewport = true
            addView(list)
        }
        scroll.setOnApplyWindowInsetsListener { _, insets ->
            val b = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout() or WindowInsets.Type.ime())
            list.setPadding(dp(18) + b.left, b.top + dp(16), dp(18) + b.right, b.bottom + dp(40))
            insets
        }
        setContentView(scroll)
        if (intent.getBooleanExtra("mic", false)) askMic()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putString("page", page)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        intent.getStringExtra("page")?.takeIf { it in PAGES }?.let { go(it) }
        if (intent.getBooleanExtra("mic", false)) askMic()
    }

    override fun onResume() {
        super.onResume()
        shown = this
        render()
    }

    override fun onPause() {
        super.onPause()
        if (shown === this) shown = null
    }

    // ── Estado del móvil ────────────────────────────────────────────────────

    private fun islandOn(): Boolean {
        val me = ComponentName(this, IslandService::class.java)
        val on = Settings.Secure.getString(contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES) ?: ""
        return on.split(':').any { it.equals(me.flattenToString(), true) || it.equals(me.flattenToShortString(), true) }
    }

    private fun assistantOn() = getSystemService(RoleManager::class.java).isRoleHeld(RoleManager.ROLE_ASSISTANT)

    private fun micOn() = checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED

    private fun mediaOn(): Boolean {
        val on = Settings.Secure.getString(contentResolver, "enabled_notification_listeners") ?: ""
        return on.contains(ComponentName(this, MediaListener::class.java).flattenToString())
    }

    /** Los permisos que hacen falta (el del botón de encendido es aparte: es opcional). */
    /** Sin ahorro de batería para Mito: con él, Android le corta la red con el móvil en reposo y el enlace se cae. */
    private fun batteryFree() = getSystemService(android.os.PowerManager::class.java).isIgnoringBatteryOptimizations(packageName)

    @SuppressLint("BatteryLife")
    private fun askBattery() = runCatching { startActivity(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.fromParts("package", packageName, null))) }
        .getOrElse { openAppInfo() }

    private fun granted() = listOf(islandOn(), mediaOn(), micOn()).count { it }

    private fun connectorName() = if (Store.connector(this) == "claude") "Claude" else "Anselmo"

    private fun version(): String = runCatching { packageManager.getPackageInfo(packageName, 0).versionName }.getOrNull() ?: "?"

    private fun dark() = when (Store.choice(this, "theme", "system")) {
        "dark" -> true
        "light" -> false
        else -> resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES
    }

    // ── Acciones ───────────────────────────────────────────────────────────

    private fun askMic() {
        // Si ya dijo que no dos veces, Android no vuelve a preguntar: a la ficha de la app.
        if (Store.flag(this, "mic_asked", false) && !micOn() && !shouldShowRequestPermissionRationale(Manifest.permission.RECORD_AUDIO)) {
            openAppInfo()
            return
        }
        Store.setFlag(this, "mic_asked", true)
        requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), 1)
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        render()
    }

    private fun openAccessibility() = startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))

    private fun openListener() = runCatching {
        startActivity(
            Intent(Settings.ACTION_NOTIFICATION_LISTENER_DETAIL_SETTINGS)
                .putExtra(Settings.EXTRA_NOTIFICATION_LISTENER_COMPONENT_NAME, ComponentName(this, MediaListener::class.java).flattenToString()),
        )
    }.onFailure { startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)) }

    private fun openAssistant() = runCatching { startActivity(Intent(Settings.ACTION_VOICE_INPUT_SETTINGS)) }
        .onFailure { startActivity(Intent(Settings.ACTION_SETTINGS)) }

    private fun openAppInfo() = startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null)))

    /** Cambia un ajuste que también usa la isla abierta (sonido, voz): se lo cuenta para que no espere a recargarse. */
    private fun setIslandPref(name: String, value: Boolean) {
        Store.setFlag(this, name, value)
        sendIslandPrefs()
    }

    /** Lo que la isla abierta usa de los ajustes (sonido, voz, estilo): se lo cuenta sin esperar a que se recargue. */
    private fun sendIslandPrefs() {
        IslandService.instance?.event(
            "prefs",
            JSONObject()
                .put("sound", Store.flag(this, "sound", true))
                .put("voice", Store.flag(this, "voice", false))
                .put("look", Store.choice(this, "look", "mito")),
        )
    }

    private fun buzz(kind: Int = HapticFeedbackConstants.CLOCK_TICK) {
        if (Store.flag(this, "haptics", true)) list.performHapticFeedback(kind)
    }

    // ── Navegación ─────────────────────────────────────────────────────────

    private fun go(to: String, back: Boolean = false) {
        if (to == page) return
        buzz()
        page = to
        forgetArmed = false
        render()
        scroll.scrollTo(0, 0)
        list.translationX = dp(if (back) -28 else 28).toFloat()
        list.alpha = 0f
        list.animate().translationX(0f).alpha(1f).setDuration(280).setInterpolator(EASE).start()
    }

    private fun syncBack() {
        if (Build.VERSION.SDK_INT < 33) return
        val want = page != HOME
        if (want && backCallback == null) {
            val cb = OnBackInvokedCallback { go(HOME, back = true) }
            onBackInvokedDispatcher.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, cb)
            backCallback = cb
        } else if (!want && backCallback != null) {
            onBackInvokedDispatcher.unregisterOnBackInvokedCallback(backCallback as OnBackInvokedCallback)
            backCallback = null
        }
    }

    @Deprecated("Solo hasta Android 12L; después, syncBack")
    @Suppress("DEPRECATION")
    override fun onBackPressed() {
        if (page != HOME) go(HOME, back = true) else super.onBackPressed()
    }

    private fun render() {
        p = Palette(dark())
        scroll.setBackgroundColor(p.bg)
        window.decorView.setBackgroundColor(p.bg)
        val light = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
        window.insetsController?.setSystemBarsAppearance(if (p.dark) 0 else light, light)
        list.removeAllViews()
        when (page) {
            ISLA -> islaPage()
            NOTIFS -> notifsPage()
            AMBIENTE -> ambientePage()
            VOZ -> vozPage()
            CONEXION -> conexionPage()
            PC -> pcPage()
            PERMISOS -> permisosPage()
            APARIENCIA -> aparienciaPage()
            ACERCA -> acercaPage()
            else -> home()
        }
        syncBack()
    }

    // ── La portada ─────────────────────────────────────────────────────────

    private fun home() {
        val top = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.BOTTOM
            setPadding(dp(4), dp(28), dp(4), dp(18))
        }
        top.addView(dot("MITO", 64f, p.text).apply { layoutParams = LinearLayout.LayoutParams(0, WRAP, 1f) })
        top.addView(mono("v${version()}", p.text2).apply { setPadding(0, 0, 0, dp(14)) })
        list.addView(top)

        // La isla en puntos y cómo está.
        val island = IslandService.instance
        val on = island != null
        val configured = Store.hasConfig(this)
        val (status, sub, target) = when {
            !islandOn() || !on -> Triple("APAGADA", "Active el servicio de la isla para verla alrededor de la cámara.", ISLA)
            !configured -> Triple("SIN CLAVE", "La isla está encendida, pero falta decirle con quién habla.", CONEXION)
            else -> Triple("EN MARCHA", "La isla está conectada con ${connectorName()}. Tóquela para abrirla; manténgala pulsada para estirarla.", null)
        }
        val hero = card().apply { setPadding(dp(20), dp(24), dp(20), dp(22)) }
        val art = Dots(this, Dots.island(on && islandOn(), !on || !configured), 7.5f, p.text).apply {
            layoutParams = LinearLayout.LayoutParams(WRAP, WRAP).apply {
                gravity = Gravity.CENTER_HORIZONTAL
                bottomMargin = dp(22)
            }
        }
        hero.addView(art)
        art.reveal(80)
        hero.addView(label("ESTADO"))
        hero.addView(dot(status, 36f, if (target != null) p.red else p.text).apply { setPadding(0, dp(4), 0, dp(6)) })
        hero.addView(body(sub))
        if (target != null) hero.addView(primary(if (target == ISLA) "Activar la isla" else "Poner la clave") { go(target) }.apply { (layoutParams as LinearLayout.LayoutParams).topMargin = dp(16) })
        list.addView(hero)

        // Dos cifras: los permisos y el PC.
        val tiles = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(MATCH, WRAP).apply { topMargin = dp(10) }
        }
        val pc = Store.link(this)
        tiles.addView(tile("PERMISOS", "${granted()}/3", granted() < 3) { go(PERMISOS) }.apply { (layoutParams as LinearLayout.LayoutParams).marginEnd = dp(10) })
        tiles.addView(tile("PC", if (pc == null) "NO" else if (Link.connected()) "ON" else "OFF", false) { go(PC) })
        list.addView(tiles)

        list.addView(label("AJUSTES").apply { setPadding(dp(6), dp(28), 0, dp(10)) })
        val sections = group()
        val notifs = Notifs.enabled(this)
        nav(sections, "isla", "La isla", if (islandOn()) (if (on) "Encendida" else "Activada, arrancando…") else "Apagada: falta activarla", !islandOn(), ISLA)
        nav(sections, "notificaciones", "Notificaciones", if (!mediaOn()) "Falta el acceso a notificaciones" else if (notifs) "Salen de la isla" else "No salen en la isla", !mediaOn(), NOTIFS)
        nav(sections, "ambiente", "Pantalla ambiente", if (ambientOn()) "Enciende la pantalla con Mito" else "No enciende la pantalla", false, AMBIENTE)
        nav(
            sections, "voz", "Voz y sonido",
            "Sonido ${yes(Store.flag(this, "sound", true))} · respuestas habladas ${yes(Store.flag(this, "voice", false))}",
            !micOn(), VOZ,
        )
        nav(sections, "conexion", "Anselmo y Claude", if (configured) "Habla con ${connectorName()}" else "Falta la clave", !configured, CONEXION)
        nav(sections, "pc", "Enlace con el PC", if (pc == null) "Sin enlazar" else "${pc.second} · ${if (Link.connected()) "conectado" else "sin conexión"}", false, PC)
        list.addView(sections)
        list.addView(space(12))
        val more = group()
        nav(more, "permisos", "Permisos", "${granted()} de 3 concedidos${if (assistantOn()) " · asistente" else ""}", false, PERMISOS)
        nav(more, "apariencia", "Apariencia", "Isla ${if (Store.choice(this, "look", "mito") == "nothing") "Nothing" else "Mito"} · ${themeName()}", false, APARIENCIA)
        nav(more, "acerca", "Acerca de Mito", "Versión ${version()}", false, ACERCA)
        list.addView(more)
    }

    private fun yes(b: Boolean) = if (b) "sí" else "no"

    private fun ambientOn() = mediaOn() && Notifs.enabled(this) && AmbientActivity.enabled(this)

    private fun themeName() = when (Store.choice(this, "theme", "system")) {
        "dark" -> "Oscuro"
        "light" -> "Claro"
        else -> "Como el sistema"
    }

    // ── Las secciones ──────────────────────────────────────────────────────

    private fun islaPage() {
        header("ISLA", "Mito vive en una isla alrededor de la cámara, encima de todas las apps.")
        val on = islandOn()
        val running = IslandService.instance
        list.addView(
            card().apply {
                gravity = Gravity.CENTER_HORIZONTAL
                setPadding(dp(20), dp(26), dp(20), dp(26))
                val art = Dots(this@MainActivity, Dots.island(running != null, !on), 9f, p.text)
                addView(art)
                art.reveal()
            },
        )
        section("SERVICIO")
        val g = group()
        status(
            g, "Servicio de la isla",
            "Android solo deja ponerse encima de la barra de estado a los servicios de accesibilidad. Mito no lee la pantalla.",
            on, "Activar",
        ) { openAccessibility() }
        list.addView(g)
        note("En Accesibilidad → Apps instaladas → Mito, actívelo. Si dice «Ajuste restringido», abra la ficha de Mito, toque ⋮ (arriba a la derecha) → Permitir ajustes restringidos, y vuelva aquí.")
        val g2 = group()
        action(g2, "Ficha de la app", "Para permitir los ajustes restringidos") { openAppInfo() }
        list.addView(g2)

        section("MOSTRAR")
        val g3 = group()
        if (running != null) {
            action(g3, "Enseñar la isla", "Si la escondió desde la propia isla") {
                running.showIsland()
                buzz(HapticFeedbackConstants.CONFIRM)
            }
            action(g3, "Esconder la isla", "Hasta que la vuelva a enseñar desde aquí") {
                running.hideIsland()
                buzz(HapticFeedbackConstants.CONFIRM)
            }
        } else {
            info(g3, "La isla no está en marcha", "Actívela arriba para poder esconderla o enseñarla.")
        }
        list.addView(g3)

        section("LO QUE ENSEÑA")
        val g4 = group()
        nav(g4, "notificaciones", "Notificaciones", if (Notifs.enabled(this) && mediaOn()) "Salen de la isla" else "No salen en la isla", false, NOTIFS)
        nav(g4, "voz", "Voz y sonido", "El sonido al avisar y las respuestas habladas", false, VOZ)
        list.addView(g4)
        note("La música (Spotify, YouTube Music…) sale en la isla en cuanto Mito tiene el acceso a notificaciones.")
    }

    private fun notifsPage() {
        header("NOTIFICACIONES", "WhatsApp, el correo y las demás salen de la isla, con Mito reaccionando.")
        val access = mediaOn()
        section("ACCESO")
        val g = group()
        status(g, "Acceso a notificaciones", "También hace falta para ver y controlar la música", access, "Permitir") { openListener() }
        list.addView(g)
        note("Lo que dicen las notificaciones se queda en el móvil: no se lo manda a nadie (salvo al PC enlazado, si lo pide abajo).")

        section("EN LA ISLA")
        val g2 = group()
        toggle(g2, "Notificaciones en la isla", "Tóquela para abrir la notificación", Notifs.enabled(this), access) {
            Store.setFlag(this, "notifs", it)
        }
        list.addView(g2)
        note(
            if (access) "Para que no salgan también arriba, en Ajustes → Notificaciones quite las ventanas emergentes de Android."
            else "Primero dé el acceso a notificaciones.",
        )

        section("MÁS")
        val g3 = group()
        nav(g3, "ambiente", "Pantalla ambiente", if (ambientOn()) "Con la pantalla apagada, la enciende" else "No enciende la pantalla", false, AMBIENTE)
        val pc = Store.link(this)
        if (pc != null) nav(g3, "pc", "También en el PC", if (Store.flag(this, "link_notifs", true)) "Salen en la isla de ${pc.second}" else "No se mandan al PC", false, PC)
        list.addView(g3)
    }

    private fun ambientePage() {
        header("AMBIENTE", "Con la pantalla apagada, una notificación la enciende un momento con Mito y el mensaje.")
        // Cómo se ve: negro, la hora en puntos y el mensaje.
        val preview = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            setPadding(dp(20), dp(34), dp(20), dp(30))
            background = GradientDrawable().apply {
                cornerRadius = dp(24).toFloat()
                setColor(Color.BLACK)
                if (!p.dark) setStroke(dp(1), p.line)
            }
            clipToOutline = true
        }
        val on = ambientOn()
        val face = Dots(this, listOf("#######", "#.....#", "#.#.#.#", "#.....#", "#######"), 6f, if (on) Color.WHITE else 0xFF555555.toInt())
        preview.addView(face)
        face.reveal()
        preview.addView(
            TextView(this).apply {
                text = SimpleDateFormat("HH:mm", Locale.getDefault()).format(Date())
                typeface = doto
                fontVariationSettings = "'wght' 800, 'ROND' 100"
                textSize = 64f
                setTextColor(if (on) Color.WHITE else 0xFF555555.toInt())
                setPadding(0, dp(14), 0, dp(4))
            }.center(),
        )
        preview.addView(mono(if (on) "WHATSAPP · «¿VIENE A CENAR?»" else "APAGADA", if (on) 0xFF8C8C8C.toInt() else 0xFF555555.toInt()).center())
        list.addView(preview)

        section("PANTALLA AMBIENTE")
        val ready = mediaOn() && Notifs.enabled(this)
        val g = group()
        toggle(g, "Encender la pantalla con Mito", "Unos segundos, y se vuelve a apagar sola", AmbientActivity.enabled(this), ready) {
            Store.setFlag(this, "ambient", it)
        }
        list.addView(g)
        note(
            if (ready) "No la enciende con el móvil en el bolsillo o boca abajo, ni con «No molestar». Tocarla enciende el móvil como siempre, sin abrir nada; «Abrir» entra en la notificación (tras desbloquear)."
            else "Hace falta el acceso a notificaciones y que salgan en la isla (en Notificaciones).",
        )
        if (!ready) {
            val g2 = group()
            nav(g2, "notificaciones", "Notificaciones", "Activarlas", true, NOTIFS)
            list.addView(g2)
        }
    }

    private fun vozPage() {
        header("VOZ Y SONIDO", "Cómo le avisa Mito y cómo se le habla.")
        section("AVISOS")
        val g = group()
        toggle(g, "Sonido al avisar", "Un toque suave cuando Mito se estira para contarle algo", Store.flag(this, "sound", true), true) {
            setIslandPref("sound", it)
        }
        toggle(g, "Leer las respuestas en voz alta", "Mito contesta hablando, además de escribirlo", Store.flag(this, "voice", false), true) {
            setIslandPref("voice", it)
        }
        list.addView(g)

        section("HABLARLE")
        val g2 = group()
        status(g2, "Micrófono", "Para mandarle audios, como en Telegram", micOn(), "Permitir") { askMic() }
        status(g2, "Botón de encendido", "Mantenerlo pulsado abre la isla escuchando", assistantOn(), "Elegir", optional = true) { openAssistant() }
        list.addView(g2)
        note("Para el botón de encendido, Mito tiene que ser la «app de asistente digital» (en lugar de Google; «Ok Google» deja de funcionar mientras tanto). Le habla y, al callarse, se lo manda. Si al mantener el botón sale el menú de apagar: Ajustes → Sistema → Gestos → Mantener pulsado el botón de encendido → Asistente digital.")
    }

    /**
     * Con quién habla Mito. Anselmo: la dirección del Worker y la clave de Mito, que se comprueban con el Worker.
     * Claude: la clave de la API de Anthropic, que se comprueba con la API. Se guardan cifradas.
     */
    private fun conexionPage() {
        header("CONEXIÓN", "Con quién habla Mito: Anselmo (su Worker) o Claude (con su clave de la API).")
        val claudeOn = Store.connector(this) == "claude" && Store.claudeKey(this) != null
        val saved = Store.config(this)
        if ((saved != null || claudeOn) && !editing) {
            section("AHORA")
            val g = group()
            info(g, "Habla con", null, value = if (claudeOn) "Claude" else "Anselmo")
            if (!claudeOn) info(g, "Dirección", null, value = saved!!.first.removePrefix("https://"))
            info(g, "Clave", null, value = "Guardada, cifrada")
            action(g, "Cambiar la dirección o la clave", null) {
                editing = true
                draftConnector = Store.connector(this)
                render()
            }
            list.addView(g)
            note("La clave se guarda cifrada con el Keystore de Android: no sale del móvil y la isla nunca la ve.")
            return
        }

        section("CON QUIÉN")
        list.addView(
            segmented(listOf("anselmo" to "Anselmo", "claude" to "Claude"), draftConnector) {
                draftConnector = it
                connectProblem = null
                render()
            },
        )
        val claude = draftConnector == "claude"
        note(
            if (claude) "Con su clave de la API de Anthropic (console.anthropic.com → API Keys): chat, fotos, PDF y voz; sin calendario ni recordatorios."
            else "La dirección del Worker y la clave están en el panel de Anselmo, en Ajustes → Mito en el escritorio (la misma clave que en el PC).",
        )
        section(if (claude) "CLAVE DE LA API" else "DIRECCIÓN Y CLAVE")
        val box = card().apply { setPadding(dp(14), dp(14), dp(14), dp(14)) }
        val url = field("https://anselmo.….workers.dev", InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI, draftUrl ?: Store.url(this)) { draftUrl = it }
        val token = field(if (claude) "sk-ant-…" else "Clave", InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD, draftToken) { draftToken = it }
        if (!claude) box.addView(url)
        box.addView(token)
        connectProblem?.let { box.addView(body(it, p.red).apply { setPadding(dp(4), dp(4), 0, dp(8)) }) }
        if (connecting) {
            box.addView(loading("Probando…"))
        } else {
            box.addView(
                primary("Conectar") {
                    connecting = true
                    connectProblem = null
                    val u = url.text.toString()
                    val t = token.text.toString()
                    render()
                    Thread {
                        val r = if (claude) Claude.setup(this, t) else Worker.setup(this, u, t)
                        runOnUiThread {
                            connecting = false
                            if (r.optBoolean("ok")) {
                                editing = false
                                draftUrl = null
                                draftToken = ""
                                buzz(HapticFeedbackConstants.CONFIRM)
                                // La isla, si está encendida, se conecta ya (y vuelve a mirar con quién habla).
                                IslandService.instance?.event("configured", null)
                            } else {
                                connectProblem = r.optString("error", "No he podido conectar.")
                                buzz(HapticFeedbackConstants.REJECT)
                            }
                            render()
                        }
                    }.start()
                }.apply { (layoutParams as LinearLayout.LayoutParams).topMargin = dp(6) },
            )
        }
        list.addView(box)
        if (editing && (saved != null || claudeOn) && !connecting) {
            list.addView(
                secondary("Cancelar") {
                    editing = false
                    connectProblem = null
                    draftToken = ""
                    render()
                }.apply { (layoutParams as LinearLayout.LayoutParams).topMargin = dp(10) },
            )
        }
        note("Se guarda cifrada en este móvil y la isla no la ve.")
    }

    /** El PC: enlazarlo (con el código que sale en los dos) o, enlazado, lo que se comparte y olvidarlo. */
    private fun pcPage() {
        header("ENLACE CON EL PC", "Por la Wi-Fi de casa, cifrado, sin pasar por internet.")
        val pc = Store.link(this)
        val on = pc != null && Link.connected()
        list.addView(
            card().apply {
                gravity = Gravity.CENTER_HORIZONTAL
                setPadding(dp(20), dp(26), dp(20), dp(24))
                val art = Dots(this@MainActivity, Dots.link(on), 8f, p.text)
                addView(art)
                art.reveal()
                if (pc == null) {
                    when {
                        pairing != null -> {
                            addView(space(22))
                            addView(loading(if (pairCode != null) "Enlazando con el PC…" else "Buscando el PC en la Wi-Fi…"))
                            if (pairCode == null) addView(body("Pulse «Enlazar con el móvil» en los Ajustes de Mito del PC, antes o después: se enlazan solos.").center())
                        }
                        else -> {
                            addView(dot("SIN ENLAZAR", 30f, p.text).center().apply { setPadding(0, dp(20), 0, dp(6)) })
                            addView(body("Las notificaciones del móvil salen también en la isla del PC, y lo que copia en uno se puede pegar en el otro.").center())
                        }
                    }
                } else {
                    addView(dot(if (on) "CONECTADO" else "SIN CONEXIÓN", 30f, if (on) p.text else p.text2).center().apply { setPadding(0, dp(20), 0, dp(4)) })
                    addView(mono(pc.second.uppercase(), p.text2).center())
                    if (!on && Store.flag(this@MainActivity, "link_badkey", false)) {
                        addView(body("El PC tiene otra llave de este enlace (se ha enlazado con otro PC, o con otra copia de Mito en ese PC). Si se arregla solo al volver a abrir Mito en el PC, no hace falta nada; si no, olvide el enlace aquí y en Ajustes del PC, y vuelva a enlazarlos.", p.red).center().apply { setPadding(0, dp(12), 0, 0) })
                    }
                }
            },
        )

        if (pc == null) {
            pairProblem?.let { list.addView(body(it, p.red).apply { setPadding(dp(6), dp(12), dp(6), 0) }) }
            if (pairing == null) {
                list.addView(
                    primary("Enlazar con el PC") {
                        pairing = "buscando"
                        pairCode = null
                        pairProblem = null
                        render()
                        Link.pair(this, onCode = { _, code ->
                            runOnUiThread {
                                pairCode = code
                                render()
                            }
                        }) { ok, msg ->
                            runOnUiThread {
                                pairing = null
                                pairCode = null
                                pairProblem = if (ok || msg.isEmpty()) null else msg
                                if (ok || msg.isNotEmpty()) buzz(if (ok) HapticFeedbackConstants.CONFIRM else HapticFeedbackConstants.REJECT)
                                render()
                            }
                        }
                    }.apply { (layoutParams as LinearLayout.LayoutParams).topMargin = dp(14) },
                )
            } else {
                list.addView(secondary("Cancelar") { Link.cancelPair() }.apply { (layoutParams as LinearLayout.LayoutParams).topMargin = dp(14) })
            }
            note("Pulse «Enlazar» aquí y en el PC (Ajustes de Mito → Enlace con el móvil), en el orden que quiera. Los dos tienen que estar en la misma Wi-Fi.")
            return
        }

        note(
            if (on) "Lo que copia en el PC aparece aquí al momento; lo que copia aquí va al PC al abrir la isla (Android no deja a Mito leerlo antes), o al seleccionar un texto y elegir «Al PC»."
            else "Se conecta solo cuando el móvil y el PC están en la misma Wi-Fi y Mito está abierto en el PC.",
        )
        if (!batteryFree()) {
            section("PARA QUE NO SE CORTE")
            val b = group()
            status(b, "Batería sin restricciones", "Con el móvil en reposo, Android le corta la red a Mito y se desconecta del PC", false, "Permitir", optional = true) { askBattery() }
            list.addView(b)
        }
        section("LO QUE SE COMPARTE")
        val g = group()
        toggle(g, "Mis notificaciones en el PC", "Salen también en la isla de ${pc.second}", Store.flag(this, "link_notifs", true), true) {
            Store.setFlag(this, "link_notifs", it)
        }
        toggle(g, "Portapapeles compartido", "Lo copiado en uno se pega en el otro", Store.flag(this, "link_clip", true), true) {
            Store.setFlag(this, "link_clip", it)
        }
        list.addView(g)
        note("«Al PC»: comparta un texto con Mito, o selecciónelo y elija «Al PC» en el menú, y aparece en el PC.")

        section("")
        val g2 = group()
        action(g2, if (forgetArmed) "Toque otra vez para olvidarlo" else "Olvidar el PC", null, danger = true) {
            if (!forgetArmed) {
                forgetArmed = true
                buzz(HapticFeedbackConstants.REJECT)
                render()
                list.postDelayed({
                    if (forgetArmed) {
                        forgetArmed = false
                        if (page == PC) render()
                    }
                }, 3500)
            } else {
                forgetArmed = false
                Link.forget(this)
                buzz(HapticFeedbackConstants.CONFIRM)
                render()
            }
        }
        list.addView(g2)
    }

    private fun permisosPage() {
        header("PERMISOS", "Lo que Mito necesita de Android, y para qué. Toque uno para concederlo.")
        list.addView(
            card().apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                setPadding(dp(20), dp(18), dp(20), dp(18))
                addView(dot("${granted()}/3", 56f, if (granted() < 3) p.red else p.text))
                addView(body(if (granted() < 3) "Faltan permisos para que la isla funcione entera." else "Todo lo necesario está concedido.").apply {
                    layoutParams = LinearLayout.LayoutParams(0, WRAP, 1f).apply { marginStart = dp(18) }
                })
            },
        )
        section("NECESARIOS")
        val g = group()
        status(g, "Accesibilidad", "Para dibujar la isla encima de la barra de estado", islandOn(), "Activar") { openAccessibility() }
        status(g, "Acceso a notificaciones", "La música y las notificaciones en la isla", mediaOn(), "Permitir") { openListener() }
        status(g, "Micrófono", "Para mandarle audios", micOn(), "Permitir") { askMic() }
        list.addView(g)
        section("OPCIONALES")
        val g2 = group()
        status(g2, "Asistente digital", "El botón de encendido abre la isla escuchando", assistantOn(), "Elegir", optional = true) { openAssistant() }
        status(g2, "Batería sin restricciones", "Que el enlace con el PC y los avisos no se corten con el móvil en reposo", batteryFree(), "Permitir", optional = true) { askBattery() }
        action(g2, "Ficha de la app", "Ajustes restringidos, batería y demás permisos de Android") { openAppInfo() }
        list.addView(g2)
        note("Mito usa la accesibilidad solo para ponerse encima de la barra de estado y recibir allí los toques: no lee la pantalla ni lo que escribe.")
    }

    private fun aparienciaPage() {
        header("APARIENCIA", "Cómo se ven la isla y esta app.")
        section("ESTILO DE LA ISLA")
        val look = Store.choice(this, "look", "mito")
        list.addView(
            segmented(listOf("mito" to "Mito", "nothing" to "Nothing"), look) {
                Store.setChoice(this, "look", it)
                sendIslandPrefs()
                render()
            },
        )
        note(
            if (look == "nothing") "Como esta app: negro y blanco, el rojo para lo que está pasando, las cifras en puntos y Mito hecho de puntos."
            else "La de siempre: como la Dynamic Island, con los colores de Apple y Mito en crema.",
        )
        section("ESTA APP")
        list.addView(
            segmented(listOf("system" to "Sistema", "dark" to "Oscuro", "light" to "Claro"), Store.choice(this, "theme", "system")) {
                Store.setChoice(this, "theme", it)
                // El cambio de tema, de un golpe suave.
                list.animate().alpha(0f).setDuration(120).withEndAction {
                    render()
                    list.animate().alpha(1f).setDuration(220).setInterpolator(EASE).start()
                }.start()
            },
        )
        section("AL TOCAR")
        val g = group()
        toggle(g, "Vibración", "Un toque al cambiar un ajuste o pasar de sección", Store.flag(this, "haptics", true), true) {
            Store.setFlag(this, "haptics", it)
        }
        list.addView(g)
    }

    private fun acercaPage() {
        header("ACERCA DE", null)
        list.addView(
            card().apply {
                gravity = Gravity.CENTER_HORIZONTAL
                setPadding(dp(20), dp(30), dp(20), dp(26))
                val art = Dots(this@MainActivity, Dots.island(true, false), 6f, p.text)
                addView(art)
                art.reveal()
                addView(dot("MITO", 52f, p.text).center().apply { setPadding(0, dp(16), 0, 0) })
                addView(mono("VERSIÓN ${version()}", p.text2).center())
            },
        )
        section("")
        val g = group()
        info(g, "Habla con", null, value = connectorName())
        info(g, "La clave", "Cifrada con el Keystore de Android; la isla nunca la ve", value = null)
        info(g, "La isla", "La misma que en el escritorio, en una WebView", value = null)
        list.addView(g)
        section("TIPOGRAFÍA")
        val g2 = group()
        info(g2, "Doto", "Tipografía de puntos de The Doto Project Authors, con licencia SIL Open Font License 1.1", value = null)
        list.addView(g2)
    }

    // ── Piezas ─────────────────────────────────────────────────────────────

    /** Encabezado de una sección: atrás, el título en puntos y una línea. */
    private fun header(title: String, sub: String?) {
        val back = FrameLayout(this).apply {
            val d = Dots(this@MainActivity, Dots.BACK, 3.2f, p.text, dim = 0f)
            addView(d, FrameLayout.LayoutParams(WRAP, WRAP, Gravity.CENTER))
            background = RippleDrawable(ColorStateList.valueOf(p.pressed), GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                setColor(p.card)
            }, null)
            contentDescription = "Atrás"
            setOnClickListener { go(HOME, back = true) }
            layoutParams = LinearLayout.LayoutParams(dp(44), dp(44)).apply { topMargin = dp(8) }
        }
        list.addView(back)
        list.addView(dot(title, if (title.length > 12) 34f else 42f, p.text).apply { setPadding(dp(4), dp(22), dp(4), dp(4)) })
        if (sub != null) list.addView(body(sub).apply { setPadding(dp(4), 0, dp(4), dp(8)) })
    }

    private fun section(title: String) {
        list.addView(label(title).apply { setPadding(dp(6), dp(if (title.isEmpty()) 10 else 24), 0, dp(if (title.isEmpty()) 0 else 10)) })
    }

    private fun note(s: String) {
        list.addView(body(s, size = 13f).apply { setPadding(dp(6), dp(10), dp(6), 0) })
    }

    private fun card() = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        background = GradientDrawable().apply {
            cornerRadius = dp(24).toFloat()
            setColor(p.card)
        }
        clipToOutline = true
        layoutParams = LinearLayout.LayoutParams(MATCH, WRAP)
    }

    /** Una tarjeta con filas separadas por una línea fina. */
    private fun group() = card()

    private fun addRow(g: LinearLayout, row: View) {
        if (g.childCount > 0) {
            g.addView(View(this).apply {
                setBackgroundColor(p.line)
                layoutParams = LinearLayout.LayoutParams(MATCH, 1).apply {
                    marginStart = dp(18)
                    marginEnd = dp(18)
                }
            })
        }
        g.addView(row)
    }

    /** La fila: icono de puntos (si hay), título y línea gris, y lo de la derecha. */
    private fun row(icon: String?, title: String, sub: String?, right: View?, titleColor: Int = p.text, onClick: (() -> Unit)?): LinearLayout {
        val r = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            minimumHeight = dp(64)
            setPadding(dp(18), dp(14), dp(16), dp(14))
            layoutParams = LinearLayout.LayoutParams(MATCH, WRAP)
        }
        if (icon != null) {
            r.addView(Dots(this, Dots.ICONS.getValue(icon), 3.4f, p.text, dim = 0.18f).apply {
                layoutParams = LinearLayout.LayoutParams(WRAP, WRAP).apply { marginEnd = dp(16) }
            })
        }
        val texts = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(0, WRAP, 1f)
        }
        texts.addView(TextView(this).apply {
            text = title
            textSize = 16f
            typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
            setTextColor(titleColor)
        })
        if (sub != null) texts.addView(body(sub, size = 13f).apply { setPadding(0, dp(2), 0, 0) })
        r.addView(texts)
        if (right != null) r.addView(right.apply {
            layoutParams = LinearLayout.LayoutParams(WRAP, WRAP).apply { marginStart = dp(12) }
        })
        if (onClick != null) {
            r.background = RippleDrawable(ColorStateList.valueOf(p.pressed), null, ColorDrawable(Color.WHITE))
            r.setOnClickListener { onClick() }
        }
        return r
    }

    private fun nav(g: LinearLayout, icon: String, title: String, sub: String, warn: Boolean, to: String) {
        val right = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            if (warn) addView(View(this@MainActivity).apply {
                background = GradientDrawable().apply {
                    shape = GradientDrawable.OVAL
                    setColor(p.red)
                }
                layoutParams = LinearLayout.LayoutParams(dp(7), dp(7)).apply { marginEnd = dp(12) }
                contentDescription = "Falta algo"
            })
            addView(Dots(this@MainActivity, Dots.CHEVRON, 2.6f, p.text2, dim = 0f))
        }
        addRow(g, row(icon, title, sub, right) { go(to) })
    }

    private fun toggle(g: LinearLayout, title: String, sub: String?, on: Boolean, enabled: Boolean, onChange: (Boolean) -> Unit) {
        val sw = NSwitch(this, p, on).apply { if (!enabled) alpha = 0.35f }
        val r = row(null, title, sub, sw) {}
        r.isClickable = true
        r.setOnClickListener {
            if (!enabled) {
                buzz(HapticFeedbackConstants.REJECT)
                return@setOnClickListener
            }
            val next = !sw.checked
            sw.set(next)
            r.stateDescription = if (next) "Activado" else "Desactivado"
            if (Store.flag(this, "haptics", true)) {
                r.performHapticFeedback(if (Build.VERSION.SDK_INT >= 34) (if (next) HapticFeedbackConstants.TOGGLE_ON else HapticFeedbackConstants.TOGGLE_OFF) else HapticFeedbackConstants.CLOCK_TICK)
            }
            onChange(next)
            // Lo que depende de este ajuste (los resúmenes, otros interruptores), cuando la bola ya ha llegado.
            r.postDelayed({ if (!isFinishing) render() }, 240)
        }
        r.accessibilityDelegate = object : View.AccessibilityDelegate() {
            override fun onInitializeAccessibilityNodeInfo(host: View, info: android.view.accessibility.AccessibilityNodeInfo) {
                super.onInitializeAccessibilityNodeInfo(host, info)
                info.className = "android.widget.Switch"
                info.isCheckable = true
                info.isChecked = sw.checked
                info.isEnabled = enabled
            }
        }
        if (!enabled) r.alpha = 0.6f
        addRow(g, r)
    }

    /** Un permiso o algo que hay que activar en Android: «Activo», o en rojo lo que falta y el botón para ir. */
    private fun status(g: LinearLayout, title: String, sub: String, ok: Boolean, action: String, optional: Boolean = false, onClick: () -> Unit) {
        val pill = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            val color = when {
                ok -> p.text
                optional -> p.text2
                else -> p.red
            }
            addView(View(this@MainActivity).apply {
                background = GradientDrawable().apply {
                    shape = GradientDrawable.OVAL
                    setColor(color)
                }
                layoutParams = LinearLayout.LayoutParams(dp(7), dp(7)).apply { marginEnd = dp(8) }
            })
            addView(mono(if (ok) "ACTIVO" else action.uppercase(), color))
        }
        addRow(g, row(null, title, sub, pill) {
            buzz()
            onClick()
        })
    }

    private fun action(g: LinearLayout, title: String, sub: String?, danger: Boolean = false, onClick: () -> Unit) {
        addRow(g, row(null, title, sub, if (danger) null else Dots(this, Dots.CHEVRON, 2.6f, p.text2, dim = 0f), if (danger) p.red else p.text) {
            if (!danger) buzz()
            onClick()
        })
    }

    private fun info(g: LinearLayout, title: String, sub: String?, value: String? = null) {
        addRow(g, row(null, title, sub, value?.let {
            TextView(this).apply {
                text = it
                textSize = 14f
                setTextColor(p.text2)
                maxLines = 1
                ellipsize = TextUtils.TruncateAt.MIDDLE
                maxWidth = dp(190)
            }
        }, onClick = null))
    }

    private fun tile(name: String, value: String, warn: Boolean, onClick: () -> Unit) = card().apply {
        setPadding(dp(18), dp(16), dp(18), dp(16))
        layoutParams = LinearLayout.LayoutParams(0, WRAP, 1f)
        addView(label(name))
        addView(dot(value, 40f, if (warn) p.red else p.text).apply { setPadding(0, dp(6), 0, 0) })
        foreground = RippleDrawable(ColorStateList.valueOf(p.pressed), null, ColorDrawable(Color.WHITE))
        setOnClickListener { onClick() }
        press(this)
    }

    /** Elegir una de varias: una píldora gris con la elegida en blanco (o negro). */
    private fun segmented(options: List<Pair<String, String>>, selected: String, onPick: (String) -> Unit) = LinearLayout(this).apply {
        orientation = LinearLayout.HORIZONTAL
        setPadding(dp(4), dp(4), dp(4), dp(4))
        background = GradientDrawable().apply {
            cornerRadius = dp(28).toFloat()
            setColor(p.field)
        }
        layoutParams = LinearLayout.LayoutParams(MATCH, WRAP)
        for ((key, name) in options) {
            val on = key == selected
            addView(TextView(this@MainActivity).apply {
                text = name
                gravity = Gravity.CENTER
                textSize = 15f
                typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
                setTextColor(if (on) p.bg else p.text)
                if (on) background = GradientDrawable().apply {
                    cornerRadius = dp(24).toFloat()
                    setColor(p.text)
                }
                isSelected = on
                layoutParams = LinearLayout.LayoutParams(0, dp(46), 1f)
                setOnClickListener {
                    if (on) return@setOnClickListener
                    buzz()
                    onPick(key)
                }
            })
        }
    }

    private fun field(hint: String, type: Int, value: String, onChange: (String) -> Unit) = EditText(this).apply {
        this.hint = hint
        inputType = type
        setSingleLine()
        // setSingleLine quita los puntos de la contraseña.
        if (type and InputType.TYPE_MASK_VARIATION == InputType.TYPE_TEXT_VARIATION_PASSWORD) transformationMethod = PasswordTransformationMethod.getInstance()
        typeface = Typeface.MONOSPACE
        setText(value)
        addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {}
            override fun afterTextChanged(s: Editable?) = onChange(s?.toString() ?: "")
        })
        textSize = 15f
        setTextColor(p.text)
        setHintTextColor(p.text2)
        background = GradientDrawable().apply {
            cornerRadius = dp(16).toFloat()
            setColor(p.field)
        }
        setPadding(dp(16), dp(15), dp(16), dp(15))
        layoutParams = LinearLayout.LayoutParams(MATCH, WRAP).apply { bottomMargin = dp(8) }
    }

    private fun loading(text: String) = LinearLayout(this).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER
        setPadding(0, dp(14), 0, dp(10))
        addView(DotsLoader(this@MainActivity, p.text))
        addView(mono(text.uppercase(), p.text2).apply { setPadding(dp(12), 0, 0, 0) })
        layoutParams = LinearLayout.LayoutParams(MATCH, WRAP)
    }

    private fun primary(label: String, onClick: () -> Unit) = pill(label, p.text, p.bg, onClick)

    private fun secondary(label: String, onClick: () -> Unit) = pill(label, p.field, p.text, onClick)

    private fun pill(label: String, bg: Int, fg: Int, onClick: () -> Unit) = TextView(this).apply {
        text = label
        gravity = Gravity.CENTER
        textSize = 16f
        typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
        setTextColor(fg)
        background = RippleDrawable(ColorStateList.valueOf(p.pressed), GradientDrawable().apply {
            cornerRadius = dp(28).toFloat()
            setColor(bg)
        }, null)
        layoutParams = LinearLayout.LayoutParams(MATCH, dp(54))
        isClickable = true
        setOnClickListener {
            buzz()
            onClick()
        }
        press(this)
    }

    /** Al apretar, se hunde un poco. */
    private fun press(v: View) {
        v.setOnTouchListener { view, e ->
            when (e.actionMasked) {
                MotionEvent.ACTION_DOWN -> view.animate().scaleX(0.97f).scaleY(0.97f).setDuration(90).setInterpolator(EASE).start()
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> view.animate().scaleX(1f).scaleY(1f).setDuration(200).setInterpolator(EASE).start()
            }
            false
        }
    }

    /** Texto en la tipografía de puntos. */
    private fun dot(s: String, size: Float, color: Int) = TextView(this).apply {
        text = s
        typeface = doto
        fontVariationSettings = "'wght' 800, 'ROND' 100"
        textSize = size
        includeFontPadding = false
        setTextColor(color)
        letterSpacing = 0.02f
    }

    /** Las etiquetas pequeñas en mayúsculas, como en Nothing OS. */
    private fun label(s: String) = mono(s, p.text2)

    private fun mono(s: String, color: Int) = TextView(this).apply {
        text = s
        typeface = Typeface.MONOSPACE
        textSize = 11f
        letterSpacing = 0.12f
        setTextColor(color)
    }

    private fun body(s: String, color: Int = p.text2, size: Float = 15f) = TextView(this).apply {
        text = s
        textSize = size
        setTextColor(color)
        setLineSpacing(0f, 1.2f)
    }

    /** Centrado en su tarjeta (los textos en puntos miden de más y no se centran solos). */
    private fun TextView.center() = apply {
        gravity = Gravity.CENTER_HORIZONTAL
        layoutParams = LinearLayout.LayoutParams(MATCH, WRAP)
    }

    private fun space(h: Int) = View(this).apply { layoutParams = LinearLayout.LayoutParams(MATCH, dp(h)) }

    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()

    companion object {
        private const val MATCH = ViewGroup.LayoutParams.MATCH_PARENT
        private const val WRAP = ViewGroup.LayoutParams.WRAP_CONTENT
        private const val HOME = "home"
        private const val ISLA = "isla"
        private const val NOTIFS = "notificaciones"
        private const val AMBIENTE = "ambiente"
        private const val VOZ = "voz"
        private const val CONEXION = "conexion"
        private const val PC = "pc"
        private const val PERMISOS = "permisos"
        private const val APARIENCIA = "apariencia"
        private const val ACERCA = "acerca"
        private val PAGES = setOf(HOME, ISLA, NOTIFS, AMBIENTE, VOZ, CONEXION, PC, PERMISOS, APARIENCIA, ACERCA)
        private var shown: MainActivity? = null

        /** El enlace con el PC se ha conectado o desconectado: si la app está delante, que lo diga. */
        fun refreshLink() {
            // Solo donde se ve (la portada y el enlace): en otras se perdería lo que esté escribiendo.
            shown?.let { a -> a.runOnUiThread { if (a.page == HOME || a.page == PC) a.render() } }
        }
    }
}
