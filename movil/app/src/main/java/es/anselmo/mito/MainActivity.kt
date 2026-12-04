package es.anselmo.mito

import android.Manifest
import android.app.Activity
import android.app.role.RoleManager
import android.content.ComponentName
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.provider.Settings
import android.text.Editable
import android.text.InputType
import android.text.TextWatcher
import android.text.method.PasswordTransformationMethod
import android.view.Gravity
import android.view.View
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

/**
 * Lo que hace falta la primera vez, en orden: con quién habla (Anselmo o Claude, con su clave), activar la
 * isla (accesibilidad), el micrófono (para hablarle) y lo que suena (leer las sesiones de música). La clave se pone
 * aquí y no en la isla: la isla vive encima de todo (también de la pantalla de bloqueo) y no debe pedir teclado sola.
 */
class MainActivity : Activity() {
    private lateinit var list: LinearLayout
    /** Cambiando la dirección o la clave (aunque ya estén puestas). */
    private var editing = false
    private var connecting = false
    private var connectProblem: String? = null
    /** Lo escrito en los campos: la pantalla se repinta entera (al volver de Ajustes, al probar) y no se pierde. */
    private var draftUrl: String? = null
    private var draftToken = ""
    /** Con quién va a hablar: «anselmo» o «claude». */
    private var draftConnector = "anselmo"

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        draftConnector = Store.connector(this)
        window.statusBarColor = Color.BLACK
        window.navigationBarColor = Color.BLACK
        list = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(22), dp(72), dp(22), dp(32))
        }
        setContentView(ScrollView(this).apply {
            setBackgroundColor(Color.BLACK)
            addView(list)
        })
        if (intent.getBooleanExtra("mic", false)) askMic()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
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

    /** Enlazando con el PC: buscándolo, con el código en pantalla, o lo que ha pasado. */
    private var pairing: String? = null
    private var pairCode: String? = null
    private var pairProblem: String? = null

    /** El PC: enlazarlo (con el código que sale en los dos) o, enlazado, lo que se comparte y olvidarlo. */
    private fun pcCard() {
        val pc = Store.link(this)
        val box = card()
        if (pc == null) {
            box.addView(head("El PC", false, if (pairing != null) "Enlazando…" else "Sin enlazar"))
            val body = when {
                pairCode != null -> "Compruebe que en el PC sale el mismo código y pulse «Enlazar» allí:"
                pairing != null -> "Buscando el PC en la Wi-Fi…"
                else -> "Con el PC enlazado, las notificaciones del móvil salen también en la isla del PC, y lo que copia en uno se puede pegar en el otro. Va por la Wi-Fi de casa, cifrado, sin pasar por internet.\n\nEn el PC: Ajustes de Mito → Móvil → «Enlazar…». Luego, aquí:"
            }
            box.addView(text(body, 15f, LABEL2).apply { setPadding(0, dp(6), 0, dp(12)) })
            pairCode?.let { box.addView(text("${it.take(3)} ${it.drop(3)}", 34f, GREEN, bold = true).apply { setPadding(0, 0, 0, dp(12)) }) }
            pairProblem?.let { box.addView(text(it, 15f, RED).apply { setPadding(0, 0, 0, dp(12)) }) }
            if (pairing == null) box.addView(button("Enlazar con el PC") {
                pairing = "buscando"
                pairCode = null
                pairProblem = null
                render()
                Link.pair(this, onCode = { _, code ->
                    pairCode = code
                    render()
                }) { ok, msg ->
                    pairing = null
                    pairCode = null
                    pairProblem = if (ok) null else msg
                    render()
                }
            })
        } else {
            val on = Link.connected()
            box.addView(head("El PC: ${pc.second}", on, if (on) "Conectado" else "Sin conexión"))
            box.addView(
                text(
                    if (on) "Conectado por la Wi-Fi. Lo que copia en el PC aparece aquí al momento; lo que copia aquí va al PC al abrir la isla (Android no deja a Mito leerlo antes), o al seleccionar un texto y elegir «Al PC»."
                    else "Se conecta solo cuando el móvil y el PC están en la misma Wi-Fi y Mito está abierto en el PC.",
                    15f,
                    LABEL2,
                ).apply { setPadding(0, dp(6), 0, dp(12)) },
            )
            val notifs = Store.flag(this, "link_notifs", true)
            val clip = Store.flag(this, "link_clip", true)
            box.addView(button(if (notifs) "No mandarle las notificaciones" else "Mandarle las notificaciones") {
                Store.setFlag(this, "link_notifs", !notifs)
                render()
            })
            box.addView(button(if (clip) "No compartir el portapapeles" else "Compartir el portapapeles") {
                Store.setFlag(this, "link_clip", !clip)
                render()
            }.apply { (layoutParams as LinearLayout.LayoutParams).topMargin = dp(8) })
            box.addView(button("Olvidar el PC") {
                Link.forget(this)
                render()
            }.apply { (layoutParams as LinearLayout.LayoutParams).topMargin = dp(8) })
        }
        list.addView(box)
    }

    private fun askMic() = requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), 1)

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        render()
    }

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

    private fun render() {
        list.removeAllViews()
        list.addView(text("Mito", 34f, Color.WHITE, bold = true))
        list.addView(
            text(
                "La isla de Mito, alrededor de la cámara, encima de todo. Tóquela para abrirla y manténgala pulsada para estirarla: la conversación y, con Anselmo, también Hoy, el día y el calendario, como en el ordenador.",
                16f,
                LABEL2,
            ).apply { setPadding(0, dp(8), 0, dp(26)) },
        )

        connectStep()

        step(
            "2. Activar la isla",
            "Android solo deja ponerse encima de la barra de estado (donde está la cámara) a los servicios de accesibilidad. Mito no lee la pantalla. En Accesibilidad → Apps instaladas → Mito, actívelo.\n\nSi dice «Ajuste restringido»: Ajustes → Apps → Mito → ⋮ (arriba a la derecha) → Permitir ajustes restringidos, y vuelva aquí.",
            islandOn(),
            "Abrir Accesibilidad",
        ) { startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)) }

        step("3. El micrófono", "Para mandarle audios, como en Telegram.", micOn(), "Permitir el micrófono") { askMic() }

        step(
            "4. Lo que suena y las notificaciones",
            "Para ver y controlar la música (Spotify, YouTube Music…) en la isla, y que las notificaciones (WhatsApp, el correo…) salgan de ella. Android lo llama «acceso a notificaciones». Lo que dicen se queda en el móvil: no se lo manda a nadie.",
            mediaOn(),
            "Permitir",
        ) {
            startActivity(
                Intent(Settings.ACTION_NOTIFICATION_LISTENER_DETAIL_SETTINGS)
                    .putExtra(Settings.EXTRA_NOTIFICATION_LISTENER_COMPONENT_NAME, ComponentName(this, MediaListener::class.java).flattenToString()),
            )
        }

        if (mediaOn()) {
            // Las notificaciones en la isla: se pueden quitar (la música sigue).
            val on = Notifs.enabled(this)
            val box = card()
            box.addView(head("Notificaciones en la isla", on, if (on) "Sí" else "No"))
            box.addView(
                text(
                    if (on) "Salen de la isla: tóquela para abrir la notificación. Para que no salgan también arriba, en Ajustes → Notificaciones quite las ventanas emergentes de Android."
                    else "No salen en la isla (siguen en la barra, como siempre).",
                    15f,
                    LABEL2,
                ).apply { setPadding(0, dp(6), 0, dp(12)) },
            )
            box.addView(button(if (on) "Quitarlas de la isla" else "Enseñarlas en la isla") {
                Store.setFlag(this, "notifs", !on)
                render()
            })
            if (on) {
                // Con la pantalla apagada: encenderla con Mito y el mensaje, o no.
                val amb = AmbientActivity.enabled(this)
                box.addView(
                    text(
                        if (amb) "Con la pantalla apagada, la enciende un momento con Mito y el mensaje (no en el bolsillo ni boca abajo)."
                        else "Con la pantalla apagada, no la enciende.",
                        15f,
                        LABEL2,
                    ).apply { setPadding(0, dp(14), 0, dp(12)) },
                )
                box.addView(button(if (amb) "No encender la pantalla" else "Encender la pantalla con Mito") {
                    Store.setFlag(this, "ambient", !amb)
                    render()
                })
            }
            list.addView(box)
        }

        pcCard()

        step(
            "5. El botón de encendido",
            "Mantenerlo pulsado abre la isla escuchando, como «Hey Mito» en el ordenador: le habla y, al callarse, se lo manda. Para eso, Mito tiene que ser la «app de asistente digital» (en lugar de Google; «Ok Google» deja de funcionar mientras tanto). Si al mantener el botón sale el menú de apagar: Ajustes → Sistema → Gestos → Mantener pulsado el botón de encendido → Asistente digital.",
            assistantOn(),
            "Elegir Mito como asistente",
        ) {
            runCatching { startActivity(Intent(Settings.ACTION_VOICE_INPUT_SETTINGS)) }
                .onFailure { startActivity(Intent(Settings.ACTION_SETTINGS)) }
        }

        val island = IslandService.instance
        val status = when {
            island == null -> "La isla está apagada (paso 2)."
            !Store.hasConfig(this) -> "La isla está encendida, pero falta decirle con quién habla (paso 1)."
            else -> "Todo listo: la isla está conectada con ${if (Store.connector(this) == "claude") "Claude" else "Anselmo"}."
        }
        list.addView(text(status, 15f, LABEL2).apply { setPadding(0, dp(18), 0, dp(10)) })
        if (island != null) list.addView(button("Enseñar la isla (si la escondió)") { island.showIsland() })
    }

    /**
     * Paso 1: con quién habla Mito. Anselmo: la dirección del Worker y la clave de Mito, que se comprueban con el
     * Worker. Claude: la clave de la API de Anthropic, que se comprueba con la API. Se guardan cifradas.
     */
    private fun connectStep() {
        val claudeOn = Store.connector(this) == "claude" && Store.claudeKey(this) != null
        val saved = Store.config(this)
        if ((saved != null || claudeOn) && !editing) {
            val box = card()
            box.addView(head("1. Con quién habla Mito", true))
            box.addView(text(if (claudeOn) "Conectada con Claude, con su clave de la API." else "Conectada con Anselmo en ${saved!!.first}.", 15f, LABEL2).apply { setPadding(0, dp(6), 0, dp(12)) })
            box.addView(button("Cambiar") {
                editing = true
                draftConnector = Store.connector(this)
                render()
            })
            list.addView(box)
            return
        }
        val box = card()
        box.addView(head("1. Con quién habla Mito", false))
        // Anselmo o Claude: dos botones, el elegido en azul.
        val pick = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(0, dp(8), 0, dp(4))
        }
        for ((kind, label) in listOf("anselmo" to "Anselmo", "claude" to "Claude")) {
            pick.addView(button(label) {
                if (draftConnector == kind) return@button
                draftConnector = kind
                connectProblem = null
                render()
            }.apply {
                (background as GradientDrawable).setColor(if (draftConnector == kind) BLUE else Color.rgb(58, 58, 60))
                layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply { if (kind == "anselmo") marginEnd = dp(8) }
            })
        }
        box.addView(pick)
        val claude = draftConnector == "claude"
        box.addView(
            text(
                if (claude) "Con su clave de la API de Anthropic (console.anthropic.com → API Keys): chat, fotos, PDF y voz; sin calendario ni recordatorios. Se guarda cifrada en este móvil y la isla no la ve."
                else "La dirección del Worker y la clave están en el panel de Anselmo, en Ajustes → Mito en el escritorio (la misma clave que en el PC). Se guarda cifrada en este móvil.",
                15f,
                LABEL2,
            ).apply { setPadding(0, dp(6), 0, dp(12)) },
        )
        val url = field("https://anselmo.….workers.dev", InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI, draftUrl ?: Store.url(this)) { draftUrl = it }
        val token = field(if (claude) "Clave de la API (sk-ant-…)" else "Clave", InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD, draftToken) { draftToken = it }
        if (!claude) box.addView(url)
        box.addView(token)
        connectProblem?.let { box.addView(text(it, 14f, RED).apply { setPadding(0, dp(4), 0, dp(8)) }) }
        box.addView(button(if (connecting) "Probando…" else "Conectar") {
            if (connecting) return@button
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
                        // La isla, si está encendida, se conecta ya (y vuelve a mirar con quién habla).
                        IslandService.instance?.event("configured", null)
                    } else connectProblem = r.optString("error", "No he podido conectar.")
                    render()
                }
            }.start()
        })
        list.addView(box)
    }

    private fun step(title: String, body: String, done: Boolean, action: String, onClick: () -> Unit) {
        val box = card()
        box.addView(head(title, done))
        box.addView(text(body, 15f, LABEL2).apply { setPadding(0, dp(6), 0, if (done) 0 else dp(12)) })
        if (!done) box.addView(button(action, onClick))
        list.addView(box)
    }

    private fun card() = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(dp(16), dp(14), dp(16), dp(16))
        background = GradientDrawable().apply {
            cornerRadius = dp(18).toFloat()
            setColor(Color.rgb(28, 28, 30))
        }
        layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(12) }
    }

    private fun head(title: String, done: Boolean, label: String? = null) = LinearLayout(this).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        addView(text(title, 18f, Color.WHITE, bold = true).apply { layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f) })
        addView(text(label ?: if (done) "Hecho" else "Falta", 14f, if (done) GREEN else ORANGE, bold = true))
    }

    private fun field(hint: String, type: Int, value: String, onChange: (String) -> Unit) = EditText(this).apply {
        this.hint = hint
        inputType = type
        setSingleLine()
        // setSingleLine quita los puntos de la contraseña; y Android la pone en letra de máquina de escribir.
        if (type and InputType.TYPE_MASK_VARIATION == InputType.TYPE_TEXT_VARIATION_PASSWORD) transformationMethod = PasswordTransformationMethod.getInstance()
        typeface = Typeface.DEFAULT
        setText(value)
        addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {}
            override fun afterTextChanged(s: Editable?) = onChange(s?.toString() ?: "")
        })
        textSize = 16f
        setTextColor(Color.WHITE)
        setHintTextColor(Color.argb(77, 235, 235, 245))
        background = GradientDrawable().apply {
            cornerRadius = dp(12).toFloat()
            setColor(Color.argb(61, 118, 118, 128))
        }
        setPadding(dp(14), dp(12), dp(14), dp(12))
        layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(8) }
    }

    private fun text(s: String, size: Float, color: Int, bold: Boolean = false) = TextView(this).apply {
        text = s
        textSize = size
        setTextColor(color)
        if (bold) typeface = Typeface.DEFAULT_BOLD
        setLineSpacing(0f, 1.15f)
    }

    private fun button(label: String, onClick: () -> Unit) = Button(this).apply {
        text = label
        isAllCaps = false
        textSize = 15f
        setTextColor(Color.WHITE)
        background = GradientDrawable().apply {
            cornerRadius = dp(22).toFloat()
            setColor(BLUE)
        }
        minHeight = dp(44)
        stateListAnimator = null
        setOnClickListener { onClick() }
        layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT)
        setPadding(dp(18), 0, dp(18), 0)
        textAlignment = View.TEXT_ALIGNMENT_CENTER
    }

    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()

    companion object {
        private val LABEL2 = Color.argb(153, 235, 235, 245)
        private val BLUE = Color.rgb(10, 132, 255)
        private val GREEN = Color.rgb(48, 209, 88)
        private val ORANGE = Color.rgb(255, 159, 10)
        private val RED = Color.rgb(255, 105, 97)
        private var shown: MainActivity? = null

        /** El enlace con el PC se ha conectado o desconectado: si la app está delante, que lo diga. */
        fun refreshLink() {
            shown?.render()
        }
    }
}
