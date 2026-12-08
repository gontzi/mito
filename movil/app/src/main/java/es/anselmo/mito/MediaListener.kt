package es.anselmo.mito

import android.content.ComponentName
import android.graphics.Bitmap
import android.media.MediaMetadata
import android.media.session.MediaController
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
        /** Lo último que contó, para la isla si se recarga. */
        var current: JSONObject? = null
            private set
        var art: String? = null
            private set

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

    private val sessions = MediaSessionManager.OnActiveSessionsChangedListener { list -> pick(list ?: emptyList()) }

    private val callback = object : MediaController.Callback() {
        override fun onPlaybackStateChanged(state: PlaybackState?) = publish()
        override fun onMetadataChanged(metadata: MediaMetadata?) = publish()
        override fun onSessionDestroyed() {
            controller = null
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
    }

    override fun onListenerDisconnected() {
        manager?.removeOnActiveSessionsChangedListener(sessions)
        controller?.unregisterCallback(callback)
        controller = null
        instance = null
        send(null, null)
    }

    override fun onNotificationPosted(sbn: StatusBarNotification, rankingMap: RankingMap?) {
        Live.posted(this, sbn)
        // Una llamada: al PC (quién llama y sus botones); en la isla del móvil no sale (ya la enseña Android).
        if (runCatching { Calls.posted(this, sbn) }.getOrDefault(false)) return
        val ranking = rankingMap?.let { m -> Ranking().takeIf { m.getRanking(sbn.key, it) } }
        val out = runCatching { Notifs.posted(this, sbn, ranking) }
            .onFailure { android.util.Log.w("Mito", "aviso de ${sbn.packageName}: ${it.message}", it) }
            .getOrNull() ?: return
        // También al PC, si está enlazado y conectado (Link).
        Link.notif(this, out)
        // Usando el PC (y sin usar el móvil), el aviso sale allí: aquí ni se estira la isla ni se enciende la pantalla.
        if (Link.atPc(this)) return Unit.also { android.util.Log.i("Mito", "aviso: sale en el PC (está usándolo), aquí no") }
        // Mientras está la pantalla ambiente, también las que llegan con la pantalla ya encendida van a ella.
        if (out.optBoolean("ambient") || AmbientActivity.active()) AmbientActivity.show(this, out)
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

    /** El que está sonando; si ninguno, el primero (en pausa). */
    private fun pick(list: List<MediaController>) {
        val best = list.firstOrNull { it.playbackState?.state == PlaybackState.STATE_PLAYING } ?: list.firstOrNull()
        if (best?.sessionToken != controller?.sessionToken) {
            controller?.unregisterCallback(callback)
            controller = best
            best?.registerCallback(callback, main)
        }
        publish()
    }

    private fun publish() {
        val c = controller
        val meta = c?.metadata
        val title = meta?.getString(MediaMetadata.METADATA_KEY_TITLE)
        if (c == null || meta == null || title.isNullOrBlank()) return send(null, null)
        val st = c.playbackState
        val playing = st?.state == PlaybackState.STATE_PLAYING
        // La posición, en el momento en que se contó (Android la da con su hora de arranque).
        val since = if (st != null) android.os.SystemClock.elapsedRealtime() - st.lastPositionUpdateTime else 0
        val posMs = (st?.position ?: 0) + if (playing) (since * (st?.playbackSpeed ?: 1f)).toLong() else 0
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
        if (key != artKey) {
            artKey = key
            val bmp = meta.getBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART) ?: meta.getBitmap(MediaMetadata.METADATA_KEY_ART)
            newArt = bmp?.let { encode(it) }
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
            IslandService.instance?.mediaArt(newArt)
        }
        if (same && now != null) return
        current = now
        IslandService.instance?.media(now)
    }
}
