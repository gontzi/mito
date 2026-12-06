package es.anselmo.mito

import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import android.util.Base64
import android.webkit.MimeTypeMap
import org.json.JSONObject
import java.io.File
import java.io.OutputStream
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.concurrent.Executors

/**
 * Los archivos del enlace con el PC (Link), a trozos de 256 KB: cada trozo es una pregunta y el otro contesta al
 * tenerlo, así que nada se llena y se puede cancelar a medias. Al final, el resumen (SHA-256) del archivo entero: si no
 * cuadra, se borra.
 *
 * - Del PC: van a Descargas/Mito (MediaStore, sin pedir permisos) y salen en la isla con «Abrir».
 * - Al PC: «Compartir → Al PC» con fotos, vídeos o lo que sea (ToPcActivity), uno detrás de otro.
 */
object LinkFiles {
    private const val CHUNK = 256 * 1024
    private const val FILE_MAX = 2L * 1024 * 1024 * 1024

    private val main = Handler(Looper.getMainLooper())
    /** Lo que llega, en orden y fuera del hilo principal. */
    private val inbox = Executors.newSingleThreadExecutor()
    /** Lo que sale (espera cada respuesta, así que va aparte). */
    private val outbox = Executors.newSingleThreadExecutor()
    private val random = SecureRandom()

    private class Incoming(val name: String, val size: Long, val uri: Uri, val out: OutputStream, val mime: String) {
        var got = 0L
        val digest: MessageDigest = MessageDigest.getInstance("SHA-256")
    }

    private val incoming = HashMap<String, Incoming>()
    /** Lo que ha llegado: fid → (uri, tipo), para abrirlo desde la isla. */
    private val received = LinkedHashMap<String, Pair<Uri, String>>()
    @Volatile private var cancelOut: String? = null

    // ── Del PC ──

    fun incoming(c: Context, msg: JSONObject, answer: (JSONObject) -> Unit) = inbox.execute {
        answer(runCatching { take(c, msg) }.getOrElse { JSONObject().put("error", it.message ?: "No se ha podido guardar.") })
    }

    private fun error(t: String) = JSONObject().put("error", t)
    private fun ok() = JSONObject().put("ok", true)

    private fun take(c: Context, msg: JSONObject): JSONObject {
        val fid = msg.optString("fid")
        when (msg.optString("t")) {
            "file" -> {
                if (!Regex("^[a-f0-9]{8,32}$").matches(fid) || incoming.containsKey(fid)) return error("Eso no vale.")
                val size = msg.optLong("size", -1)
                if (size < 0 || size > FILE_MAX) return error("Es demasiado grande (como mucho 2 GB).")
                val name = safeName(msg.optString("name"))
                val mime = mimeOf(name, msg.optString("mime"))
                val values = ContentValues().apply {
                    put(MediaStore.Downloads.DISPLAY_NAME, name)
                    put(MediaStore.Downloads.MIME_TYPE, mime)
                    put(MediaStore.Downloads.RELATIVE_PATH, "Download/Mito")
                    put(MediaStore.Downloads.IS_PENDING, 1)
                }
                val uri = c.contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values) ?: return error("No hay dónde guardarlo.")
                val out = c.contentResolver.openOutputStream(uri) ?: run {
                    c.contentResolver.delete(uri, null, null)
                    return error("No se puede guardar.")
                }
                incoming[fid] = Incoming(name, size, uri, out, mime)
                return ok()
            }
            "chunk" -> {
                val f = incoming[fid] ?: return error("Ese archivo no está llegando.")
                val data = Base64.decode(msg.optString("data"), Base64.DEFAULT)
                if (f.got + data.size > f.size) {
                    fail(c, fid)
                    return error("Ha llegado más de lo que decía.")
                }
                try {
                    f.out.write(data)
                } catch (e: Exception) {
                    fail(c, fid)
                    return error("No se puede guardar (¿sin espacio?).")
                }
                f.digest.update(data)
                f.got += data.size
                return ok()
            }
            "file-end" -> {
                val f = incoming.remove(fid) ?: return error("Ese archivo no está llegando.")
                runCatching { f.out.close() }
                val sha = f.digest.digest().joinToString("") { "%02x".format(it) }
                if (f.got != f.size || sha != msg.optString("sha256")) {
                    c.contentResolver.delete(f.uri, null, null)
                    return error("Ha llegado mal.")
                }
                c.contentResolver.update(f.uri, ContentValues().apply { put(MediaStore.Downloads.IS_PENDING, 0) }, null, null)
                synchronized(received) {
                    received[fid] = f.uri to f.mime
                    while (received.size > 30) received.remove(received.keys.first())
                }
                // En la isla, como una notificación: «Del PC», el nombre y «Abrir».
                main.post {
                    IslandService.instance?.notification(
                        JSONObject().put("key", "f:$fid").put("app", "Del PC").put("title", "").put("text", f.name)
                            .put("icon", JSONObject.NULL).put("canOpen", true),
                    )
                }
                return ok()
            }
            "file-cancel" -> {
                fail(c, fid)
                if (fid == currentOut) cancelOut = fid
                return ok()
            }
        }
        return error("Eso no vale.")
    }

    private fun fail(c: Context, fid: String) {
        val f = incoming.remove(fid) ?: return
        runCatching { f.out.close() }
        runCatching { c.contentResolver.delete(f.uri, null, null) }
    }

    /** Se ha cortado la conexión: lo que estaba a medias, fuera. */
    fun dropAll(c: Context) {
        inbox.execute { for (fid in incoming.keys.toList()) fail(c, fid) }
        currentOut?.let { cancelOut = it }
    }

    /** Abrir uno que ha llegado (desde la isla). */
    fun open(c: Context, fid: String): JSONObject {
        val (uri, mime) = synchronized(received) { received[fid] } ?: return error("Ya no lo encuentro.")
        return try {
            c.startActivity(Intent(Intent.ACTION_VIEW).setDataAndType(uri, mime).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_GRANT_READ_URI_PERMISSION))
            ok()
        } catch (_: Exception) {
            error("No hay ninguna app que lo abra.")
        }
    }

    // ── Al PC ──

    @Volatile private var currentOut: String? = null

    /**
     * Manda al PC los archivos (ya copiados aquí, en la caché de la app: [(fichero, nombre)]), uno detrás de otro, y
     * los borra al acabar. `done(cuántos, error)` en el hilo principal.
     */
    fun send(c: Context, files: List<Pair<File, String>>, done: (Int, String?) -> Unit) = outbox.execute {
        var sent = 0
        var err: String? = null
        for ((file, name) in files) {
            val r = runCatching { sendOne(file, name) }.getOrElse { it.message ?: "No se ha podido." }
            if (r == null) sent++ else err = r
            file.delete()
        }
        main.post {
            done(sent, err)
            if (sent > 0) IslandService.instance?.event(
                "clip",
                JSONObject().put("from", "móvil").put("kind", "file-sent")
                    .put("text", if (sent == 1) "${files[0].second} ya está en el PC (Descargas)" else "$sent archivos ya están en el PC (Descargas)"),
            )
        }
    }

    /** Uno: null si ha llegado; si no, por qué. */
    private fun sendOne(file: File, name: String): String? {
        if (!Link.connected()) return "El PC no está conectado."
        if (!Link.pcHas("files")) return "Mito del PC no sabe recibir archivos: actualícelo."
        val size = file.length()
        if (size > FILE_MAX) return "Es demasiado grande (como mucho 2 GB)."
        val fid = ByteArray(8).also { random.nextBytes(it) }.joinToString("") { "%02x".format(it) }
        currentOut = fid
        cancelOut = null
        try {
            var r = Link.ask(JSONObject().put("t", "file").put("fid", fid).put("name", name).put("size", size).put("mime", mimeOf(name, "")))
            if (r.has("error")) return r.optString("error")
            val digest = MessageDigest.getInstance("SHA-256")
            val buf = ByteArray(CHUNK)
            file.inputStream().use { input ->
                while (true) {
                    if (cancelOut == fid) {
                        Link.send(JSONObject().put("t", "file-cancel").put("fid", fid))
                        return "Cancelado."
                    }
                    val n = input.read(buf)
                    if (n <= 0) break
                    digest.update(buf, 0, n)
                    r = Link.ask(JSONObject().put("t", "chunk").put("fid", fid).put("data", Base64.encodeToString(buf, 0, n, Base64.NO_WRAP)), 60_000)
                    if (r.has("error")) return r.optString("error")
                }
            }
            r = Link.ask(JSONObject().put("t", "file-end").put("fid", fid).put("sha256", digest.digest().joinToString("") { "%02x".format(it) }), 60_000)
            return if (r.has("error")) r.optString("error") else null
        } finally {
            currentOut = null
        }
    }

    // ── Nombres y tipos ──

    /** Sin carpetas ni caracteres raros (lo mismo que safeName en escritorio/lib/link.js). */
    fun safeName(raw: String): String {
        var n = raw.split('/', '\\').last()
            .replace(Regex("[\\u0000-\\u001f<>:\"|?*\\u007f]"), "_")
            .replace(Regex("^[.\\s]+|[.\\s]+$"), "")
            .takeLast(120)
        if (n.isEmpty()) n = "archivo"
        return n
    }

    private fun mimeOf(name: String, given: String): String {
        val ext = name.substringAfterLast('.', "").lowercase()
        return MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext) ?: given.takeIf { Regex("^[\\w.+-]+/[\\w.+-]+$").matches(it) } ?: "application/octet-stream"
    }
}
