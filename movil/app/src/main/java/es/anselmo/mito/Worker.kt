package es.anselmo.mito

import android.content.Context
import android.util.Base64
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/**
 * Las peticiones al Worker, con la clave puesta aquí. Solo rutas de /escritorio/…: la página no puede pedir otra
 * cosa. Devuelve {status, text} o, con raw y un 2xx, {status, type, b64}; si no llega, {error}; sin clave, {error, setup}.
 */
object Worker {
    fun request(c: Context, method: String, path: String, contentType: String, body: ByteArray?, raw: Boolean, timeoutMs: Int): JSONObject {
        val cfg = Store.config(c) ?: return JSONObject().put("error", "Sin configurar").put("setup", true)
        return send(cfg.first, cfg.second, method, path, contentType, body, raw, timeoutMs)
    }

    fun send(base: String, token: String, method: String, path: String, contentType: String, body: ByteArray?, raw: Boolean, timeoutMs: Int): JSONObject {
        if (!path.startsWith("/escritorio/") || path.contains("..")) return JSONObject().put("error", "Eso no vale.")
        if (method != "GET" && method != "POST") return JSONObject().put("error", "Eso no vale.")
        val timeout = timeoutMs.coerceIn(1_000, 200_000)
        return try {
            val conn = URL(base + path).openConnection() as HttpURLConnection
            conn.requestMethod = method
            conn.connectTimeout = minOf(timeout, 15_000)
            conn.readTimeout = timeout
            conn.instanceFollowRedirects = false
            conn.setRequestProperty("Authorization", "Bearer $token")
            conn.setRequestProperty("Content-Type", contentType.ifBlank { "application/json" })
            if (body != null && method == "POST") {
                conn.doOutput = true
                conn.setFixedLengthStreamingMode(body.size)
                conn.outputStream.use { it.write(body) }
            }
            val status = conn.responseCode
            val stream = if (status >= 400) conn.errorStream else conn.inputStream
            val bytes = stream?.use { it.readBytes() } ?: ByteArray(0)
            val out = JSONObject().put("status", status)
            if (raw && status in 200..299) {
                out.put("type", conn.contentType ?: "application/octet-stream").put("b64", Base64.encodeToString(bytes, Base64.NO_WRAP))
            } else out.put("text", String(bytes, Charsets.UTF_8))
            // Sin disconnect(): leído entero y cerrado el flujo, la conexión vuelve a la reserva y la siguiente petición
            // al Worker la reutiliza (sin otro saludo TLS: menos radio y menos procesador cada 20 s).
            out
        } catch (e: Exception) {
            JSONObject().put("error", e.message ?: e.javaClass.simpleName)
        }
    }

    /** Comprueba la dirección y la clave con el Worker y, si valen, las guarda. */
    fun setup(c: Context, url: String, token: String): JSONObject {
        val clean = Store.normaliseUrl(url) ?: return JSONObject().put("error", "Esa dirección no vale. Es la del Worker, empieza por https://")
        val t = token.trim()
        if (t.length < 16) return JSONObject().put("error", "Esa clave es demasiado corta.")
        val r = send(clean, t, "GET", "/escritorio/estado", "application/json", null, false, 15_000)
        if (r.has("error")) return JSONObject().put("error", r.getString("error"))
        val status = r.getInt("status")
        if (status == 403) return JSONObject().put("error", "La clave no vale. Póngala de nuevo (la del panel de Anselmo, Ajustes → Mito en el escritorio).")
        if (status !in 200..299) return JSONObject().put("error", "Anselmo contesta $status")
        Store.save(c, clean, t)
        return JSONObject().put("ok", true)
    }
}
