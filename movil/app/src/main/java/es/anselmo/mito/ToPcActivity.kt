package es.anselmo.mito

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.provider.OpenableColumns
import android.widget.Toast
import java.io.File

/**
 * «Al PC»: lo compartido con Mito (o seleccionado y elegido en el menú) va al PC enlazado. Un texto, a su
 * portapapeles; fotos, vídeos o archivos, a sus Descargas. No se ve.
 *
 * Los archivos se copian primero aquí (la caché de la app): el permiso para leerlos se va con esta pantalla, y
 * mandarlos puede tardar. Después van solos, uno detrás de otro (LinkFiles).
 */
class ToPcActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val streams = streams(intent)
        val problem = when {
            Store.link(this) == null -> "Primero enlace el PC en la app de Mito."
            !Link.connected() -> "El PC no está conectado (¿misma Wi-Fi y Mito abierto allí?)."
            else -> null
        }
        if (problem != null) return done(problem)
        if (streams.isNotEmpty()) return files(streams)
        val text = (intent.getCharSequenceExtra(Intent.EXTRA_PROCESS_TEXT) ?: intent.getCharSequenceExtra(Intent.EXTRA_TEXT))?.toString()?.trim()
        done(
            when {
                text.isNullOrEmpty() -> "No hay nada que mandar."
                Link.sendText(this, text) -> "Mandado al PC: ya está en su portapapeles."
                else -> "No se ha podido mandar."
            },
        )
    }

    private fun done(msg: String) {
        Toast.makeText(this, msg, Toast.LENGTH_SHORT).show()
        finish()
    }

    @Suppress("DEPRECATION")
    private fun streams(i: Intent): List<Uri> = when (i.action) {
        Intent.ACTION_SEND -> listOfNotNull(i.getParcelableExtra(Intent.EXTRA_STREAM) as? Uri)
        Intent.ACTION_SEND_MULTIPLE -> i.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM).orEmpty().filterNotNull()
        else -> emptyList()
    }.take(20)

    private fun files(uris: List<Uri>) {
        Toast.makeText(this, if (uris.size == 1) "Mandando al PC…" else "Mandando ${uris.size} archivos al PC…", Toast.LENGTH_SHORT).show()
        val app = applicationContext
        val dir = File(cacheDir, "al-pc").apply { mkdirs() }
        Thread({
            val copied = uris.mapNotNull { uri ->
                runCatching {
                    val name = LinkFiles.safeName(nameOf(uri) ?: "archivo")
                    val to = File.createTempFile("al-pc-", ".parte", dir)
                    contentResolver.openInputStream(uri)!!.use { input -> to.outputStream().use { input.copyTo(it) } }
                    to to name
                }.onFailure { android.util.Log.w("Mito", "al PC: no puedo leer $uri: ${it.message}") }.getOrNull()
            }
            runOnUiThread {
                finish()
                if (copied.isEmpty()) return@runOnUiThread Toast.makeText(app, "No he podido leer lo compartido.", Toast.LENGTH_SHORT).show()
                LinkFiles.send(app, copied) { sent, err ->
                    if (err != null) Toast.makeText(app, if (sent > 0) "$sent mandados; alguno no: $err" else "No ha llegado al PC: $err", Toast.LENGTH_LONG).show()
                }
            }
        }, "mito-al-pc").start()
    }

    private fun nameOf(uri: Uri): String? =
        runCatching {
            contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c -> if (c.moveToFirst()) c.getString(0) else null }
        }.getOrNull() ?: uri.lastPathSegment
}
