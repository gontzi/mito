package es.anselmo.mito

import android.content.Context
import android.content.Intent
import android.media.AudioFormat
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.ParcelFileDescriptor
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.util.Base64
import android.util.Log
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.util.Locale

/**
 * El conector de Claude, lo que hace Android: la isla (con el SDK de Anthropic y escritorio/lib/claude.js) arma las
 * peticiones y aquí se les pone la clave, que la página no ve nunca, y solo hacia la API de Anthropic. Además, dónde
 * se guarda la conversación (en este móvil) y la voz: escuchar (el reconocedor de Android) y hablar (su voz).
 */
object Claude {
    private const val API = "https://api.anthropic.com/"

    /** Cabeceras que pone Android, no la página. */
    private val OWN_HEADERS = setOf("x-api-key", "authorization", "host", "content-length", "connection", "accept-encoding")

    /** Una petición del SDK a la API, con la clave puesta aquí. {status, headers, text} o {error}. */
    fun request(c: Context, url: String, method: String, headersJson: String, body: String, timeoutMs: Int): JSONObject {
        val key = Store.claudeKey(c) ?: return JSONObject().put("error", "Sin clave de Claude")
        if (!url.startsWith(API) || url.contains("..")) return JSONObject().put("error", "Eso no vale.")
        if (method != "GET" && method != "POST") return JSONObject().put("error", "Eso no vale.")
        val timeout = timeoutMs.coerceIn(5_000, 200_000)
        return try {
            val conn = URL(url).openConnection() as HttpURLConnection
            conn.requestMethod = method
            conn.connectTimeout = 15_000
            conn.readTimeout = timeout
            conn.instanceFollowRedirects = false
            val headers = runCatching { JSONObject(headersJson) }.getOrElse { JSONObject() }
            for (name in headers.keys()) if (name.lowercase() !in OWN_HEADERS) conn.setRequestProperty(name, headers.optString(name))
            conn.setRequestProperty("x-api-key", key)
            if (method == "POST") {
                val bytes = body.toByteArray(Charsets.UTF_8)
                conn.doOutput = true
                conn.setFixedLengthStreamingMode(bytes.size)
                conn.outputStream.use { it.write(bytes) }
            }
            val status = conn.responseCode
            val stream = if (status >= 400) conn.errorStream else conn.inputStream
            val text = stream?.use { String(it.readBytes(), Charsets.UTF_8) } ?: ""
            val out = JSONObject()
            for ((name, values) in conn.headerFields) if (name != null && values.isNotEmpty()) out.put(name.lowercase(), values.joinToString(", "))
            conn.disconnect()
            JSONObject().put("status", status).put("headers", out).put("text", text)
        } catch (e: Exception) {
            JSONObject().put("error", e.message ?: e.javaClass.simpleName)
        }
    }

    /** Comprueba la clave sin gastar (la lista de modelos) y, si vale, la guarda. */
    fun setup(c: Context, key: String): JSONObject {
        val k = key.trim()
        if (!Regex("^sk-ant-[\\w-]{20,}$").matches(k)) return JSONObject().put("error", "Esa no parece una clave de Claude: empieza por sk-ant- (console.anthropic.com → API Keys).")
        return try {
            val conn = URL("${API}v1/models?limit=1").openConnection() as HttpURLConnection
            conn.connectTimeout = 15_000
            conn.readTimeout = 15_000
            conn.setRequestProperty("x-api-key", k)
            conn.setRequestProperty("anthropic-version", "2023-06-01")
            val status = conn.responseCode
            conn.disconnect()
            when {
                status == 401 || status == 403 -> JSONObject().put("error", "La clave de Claude no vale.")
                status !in 200..299 -> JSONObject().put("error", "Claude contesta $status")
                else -> {
                    Store.saveClaude(c, k)
                    JSONObject().put("ok", true)
                }
            }
        } catch (e: Exception) {
            JSONObject().put("error", "No llego a Claude: ${e.message ?: e.javaClass.simpleName}")
        }
    }

    // ── Dónde se guarda la conversación: una carpeta suya, con nombres sencillos ──

    private val NAME = Regex("^[\\w.-]+(/[\\w.-]+)?$")

    private fun file(c: Context, name: String): File? {
        if (!NAME.matches(name) || name.contains("..")) return null
        return File(File(c.filesDir, "claude"), name)
    }

    fun read(c: Context, name: String): String? = file(c, name)?.takeIf { it.exists() }?.readText()

    fun readB64(c: Context, name: String): String? = file(c, name)?.takeIf { it.exists() }?.let { Base64.encodeToString(it.readBytes(), Base64.NO_WRAP) }

    fun readBytes(c: Context, name: String): ByteArray? = file(c, name)?.takeIf { it.exists() }?.readBytes()

    fun write(c: Context, name: String, bytes: ByteArray) {
        val f = file(c, name) ?: return
        f.parentFile?.mkdirs()
        val tmp = File(f.path + ".tmp")
        tmp.writeBytes(bytes)
        tmp.renameTo(f)
    }

    fun remove(c: Context, name: String) {
        file(c, name)?.delete()
    }

    // ── La voz ──

    /** El reconocedor puede leer de un audio ya grabado (no del micrófono) desde Android 13. */
    fun canListen(c: Context) = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && SpeechRecognizer.isRecognitionAvailable(c)

    /** WAV de 16 kHz, un canal y 16 bits (como lo manda la isla) → lo que ha dicho, o null. En el hilo principal. */
    fun listen(c: Context, wav: ByteArray, done: (String?) -> Unit) {
        if (!canListen(c) || wav.size <= 44) return done(null)
        val main = Handler(Looper.getMainLooper())
        main.post {
            val pipe = ParcelFileDescriptor.createPipe()
            val sr = SpeechRecognizer.createSpeechRecognizer(c)
            var finished = false
            fun finish(text: String?) {
                if (finished) return
                finished = true
                runCatching { sr.destroy() }
                runCatching { pipe[0].close() }
                done(text)
            }
            sr.setRecognitionListener(object : RecognitionListener {
                override fun onResults(results: Bundle) = finish(results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull())
                override fun onError(error: Int) {
                    Log.w("Mito", "el reconocedor no entiende: $error")
                    finish(null)
                }
                override fun onReadyForSpeech(params: Bundle?) {}
                override fun onBeginningOfSpeech() {}
                override fun onRmsChanged(rmsdB: Float) {}
                override fun onBufferReceived(buffer: ByteArray?) {}
                override fun onEndOfSpeech() {}
                override fun onPartialResults(partialResults: Bundle?) {}
                override fun onEvent(eventType: Int, params: Bundle?) {}
            })
            val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
                .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                .putExtra(RecognizerIntent.EXTRA_LANGUAGE, "es-ES")
                .putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE, pipe[0])
                .putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_CHANNEL_COUNT, 1)
                .putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_ENCODING, AudioFormat.ENCODING_PCM_16BIT)
                .putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_SAMPLING_RATE, 16_000)
            sr.startListening(intent)
            // El audio, sin la cabecera del WAV, por la tubería; al cerrarla, el reconocedor sabe que se acabó.
            Thread {
                runCatching { ParcelFileDescriptor.AutoCloseOutputStream(pipe[1]).use { it.write(wav, 44, wav.size - 44) } }
            }.start()
            main.postDelayed({ finish(null) }, 30_000)
        }
    }

    private var tts: TextToSpeech? = null
    private var ttsReady = false
    private val waiting = mutableListOf<() -> Unit>()

    /** Dice el texto con la voz de Android (en español) y lo deja en un WAV → base64, o null. */
    fun speak(c: Context, text: String, done: (String?) -> Unit) {
        val main = Handler(Looper.getMainLooper())
        main.post {
            val go = {
                val engine = tts
                if (engine == null || !ttsReady) done(null)
                else {
                    val out = File(c.cacheDir, "mito-voz-${System.nanoTime()}.wav")
                    val id = out.name
                    engine.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                        override fun onStart(utteranceId: String?) {}
                        override fun onDone(utteranceId: String?) {
                            if (utteranceId != id) return
                            val b64 = runCatching { Base64.encodeToString(out.readBytes(), Base64.NO_WRAP) }.getOrNull()
                            out.delete()
                            done(b64)
                        }
                        @Deprecated("Deprecated in Java")
                        override fun onError(utteranceId: String?) {
                            if (utteranceId != id) return
                            out.delete()
                            done(null)
                        }
                    })
                    if (engine.synthesizeToFile(text.take(3000), null, out, id) != TextToSpeech.SUCCESS) done(null)
                }
            }
            when {
                tts != null && ttsReady -> go()
                tts != null -> waiting += go
                else -> {
                    waiting += go
                    tts = TextToSpeech(c.applicationContext) { status ->
                        ttsReady = status == TextToSpeech.SUCCESS
                        if (ttsReady) tts?.language = Locale.forLanguageTag("es-ES")
                        val list = waiting.toList()
                        waiting.clear()
                        list.forEach { it() }
                    }
                }
            }
        }
    }
}
