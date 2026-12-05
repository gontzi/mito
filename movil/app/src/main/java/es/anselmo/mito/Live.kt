package es.anselmo.mito

import android.app.KeyguardManager
import android.app.Notification
import android.content.Context
import android.os.BatteryManager
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import org.json.JSONArray
import org.json.JSONObject

/**
 * Las actividades en directo, como las del iPhone: lo que está pasando y dura un rato, al lado de Mito en la isla.
 * Salen de las notificaciones fijas de las demás apps:
 *
 * - **La ruta** del mapa (Maps, Waze…): la distancia al próximo giro, su flecha y por dónde.
 * - **El temporizador** (lo que le queda) y **el cronómetro** (lo que lleva), los del reloj o cualquier app que cuente.
 * - **Los pedidos y los viajes** (Glovo, Uber, Cabify…) y las *Live Updates* de Android 16: lo que dicen y su barra.
 * - **Lo que va por porcentaje** (una subida, una descarga): su barra, al final de la cola.
 *
 * Y **la carga**: al enchufarlo, unos segundos con el porcentaje y cuánto le falta.
 *
 * Van a la isla y a ningún sitio más. Con el móvil bloqueado, las secretas no salen.
 */
object Live {
    private const val CHARGE_MS = 4_500L

    /** Lo que se puede tocar: la notificación de cada una, por su clave. */
    private val sbns = LinkedHashMap<String, StatusBarNotification>()
    private val acts = LinkedHashMap<String, JSONObject>()
    private var charge: JSONObject? = null
    private var chargeUntil = 0L
    private var lastSent = ""

    /** Las apps de pedidos y viajes: sus notificaciones fijas son el pedido o el viaje en camino. */
    private val TRIPS = listOf(
        "com.ubercab", "com.ubercab.eats", "com.glovo", "com.deliveroo.orderapp", "com.justeat.app.", "com.cabify.rider",
        "ee.mtakso.client", "com.bolt.", "com.freenow.", "com.mytaxi.", "com.amazon.mShop", "com.lyft.", "com.doordash.",
        "es.correos.", "com.seur.", "com.mrw.", "com.dhl.", "com.gls.", "com.ups.", "com.vinted",
    )
    private val MAPS = listOf("com.google.android.apps.maps", "com.waze", "net.osmand", "com.citymapper.", "com.here.app.maps")

    /** Las importantes primero. */
    private val ORDER = listOf("nav", "timer", "trip", "stopwatch", "charge", "progress")

    /** Al conectar el que lee las notificaciones: las que ya había. */
    fun all(s: NotificationListenerService) {
        acts.clear()
        sbns.clear()
        runCatching { s.activeNotifications }.getOrNull()?.forEach { read(s, it) }
        push()
    }

    fun posted(s: NotificationListenerService, sbn: StatusBarNotification) {
        val had = acts.containsKey(sbn.key)
        if (read(s, sbn) || had) push()
    }

    fun removed(key: String) {
        bigIcons.remove(key)
        sbns.remove(key)
        if (acts.remove(key) != null) push()
    }

    /** Tocar «Abrir» en la isla: lo mismo que tocar su notificación. */
    fun open(s: NotificationListenerService, key: String): JSONObject = Notifs.fire(s, sbns[key])

    /** Lo ha enchufado (o desenchufado): unos segundos con la carga. */
    fun power(c: Context, level: Int, plugged: Boolean) {
        if (!plugged) {
            if (charge != null) {
                charge = null
                push()
            }
            return
        }
        val bm = c.getSystemService(BatteryManager::class.java)
        val left = runCatching { bm.computeChargeTimeRemaining() }.getOrDefault(-1L)
        charge = JSONObject()
            .put("id", "charge")
            .put("kind", "charge")
            .put("app", "Batería")
            .put("title", "")
            .put("text", "Cargando")
            .put("trail", "$level %")
            .put("progress", level / 100.0)
            .put("sub", if (left > 60_000) "Llena en ${span(left)}" else JSONObject.NULL)
        chargeUntil = System.currentTimeMillis() + CHARGE_MS
        push()
        android.os.Handler(android.os.Looper.getMainLooper()).postDelayed({
            if (System.currentTimeMillis() >= chargeUntil && charge != null) {
                charge = null
                push()
            }
        }, CHARGE_MS + 50)
    }

    /** El icono grande de cada actividad (la flecha del giro): sus píxeles y el PNG que salió. */
    private val bigIcons = HashMap<String, Pair<Int, String?>>()

    /** El icono grande en PNG, rehecho solo si sus píxeles han cambiado desde la última vez. */
    private fun bigIcon(key: String, d: android.graphics.drawable.Drawable): String? {
        val side = 64
        val b = android.graphics.Bitmap.createBitmap(side, side, android.graphics.Bitmap.Config.ARGB_8888)
        d.setBounds(0, 0, side, side)
        d.draw(android.graphics.Canvas(b))
        val px = IntArray(side * side)
        b.getPixels(px, 0, side, 0, 0, side, side)
        val hash = px.contentHashCode()
        bigIcons[key]?.let { if (it.first == hash) return it.second }
        val png = runCatching {
            val out = java.io.ByteArrayOutputStream()
            b.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, out)
            android.util.Base64.encodeToString(out.toByteArray(), android.util.Base64.NO_WRAP)
        }.getOrNull()
        bigIcons[key] = hash to png
        return png
    }

    private fun span(ms: Long): String {
        val m = (ms / 60_000).toInt()
        return if (m < 60) "$m min" else "${m / 60} h ${"%02d".format(m % 60)} min"
    }

    /** ¿Es una actividad? Si lo es, la guarda (o la pone al día) y dice true. */
    private fun read(s: NotificationListenerService, sbn: StatusBarNotification): Boolean {
        val act = runCatching { build(s, sbn) }.getOrNull()
        if (act == null) {
            sbns.remove(sbn.key)
            return acts.remove(sbn.key) != null
        }
        sbns[sbn.key] = sbn
        acts[sbn.key] = act
        return true
    }

    private fun build(s: NotificationListenerService, sbn: StatusBarNotification): JSONObject? {
        val n = sbn.notification ?: return null
        val pkg = sbn.packageName
        if (pkg == s.packageName || n.flags and Notification.FLAG_GROUP_SUMMARY != 0) return null
        if (n.category == Notification.CATEGORY_CALL) return null
        val e = n.extras
        if (e.getString(Notification.EXTRA_TEMPLATE)?.contains("MediaStyle") == true) return null
        clockTimer(s, sbn)?.let { return it }
        val ongoing = n.flags and (Notification.FLAG_ONGOING_EVENT or Notification.FLAG_FOREGROUND_SERVICE) != 0
        // Las Live Updates de Android 16 (las que la app pide «promocionar»): esas son actividades seguro.
        val promoted = n.flags and 0x40000 != 0 || e.getBoolean("android.requestPromotedOngoing", false)
        if (!ongoing && !promoted) return null
        if (n.visibility == Notification.VISIBILITY_SECRET && s.getSystemService(KeyguardManager::class.java).isKeyguardLocked) return null

        val title = e.getCharSequence(Notification.EXTRA_TITLE)?.toString()?.trim().orEmpty()
        val text = (e.getCharSequence(Notification.EXTRA_TEXT) ?: e.getCharSequence(Notification.EXTRA_BIG_TEXT))?.toString()?.trim().orEmpty()
        val sub = e.getCharSequence(Notification.EXTRA_SUB_TEXT)?.toString()?.trim().orEmpty()
        val chip = e.getCharSequence("android.shortCriticalText")?.toString()?.trim().orEmpty()
        val chrono = e.getBoolean(Notification.EXTRA_SHOW_CHRONOMETER, false)
        val down = e.getBoolean(Notification.EXTRA_CHRONOMETER_COUNT_DOWN, false)
        val max = e.getInt(Notification.EXTRA_PROGRESS_MAX, 0)
        val prog = e.getInt(Notification.EXTRA_PROGRESS, 0)
        val indeterminate = e.getBoolean(Notification.EXTRA_PROGRESS_INDETERMINATE, false)
        val progress = if (max > 0 && !indeterminate) prog.toDouble() / max else null

        val kind = when {
            n.category == Notification.CATEGORY_NAVIGATION || MAPS.any { pkg.startsWith(it) } -> "nav"
            chrono && down && n.`when` > System.currentTimeMillis() -> "timer"
            TRIPS.any { pkg.startsWith(it) } || promoted || n.category == Notification.CATEGORY_TRANSPORT -> "trip"
            chrono && !down && n.category == Notification.CATEGORY_STOPWATCH -> "stopwatch"
            chrono && !down && n.category == null && pkg.contains("clock", ignoreCase = true) -> "stopwatch"
            progress != null && n.category != Notification.CATEGORY_SERVICE -> "progress"
            else -> return null
        }
        // La navegación sin ruta (Maps solo con la ubicación compartida, por ejemplo) no tiene distancia: fuera.
        if (kind == "nav" && title.isBlank() && text.isBlank()) return null

        val app = Notifs.label(s, pkg)
        // En la ruta, la flecha del giro (el icono grande) es lo que importa; si no, el de la app.
        val big = if (kind == "nav" || kind == "trip") runCatching { n.getLargeIcon()?.loadDrawable(s)?.let { bigIcon(sbn.key, it) } }.getOrNull() else null
        val o = JSONObject()
            .put("id", sbn.key)
            .put("kind", kind)
            .put("app", app)
            .put("icon", big ?: Notifs.icon(s, pkg) ?: JSONObject.NULL)
            .put("canOpen", n.contentIntent != null)
            .put("sub", sub.ifBlank { null } ?: JSONObject.NULL)
        when (kind) {
            "nav" -> o.put("title", "").put("text", listOf(title, text).filter { it.isNotBlank() }.joinToString(" · ")).put("trail", chip.ifBlank { title.take(12) })
            "timer" -> o.put("title", title).put("text", text.ifBlank { title }).put("end", n.`when`)
            "stopwatch" -> o.put("title", title).put("text", text.ifBlank { title }).put("base", n.`when`)
            else -> o.put("title", title).put("text", text).put("trail", chip.ifBlank { progress?.let { "${(it * 100).toInt()} %" } ?: "" })
        }
        if (progress != null) o.put("progress", progress)
        return o
    }

    /**
     * Los temporizadores del Reloj de Google: no dicen nada de lo estándar (ni cronómetro ni texto: pintan su propia
     * vista), pero su clave de orden lo lleva todo: «8|↺90|RUNNING|▶22:04:19.931|Σ0:02:00|Δ0:00:00|⏳0:02:00». Cuando
     * está en marcha, `when` es cuando arrancó y ⏳ lo que quedaba entonces; en pausa, ⏳ es lo que queda.
     */
    private fun clockTimer(s: NotificationListenerService, sbn: StatusBarNotification): JSONObject? {
        if (sbn.packageName != "com.google.android.deskclock") return null
        val n = sbn.notification
        val key = n.sortKey ?: return null
        val state = Regex("""\|(RUNNING|PAUSED|EXPIRED|MISSED)\|""").find(key)?.groupValues?.get(1) ?: return null
        val left = Regex("""⏳(-?)(\d+):(\d\d):(\d\d)""").find(key)?.groupValues ?: return null
        val ms = ((left[2].toLong() * 60 + left[3].toLong()) * 60 + left[4].toLong()) * 1000 * (if (left[1] == "-") -1 else 1)
        val running = state == "RUNNING"
        val o = JSONObject()
            .put("id", sbn.key)
            .put("kind", "timer")
            .put("app", "Temporizador")
            .put("icon", Notifs.icon(s, sbn.packageName) ?: JSONObject.NULL)
            .put("canOpen", n.contentIntent != null)
            .put("title", "")
            .put("text", when (state) { "RUNNING" -> "En marcha"; "PAUSED" -> "En pausa"; else -> "¡Se acabó!" })
            .put("sub", JSONObject.NULL)
        if (running) o.put("end", n.`when` + ms) else o.put("trail", if (state == "PAUSED") clock(ms) else "0:00")
        return o
    }

    private fun clock(ms: Long): String {
        val t = (ms / 1000).coerceAtLeast(0)
        val h = t / 3600
        return if (h > 0) "%d:%02d:%02d".format(h, t % 3600 / 60, t % 60) else "%d:%02d".format(t / 60, t % 60)
    }

    fun list(): JSONArray {
        val all = acts.values.toMutableList()
        charge?.let { all.add(it) }
        val sorted = all.sortedBy { ORDER.indexOf(it.optString("kind")).let { i -> if (i < 0) 99 else i } }
        return JSONArray(sorted)
    }

    private fun push() {
        val l = list()
        val s = l.toString()
        if (s == lastSent) return
        lastSent = s
        IslandService.instance?.event("live", l)
    }

    /** La isla acaba de cargar la página: lo que haya. */
    fun resend() {
        lastSent = ""
        push()
    }
}
