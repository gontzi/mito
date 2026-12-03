package es.anselmo.mito

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.webkit.ValueCallback

/** Elegir fotos o documentos para mandárselos: la isla no es una pantalla, así que abre esta un momento. */
class PickActivity : Activity() {
    companion object {
        var pending: ValueCallback<Array<Uri>>? = null
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (savedInstanceState != null) return
        val pick = Intent(Intent.ACTION_GET_CONTENT)
            .addCategory(Intent.CATEGORY_OPENABLE)
            .setType("*/*")
            .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, intent.getBooleanExtra("multiple", false))
        try {
            @Suppress("DEPRECATION")
            startActivityForResult(Intent.createChooser(pick, "Mandar a Anselmo"), 1)
        } catch (_: Exception) {
            done(null)
        }
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        val uris = mutableListOf<Uri>()
        if (resultCode == RESULT_OK && data != null) {
            data.clipData?.let { clip -> for (i in 0 until clip.itemCount) uris.add(clip.getItemAt(i).uri) }
            if (uris.isEmpty()) data.data?.let { uris.add(it) }
        }
        done(if (uris.isEmpty()) null else uris.toTypedArray())
    }

    private fun done(uris: Array<Uri>?) {
        pending?.onReceiveValue(uris)
        pending = null
        finish()
    }

    override fun onDestroy() {
        // Si se cierra sin elegir nada, la página no se queda esperando.
        if (isFinishing && pending != null) done(null)
        super.onDestroy()
    }
}
