package es.anselmo.mito

import android.Manifest
import android.app.Activity
import android.app.KeyguardManager
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Bundle

/**
 * Mito como asistente del móvil: al mantener pulsado el botón de encendido (o el gesto del asistente), Android abre
 * esta pantalla, que no se ve. Le dice a la isla que escuche, como «Hey Mito» en el PC (la conversación abierta, a
 * grabar, y al callarse se lo manda), y se va. Con el móvil bloqueado, primero pide desbloquearlo: la isla nunca se
 * abre encima de la pantalla de bloqueo.
 */
class AssistActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val island = IslandService.instance
        // Sin lo necesario, a la app, a terminarlo (la isla apagada, sin conectar o sin micrófono).
        if (island == null || Store.config(this) == null || checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            startActivity(Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            return done()
        }
        val keyguard = getSystemService(KeyguardManager::class.java)
        if (!keyguard.isKeyguardLocked) {
            island.wake()
            return done()
        }
        keyguard.requestDismissKeyguard(this, object : KeyguardManager.KeyguardDismissCallback() {
            override fun onDismissSucceeded() {
                IslandService.instance?.wake()
                done()
            }
            override fun onDismissCancelled() = done()
            override fun onDismissError() = done()
        })
    }

    private fun done() {
        finish()
        @Suppress("DEPRECATION")
        overridePendingTransition(0, 0)
    }
}
