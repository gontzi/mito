package es.anselmo.mito

import android.app.ActivityOptions
import android.app.KeyguardManager
import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Person
import android.app.RemoteInput
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import android.util.Base64
import android.util.Log
import org.json.JSONObject
import java.io.ByteArrayOutputStream

/**
 * Las notificaciones de las demás apps, para que salgan de la isla: de cada una, la app (nombre e icono), quién o
 * qué (el título) y lo que dice. Solo las que suenan o vibran (las silenciosas, las fijas, las de música o de
 * progreso, no), y ninguna con «No molestar» si no le deja pasar. Se quedan en el móvil: van a la isla y a ningún
 * sitio más (ni a Anselmo ni a Claude).
 *
 * Con el móvil bloqueado, respeta lo que diga Android de la pantalla de bloqueo: sin «contenido sensible», solo la
 * app; las secretas, nada.
 */
object Notifs {
    /** Las que están en la isla o pueden estarlo: para abrirlas o quitarlas. */
    private val live = LinkedHashMap<String, StatusBarNotification>()
    /** Lo último que contó de cada una: si se actualiza con lo mismo (o sin avisar), no sale otra vez. */
    private val told = HashMap<String, String>()
    private val icons = HashMap<String, String?>()

    private val QUIET_CATEGORIES = setOf(
        Notification.CATEGORY_TRANSPORT, Notification.CATEGORY_PROGRESS, Notification.CATEGORY_SERVICE,
        Notification.CATEGORY_SYSTEM, Notification.CATEGORY_CALL, Notification.CATEGORY_NAVIGATION,
        Notification.CATEGORY_STATUS, Notification.CATEGORY_STOPWATCH, Notification.CATEGORY_LOCATION_SHARING,
    )

    fun enabled(c: Context) = Store.flag(c, "notifs", true)

    /** Una notificación nueva → lo que enseña la isla ({key, app, title, text, icon, canOpen}), o null si no sale. */
    fun posted(s: NotificationListenerService, sbn: StatusBarNotification, ranking: NotificationListenerService.Ranking?): JSONObject? {
        val n = sbn.notification ?: return null
        if (!enabled(s) || sbn.packageName == s.packageName) return null
        // Por qué no sale (en el registro, para saber por qué una que sonó no abrió la isla).
        fun skip(why: String): JSONObject? = null.also { Log.d("Mito", "aviso de ${sbn.packageName} fuera: $why") }
        if (!sbn.isClearable || n.flags and (Notification.FLAG_ONGOING_EVENT or Notification.FLAG_FOREGROUND_SERVICE or Notification.FLAG_GROUP_SUMMARY) != 0) return skip("fija o resumen")
        if (n.category in QUIET_CATEGORIES) return skip("categoría ${n.category}")
        if (n.extras.getString(Notification.EXTRA_TEMPLATE)?.contains("MediaStyle") == true) return skip("música")
        // Las silenciosas y las que «No molestar» no deja pasar, tampoco aquí.
        if (ranking != null && ranking.importance != NotificationManager.IMPORTANCE_UNSPECIFIED && ranking.importance < NotificationManager.IMPORTANCE_DEFAULT) return skip("silenciosa (${ranking.importance})")
        if (ranking != null && !ranking.matchesInterruptionFilter()) return skip("No molestar")
        if (System.currentTimeMillis() - sbn.postTime > 60_000) return skip("vieja")

        val app = label(s, sbn.packageName)
        var (title, text) = content(n)
        if (title.isBlank() && text.isBlank()) return skip("vacía")
        val locked = s.getSystemService(KeyguardManager::class.java).isKeyguardLocked
        if (locked) {
            if (n.visibility == Notification.VISIBILITY_SECRET) return null
            val sensitive = runCatching { Settings.Secure.getInt(s.contentResolver, "lock_screen_allow_private_notifications", 0) == 1 }.getOrDefault(false)
            if (n.visibility == Notification.VISIBILITY_PRIVATE && !sensitive) {
                val pub = n.publicVersion?.let { content(it) }
                title = pub?.first ?: ""
                text = pub?.second?.ifBlank { null } ?: "Notificación nueva"
            }
        }

        // Una actualización que no avisa (o que dice lo mismo) no vuelve a salir.
        // La hora del mensaje también cuenta: dos «ok» seguidos de la misma persona son dos avisos.
        val said = "$title\n$text\n${messageTime(n)}"
        val again = told.containsKey(sbn.key)
        if (again && (told[sbn.key] == said || n.flags and Notification.FLAG_ONLY_ALERT_ONCE != 0)) {
            live[sbn.key] = sbn
            return skip("ya contada")
        }
        told[sbn.key] = said
        live.remove(sbn.key)
        live[sbn.key] = sbn
        while (live.size > 30) live.remove(live.keys.first())
        while (told.size > 200) told.remove(told.keys.first())

        return JSONObject()
            .put("key", sbn.key)
            .put("app", app)
            .put("title", if (title == app) "" else title)
            .put("text", text)
            .put("icon", icon(s, sbn.packageName) ?: JSONObject.NULL)
            .put("canOpen", n.contentIntent != null)
            // Sus botones («Responder», «Marcar como leído»…), para pulsarlos o contestar desde el PC (Link).
            .put("actions", actions(n))
            // Con la pantalla apagada, no la vería en la isla: enciende la pantalla ambiente (AmbientActivity).
            .put("ambient", !s.getSystemService(PowerManager::class.java).isInteractive)
    }

    /** Solo las que siguen en la barra: de las que se fueron sin que nos avisaran, se olvida lo contado. */
    fun keepOnly(keys: Set<String>) {
        told.keys.retainAll(keys)
        live.keys.retainAll(keys)
    }

    /** La hora del último mensaje, en las de conversación (0 en las demás). */
    @Suppress("DEPRECATION")
    private fun messageTime(n: Notification): Long =
        (n.extras.getParcelableArray(Notification.EXTRA_MESSAGES)?.lastOrNull() as? Bundle)?.getLong("time") ?: 0L

    fun removed(key: String): Boolean {
        told.remove(key)
        return live.remove(key) != null
    }

    /** Abrirla (lo mismo que tocarla en la barra). */
    fun open(s: NotificationListenerService, key: String): JSONObject = fire(s, live[key])

    /** Tocar una notificación (esta o una de Live): lanzar lo que abre. */
    fun fire(s: NotificationListenerService, sbn: StatusBarNotification?): JSONObject {
        sbn ?: return JSONObject().put("error", "Ya no está.")
        val key = sbn.key
        val intent = sbn.notification.contentIntent ?: return JSONObject().put("error", "Esa no se abre.")
        return try {
            // Desde Android 14, quien manda la notificación de otra app tiene que decir que puede abrir pantallas.
            if (Build.VERSION.SDK_INT >= 34) {
                val o = ActivityOptions.makeBasic().setPendingIntentBackgroundActivityStartMode(ActivityOptions.MODE_BACKGROUND_ACTIVITY_START_ALLOWED)
                intent.send(s, 0, null, null, null, null, o.toBundle())
            } else intent.send()
            if (sbn.notification.flags and Notification.FLAG_AUTO_CANCEL != 0) s.cancelNotification(key)
            JSONObject().put("ok", true)
        } catch (e: PendingIntent.CanceledException) {
            JSONObject().put("error", "Ya no está.")
        }
    }

    /** Sus botones, como mucho 3: [{i, label, reply}] (reply: si se contesta escribiendo). */
    private fun actions(n: Notification): org.json.JSONArray {
        val out = org.json.JSONArray()
        n.actions?.forEachIndexed { i, a ->
            if (out.length() >= 3 || a.title.isNullOrBlank() || a.actionIntent == null) return@forEachIndexed
            out.put(JSONObject().put("i", i).put("label", a.title.toString().take(24)).put("reply", a.remoteInputs?.any { it.allowFreeFormInput } == true))
        }
        return out
    }

    /** Una que está en la isla o puede estarlo (para pulsar sus botones desde el PC). */
    fun get(key: String): StatusBarNotification? = live[key]

    /**
     * Pulsar uno de sus botones; con `text`, contestarla (lo que hace Android Auto o el reloj: el texto va en la
     * respuesta del botón). Lo que pase después (mandar el mensaje, marcarlo como leído) lo hace la app.
     */
    fun act(s: NotificationListenerService, sbn: StatusBarNotification?, i: Int, text: String?): JSONObject {
        sbn ?: return JSONObject().put("error", "Ya no está.")
        val a = sbn.notification.actions?.getOrNull(i) ?: return JSONObject().put("error", "Ese botón ya no está.")
        val pi = a.actionIntent ?: return JSONObject().put("error", "Ese botón ya no está.")
        return try {
            var fill: Intent? = null
            if (text != null) {
                val inputs = a.remoteInputs?.filter { it.allowFreeFormInput }.orEmpty()
                if (inputs.isEmpty()) return JSONObject().put("error", "Esa no se contesta escribiendo.")
                fill = Intent()
                val results = android.os.Bundle()
                inputs.forEach { results.putCharSequence(it.resultKey, text) }
                RemoteInput.addResultsToIntent(a.remoteInputs, fill, results)
            }
            if (Build.VERSION.SDK_INT >= 34) {
                val o = ActivityOptions.makeBasic().setPendingIntentBackgroundActivityStartMode(ActivityOptions.MODE_BACKGROUND_ACTIVITY_START_ALLOWED)
                pi.send(s, 0, fill, null, null, null, o.toBundle())
            } else pi.send(s, 0, fill)
            JSONObject().put("ok", true)
        } catch (e: PendingIntent.CanceledException) {
            JSONObject().put("error", "Ya no está.")
        }
    }

    /** Quitarla de la barra (como deslizarla). */
    fun dismiss(s: NotificationListenerService, key: String): JSONObject {
        runCatching { s.cancelNotification(key) }
        live.remove(key)
        return JSONObject().put("ok", true)
    }

    /**
     * Quita las que son el mismo aviso que `other` ({app, title, text}, de una que se ha atendido en el PC). Al irse,
     * Android avisa (onNotificationRemoved) y se van de la isla. Devuelve cuántas.
     */
    fun dismissSame(s: NotificationListenerService, other: JSONObject): Int {
        val them = Notice(other.optString("app"), other.optString("title"), other.optString("text"))
        val same = live.values.toList().filter { sbn ->
            val app = label(s, sbn.packageName)
            val (title, text) = content(sbn.notification ?: return@filter false)
            sameNotice(Notice(app, if (title == app) "" else title, text), them)
        }
        // Solo cancelarla: la saca de `live` onNotificationRemoved, que es quien la quita de la isla (y lo cuenta al PC).
        same.forEach { runCatching { s.cancelNotification(it.key) } }
        return same.size
    }

    data class Notice(val app: String, val title: String, val text: String)

    /** Como noticeWords de escritorio/ui/text.js: sin mayúsculas, tildes, emojis ni signos. */
    fun noticeWords(s: String): String = java.text.Normalizer.normalize(s, java.text.Normalizer.Form.NFD)
        .replace(Regex("\\p{M}+"), "")
        .lowercase()
        .replace(Regex("[^\\p{L}\\p{N}]+"), " ")
        .trim()

    private val CALENDAR_APP = Regex("calendar|calendario|egutegi|agenda", RegexOption.IGNORE_CASE)

    /** Como sameNotice de escritorio/ui/text.js: mismo título y texto; en las de calendario, basta el título. */
    fun sameNotice(a: Notice, b: Notice): Boolean {
        val ta = noticeWords(a.title)
        val tb = noticeWords(b.title)
        val xa = noticeWords(a.text)
        val xb = noticeWords(b.text)
        if (ta.isEmpty() || tb.isEmpty()) return ta.isEmpty() && tb.isEmpty() && xa.length >= 3 && xa == xb
        if (ta != tb || ta.length < 2) return false
        fun calendar(n: Notice) = CALENDAR_APP.containsMatchIn(n.app) || n.text.contains("calendar.google.com", ignoreCase = true)
        return xa == xb || calendar(a) || calendar(b)
    }

    /** {título, texto}: en las de mensajes, el último (y quién lo dice, en los grupos). */
    private fun content(n: Notification): Pair<String, String> {
        val e = n.extras
        val conversation = e.getCharSequence(Notification.EXTRA_CONVERSATION_TITLE)?.toString()
        var title = conversation ?: e.getCharSequence(Notification.EXTRA_TITLE)?.toString() ?: ""
        var text = (e.getCharSequence(Notification.EXTRA_BIG_TEXT) ?: e.getCharSequence(Notification.EXTRA_TEXT))?.toString() ?: ""
        @Suppress("DEPRECATION")
        val last = e.getParcelableArray(Notification.EXTRA_MESSAGES)?.lastOrNull() as? Bundle
        if (last != null) {
            val said = last.getCharSequence("text")?.toString()
            @Suppress("DEPRECATION")
            val who = (last.getParcelable("sender_person") as? Person)?.name?.toString() ?: last.getCharSequence("sender")?.toString()
            if (!said.isNullOrBlank()) {
                text = if (conversation != null && !who.isNullOrBlank()) "$who: $said" else said
                if (title.isBlank() && !who.isNullOrBlank()) title = who
            }
        }
        return title.trim().take(120) to text.trim().take(600)
    }

    private val labels = HashMap<String, String>()

    /** El nombre de la app (guardado: no cambia, y Maps o una descarga se actualizan cada segundo). */
    fun label(c: Context, pkg: String): String = labels.getOrPut(pkg) {
        runCatching { c.packageManager.getApplicationLabel(c.packageManager.getApplicationInfo(pkg, 0)).toString() }.getOrDefault(pkg)
    }

    /** Un dibujo cualquiera (el icono de la app, la flecha del giro), pequeño, en PNG y base64. */
    fun png(d: android.graphics.drawable.Drawable, side: Int = 72): String? = runCatching {
        val b = Bitmap.createBitmap(side, side, Bitmap.Config.ARGB_8888)
        d.setBounds(0, 0, side, side)
        d.draw(Canvas(b))
        val out = ByteArrayOutputStream()
        b.compress(Bitmap.CompressFormat.PNG, 100, out)
        Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
    }.getOrNull()

    /** El icono de la app, pequeño, en PNG y base64. */
    fun icon(c: Context, pkg: String): String? = icons.getOrPut(pkg) {
        runCatching {
            val d = c.packageManager.getApplicationIcon(pkg)
            val side = 72
            val b = Bitmap.createBitmap(side, side, Bitmap.Config.ARGB_8888)
            d.setBounds(0, 0, side, side)
            d.draw(Canvas(b))
            val out = ByteArrayOutputStream()
            b.compress(Bitmap.CompressFormat.PNG, 100, out)
            Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
        }.getOrNull()
    }
}
