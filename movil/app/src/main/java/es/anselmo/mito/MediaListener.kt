package es.anselmo.mito

import android.content.ComponentName
import android.graphics.Bitmap
import android.media.MediaMetadata
import android.media.session.MediaController
import android.media.session.MediaSession
import android.media.session.MediaSessionManager
import android.media.session.PlaybackState
import android.os.Handler
import android.os.Looper
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import android.util.Base64
import org.json.JSONObject
import java.io.ByteArrayOutputStream

/**
 * Lo que suena (Spotify, YouTube Music…): Android solo deja ver los reproductores a quien tiene permiso para leer
 * las notificaciones. Se lo cuenta a la isla con el mismo formato que en el escritorio: {title, artist, album,
 * playing, position, duration (s), updated (ms), canPrev, canNext, appName} y la carátula en base64 aparte.
 *
 * Y, con el mismo permiso, las notificaciones que avisan, para que salgan de la isla (Notifs). No se llama de otra
 * forma porque Android quitaría el permiso al cambiarle el nombre.
 */
class MediaListener : NotificationListenerService() {
    companion object {
        private var instance: MediaListener? = null
        /** Cuándo se publicó lo último que nos ha llegado (la hora de la notificación); vale aunque Android cambie el servicio. */
        private var lastPost = System.currentTimeMillis()
        /** Lo último que contó, para la isla si se recarga. */
        var current: JSONObject? = null
            private set
        var art: String? = null
            private set

        // Lo que suena en el PC (por el enlace): sale en la isla como lo de aquí, con sus controles, que se mandan al
        // PC. Si suena aquí también, la isla enseña lo de aquí (como pickMedia en escritorio/ui/text.js).
        private var pcNow: JSONObject? = null
        private var pcArt: String? = null
        private var shownJson: String? = null
        private var shownArt: String? = null
        private var shownPc = false

        /** Si lo que enseña la isla es lo del PC (sus controles van allí). */
        fun showingPc() = shownPc

        /** Lo que enseña la isla: lo de aquí o lo del PC. Solo se le cuenta si cambia (o si se ha recargado). */
        @Synchronized fun show(force: Boolean = false) {
            val here = current
            val there = pcNow
            val usePc = there != null && (here == null || (!here.optBoolean("playing") && there.optBoolean("playing")))
            shownPc = usePc
            val out = if (usePc) there else here
            val json = out?.toString()
            if (force || json != shownJson) IslandService.instance?.media(out)
            shownJson = json
            val a = if (usePc) pcArt else art
            if (force || a != shownArt) IslandService.instance?.mediaArt(a)
            shownArt = a
        }

        /** Lo que suena en el PC (o null): con la hora de aquí, y diciendo que es del PC. */
        fun fromPc(now: JSONObject?) {
            pcNow = now?.takeIf { it.optString("title").isNotBlank() }?.let { n ->
                JSONObject()
                    .put("title", n.optString("title").take(200))
                    .put("artist", n.optString("artist").take(200))
                    .put("album", n.optString("album").take(200))
                    .put("playing", n.optBoolean("playing"))
                    .put("position", n.optDouble("position", 0.0).coerceAtLeast(0.0))
                    .put("duration", n.optDouble("duration", 0.0).coerceAtLeast(0.0))
                    .put("updated", System.currentTimeMillis())
                    .put("canPrev", n.optBoolean("canPrev", true))
                    .put("canNext", n.optBoolean("canNext", true))
                    .put("app", n.optString("app").take(120))
                    .put("appName", n.optString("appName").take(60))
                    .put("from", "PC")
            }
            show()
        }

        fun fromPcArt(b64: String?) {
            pcArt = b64?.takeIf { it.isNotBlank() && it.length < 400_000 }
            show()
        }

        /**
         * Al encenderse la pantalla (y al arrancar la isla): que siga escuchando de verdad. Con las horas, Android puede
         * soltar este servicio (o dejarlo sin avisos) y no volver a ponerlo: ni música ni notificaciones, sin decir nada.
         */
        fun checkAlive(c: android.content.Context) {
            val name = ComponentName(c, MediaListener::class.java)
            val allowed = android.provider.Settings.Secure.getString(c.contentResolver, "enabled_notification_listeners")?.split(':')
                ?.any { ComponentName.unflattenFromString(it) == name } == true
            if (!allowed) return
            val me = instance
            if (me == null) {
                android.util.Log.w("Mito", "avisos: el servicio no está conectado; lo pido otra vez")
                runCatching { requestRebind(name) }
            } else me.main.post { me.catchUp() }
        }

        /** Recién conectado el PC: lo que suena aquí, por si no lo sabe. */
        fun toPc() {
            if (!Link.pcHas("media")) return
            Link.send(JSONObject().put("t", "media").put("now", current ?: JSONObject.NULL))
            Link.send(JSONObject().put("t", "media-art").put("data", art ?: JSONObject.NULL))
        }

        fun command(cmd: String): JSONObject {
            val c = instance?.controller ?: return JSONObject().put("error", "No suena nada")
            val t = c.transportControls
            when (cmd) {
                "toggle" -> if (c.playbackState?.state == PlaybackState.STATE_PLAYING) t.pause() else t.play()
                "next" -> t.skipToNext()
                "prev" -> t.skipToPrevious()
                else -> return JSONObject().put("error", "Eso no vale.")
            }
            return JSONObject().put("ok", true)
        }

        /** La isla pide abrir o quitar una notificación: «open» o «dismiss». */
        fun notification(action: String, key: String): JSONObject {
            val me = instance ?: return JSONObject().put("error", "Ya no está.")
            // Un archivo que ha llegado del PC («f:<id>»): abrirlo; descartarlo es solo dejar de verlo.
            if (key.startsWith("f:")) return if (action == "open") LinkFiles.open(me, key.removePrefix("f:")) else JSONObject().put("ok", true)
            return when (action) {
                "open" -> Notifs.open(me, key)
                "dismiss" -> Notifs.dismiss(me, key)
                else -> JSONObject().put("error", "Eso no vale.")
            }
        }

        /** Un aviso ({app, title, text}) atendido en el PC: quitar las mismas de aquí (y con ellas, de la isla). */
        fun done(other: JSONObject): JSONObject? {
            val me = instance ?: return null
            val n = Notifs.dismissSame(me, other)
            if (n > 0) android.util.Log.i("Mito", "aviso atendido en el PC: $n quitada(s) aquí")
            return null
        }

        /** El PC pulsa uno de sus botones (o la contesta, con `text`): la de una llamada o una de la isla. */
        fun notifAction(key: String, i: Int, text: String?): JSONObject {
            val me = instance ?: return JSONObject().put("error", "Ya no está.")
            if (i < 0) return JSONObject().put("error", "Eso no vale.")
            if (text == null) Calls.act(me, key, i)?.let { return it }
            return Notifs.act(me, Notifs.get(key), i, text)
        }

        /** La isla pide abrir una actividad en directo (la ruta, el pedido…): lo mismo que tocar su notificación. */
        fun live(action: String, key: String): JSONObject {
            val me = instance ?: return JSONObject().put("error", "Ya no está.")
            return if (action == "open") Live.open(me, key) else JSONObject().put("error", "Eso no vale.")
        }
    }

    private val main = Handler(Looper.getMainLooper())
    private var manager: MediaSessionManager? = null
    private var controller: MediaController? = null
    private var artKey: String? = null
    private var artDone = false
    /** Todos los reproductores que hay, cada uno con quien lo escucha: el que se pone a sonar puede no ser el elegido. */
    private val watched = HashMap<MediaSession.Token, Pair<MediaController, MediaController.Callback>>()

    private val sessions = MediaSessionManager.OnActiveSessionsChangedListener { list -> pick(list ?: emptyList()) }

    private inner class Watch(val token: MediaSession.Token) : MediaController.Callback() {
        override fun onPlaybackStateChanged(state: PlaybackState?) = choose()
        override fun onMetadataChanged(metadata: MediaMetadata?) = choose()
        override fun onSessionDestroyed() {
            watched.remove(token)
            refresh()
        }
    }

    override fun onListenerConnected() {
        instance = this
        val m = getSystemService(MediaSessionManager::class.java)
        manager = m
        val me = ComponentName(this, MediaListener::class.java)
        m.addOnActiveSessionsChangedListener(sessions, me, main)
        refresh()
        Live.all(this)
        // Las que han llegado mientras no estaba conectado.
        catchUp(connecting = true)
    }

    override fun onListenerDisconnected() {
        manager?.removeOnActiveSessionsChangedListener(sessions)
        watched.values.forEach { (c, w) -> c.unregisterCallback(w) }
        watched.clear()
        controller = null
        send(null, null)
        if (instance === this) instance = null
        android.util.Log.w("Mito", "avisos: Android ha soltado el servicio; lo pido otra vez")
        runCatching { requestRebind(ComponentName(this, MediaListener::class.java)) }
    }

    /**
     * Lo que hay ahora, comparado con lo que nos ha llegado: los reproductores otra vez y, si en la barra hay
     * notificaciones más nuevas que la última que nos contaron, es que Android ha dejado de avisar: se cuentan las de
     * hace un momento y se pide que vuelva a conectar el servicio.
     */
    private fun catchUp(connecting: Boolean = false) {
        refresh()
        val now = System.currentTimeMillis()
        val all = runCatching { activeNotifications?.toList() }.getOrNull()
        if (all == null) {
            android.util.Log.w("Mito", "avisos: el servicio no contesta; lo reconecto")
            return rebind()
        }
        Notifs.keepOnly(all.mapTo(HashSet()) { it.key })
        // Las de hace menos de dos segundos pueden estar aún de camino.
        val missed = all.filter { it.postTime > lastPost && now - it.postTime > 2_000 }.sortedBy { it.postTime }
        if (missed.isEmpty()) return
        android.util.Log.w("Mito", "avisos: ${missed.size} sin contar; las cuento")
        val ranks = runCatching { currentRanking }.getOrNull()
        missed.forEach { onNotificationPosted(it, ranks) }
        if (!connecting) rebind()
    }

    private fun rebind() {
        runCatching { requestUnbind() }
        main.postDelayed({ runCatching { requestRebind(ComponentName(this, MediaListener::class.java)) } }, 500)
    }

    override fun onNotificationPosted(sbn: StatusBarNotification, rankingMap: RankingMap?) {
        lastPost = maxOf(lastPost, sbn.postTime)
        Live.posted(this, sbn)
        // Una llamada: al PC (quién llama y sus botones); en la isla del móvil no sale (ya la enseña Android).
        if (runCatching { Calls.posted(this, sbn) }.getOrDefault(false)) return
        val ranking = rankingMap?.let { m -> Ranking().takeIf { m.getRanking(sbn.key, it) } }
        val out = runCatching { Notifs.posted(this, sbn, ranking) }
            .onFailure { android.util.Log.w("Mito", "aviso de ${sbn.packageName}: ${it.message}", it) }
            .getOrNull() ?: return
        // También al PC, si está enlazado (Link). Usando el PC (y sin usar el móvil), el aviso sale allí: aquí ni se estira
        // la isla ni se enciende la pantalla, salvo que el PC no llegue a enseñarlo.
        if (Link.atPc(this)) return Link.notif(this, out.also { android.util.Log.i("Mito", "aviso: va al PC (está usándolo)") }) {
            android.util.Log.i("Mito", "aviso: el PC no lo ha enseñado; sale aquí")
            showHere(out)
        }
        Link.notif(this, out)
        showHere(out)
    }

    private fun showHere(out: JSONObject) {
        // Mientras está la pantalla ambiente, también las que llegan con la pantalla ya encendida van a ella.
        val dark = !getSystemService(android.os.PowerManager::class.java).isInteractive
        if (dark || AmbientActivity.active()) AmbientActivity.show(this, out)
        else IslandService.instance?.notification(out)
    }

    override fun onNotificationRemoved(sbn: StatusBarNotification) {
        Live.removed(sbn.key)
        Calls.removed(this, sbn.key)
        if (Notifs.removed(sbn.key)) {
            IslandService.instance?.notificationGone(sbn.key)
            Link.gone(sbn.key)
        }
    }

    private fun refresh() {
        val m = manager ?: return
        pick(runCatching { m.getActiveSessions(ComponentName(this, MediaListener::class.java)) }.getOrDefault(emptyList()))
    }

    /** Escucha a todos los que hay (y deja de escuchar a los que se han ido). */
    private fun pick(list: List<MediaController>) {
        val now = list.associateBy { it.sessionToken }
        watched.keys.filter { it !in now }.forEach { t -> watched.remove(t)?.let { (c, w) -> c.unregisterCallback(w) } }
        for ((t, c) in now) if (t !in watched) Watch(t).let {
            c.registerCallback(it, main)
            watched[t] = c to it
        }
        order = list.map { it.sessionToken }
        choose()
    }

    private var order: List<MediaSession.Token> = emptyList()

    /**
     * El que está sonando; si suenan varios, el que ya se enseñaba; si ninguno, el que ya se enseñaba (en pausa) o el
     * primero. Android solo avisa de que la lista cambia, no de que otro de los que ya estaban se ha puesto a sonar.
     */
    private fun choose() {
        val all = order.mapNotNull { watched[it]?.first }
        val mine = controller?.let { watched[it.sessionToken]?.first }
        val sounding = all.filter { sounds(it.playbackState) && !it.metadata?.getString(MediaMetadata.METADATA_KEY_TITLE).isNullOrBlank() }
        controller = mine?.takeIf { m -> sounding.any { it === m } } ?: sounding.firstOrNull() ?: mine ?: all.firstOrNull()
        publish()
    }

    /** Sonando, o a punto (cargando, pasando de canción): si no, la animación se iría en cada cambio. */
    private fun sounds(st: PlaybackState?) = st?.state in setOf(
        PlaybackState.STATE_PLAYING, PlaybackState.STATE_BUFFERING, PlaybackState.STATE_SKIPPING_TO_NEXT,
        PlaybackState.STATE_SKIPPING_TO_PREVIOUS, PlaybackState.STATE_SKIPPING_TO_QUEUE_ITEM,
    )

    private fun publish() {
        val c = controller
        val meta = c?.metadata
        val title = meta?.getString(MediaMetadata.METADATA_KEY_TITLE)
        if (c == null || meta == null || title.isNullOrBlank()) return send(null, null)
        val st = c.playbackState
        val playing = sounds(st)
        val moving = st?.state == PlaybackState.STATE_PLAYING
        // La posición, en el momento en que se contó (Android la da con su hora de arranque).
        val since = if (st != null) android.os.SystemClock.elapsedRealtime() - st.lastPositionUpdateTime else 0
        val posMs = (st?.position ?: 0) + if (moving) (since * (st?.playbackSpeed ?: 1f)).toLong() else 0
        val actions = st?.actions ?: 0
        val label = Notifs.label(this, c.packageName)
        val now = JSONObject()
            .put("title", title)
            .put("artist", meta.getString(MediaMetadata.METADATA_KEY_ARTIST) ?: meta.getString(MediaMetadata.METADATA_KEY_ALBUM_ARTIST) ?: "")
            .put("album", meta.getString(MediaMetadata.METADATA_KEY_ALBUM) ?: "")
            .put("playing", playing)
            .put("position", posMs / 1000.0)
            .put("duration", maxOf(0L, meta.getLong(MediaMetadata.METADATA_KEY_DURATION)) / 1000.0)
            .put("updated", System.currentTimeMillis())
            .put("canPrev", actions and PlaybackState.ACTION_SKIP_TO_PREVIOUS != 0L)
            .put("canNext", actions and PlaybackState.ACTION_SKIP_TO_NEXT != 0L)
            .put("app", c.packageName)
            .put("appName", label)
        val key = "${c.packageName}|$title|${now.getString("artist")}"
        var newArt: String? = art
        // La carátula a veces llega un poco después que la canción: hasta tenerla, se vuelve a mirar.
        if (key != artKey || !artDone) {
            artKey = key
            val bmp = meta.getBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART) ?: meta.getBitmap(MediaMetadata.METADATA_KEY_ART)
            newArt = bmp?.let { encode(it) }
            artDone = newArt != null
        }
        send(now, newArt)
    }

    private fun encode(b: Bitmap): String {
        val side = 256
        val scaled = if (b.width > side || b.height > side) Bitmap.createScaledBitmap(b, side, side * b.height / maxOf(1, b.width), true) else b
        val out = ByteArrayOutputStream()
        scaled.compress(Bitmap.CompressFormat.JPEG, 85, out)
        return Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
    }

    private fun send(now: JSONObject?, newArt: String?) {
        // Lo mismo que ya contó no se repite (la hora de «updated» no cuenta).
        val same = now?.toString()?.replace(Regex("\"updated\":\\d+"), "") == current?.toString()?.replace(Regex("\"updated\":\\d+"), "")
        if (newArt != art) {
            art = newArt
            if (Link.pcHas("media")) Link.send(JSONObject().put("t", "media-art").put("data", newArt ?: JSONObject.NULL))
            show()
        }
        if (same && now != null) return
        current = now
        // También al PC, que lo enseña en su isla con sus controles.
        if (Link.pcHas("media")) Link.send(JSONObject().put("t", "media").put("now", now ?: JSONObject.NULL))
        show()
    }
}
