package es.anselmo.mito

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import android.widget.Toast

/** «Al PC»: un texto compartido con Mito (o seleccionado y elegido en el menú) va al PC enlazado. No se ve. */
class ToPcActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val text = (intent.getCharSequenceExtra(Intent.EXTRA_PROCESS_TEXT) ?: intent.getCharSequenceExtra(Intent.EXTRA_TEXT))?.toString()?.trim()
        val msg = when {
            text.isNullOrEmpty() -> "No hay texto que mandar."
            Store.link(this) == null -> "Primero enlace el PC en la app de Mito."
            !Link.connected() -> "El PC no está conectado (¿misma Wi-Fi y Mito abierto allí?)."
            Link.sendText(this, text) -> "Mandado al PC: ya está en su portapapeles."
            else -> "No se ha podido mandar."
        }
        Toast.makeText(this, msg, Toast.LENGTH_SHORT).show()
        finish()
    }
}
