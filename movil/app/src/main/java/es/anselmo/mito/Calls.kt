package es.anselmo.mito

import android.app.Notification
import android.app.Person
import android.content.Context
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant

/**
 * Las llamadas del móvil, para el PC (Link): quién llama, si suena o ya se habla, y los botones de su notificación
 * («Rechazar», «Contestar», «Colgar»), que se pulsan desde la isla del PC. Se saca de la notificación de la llamada
 * (la del Teléfono, y las de WhatsApp o Telegram, que usan la misma), sin pedir permisos de teléfono.
 */
object Calls {
    private var key: String? = null
    private var sbn: StatusBarNotification? = null
    private var told: String? = null

    private fun isCall(n: Notification) =
        n.category == Notification.CATEGORY_CALL || n.extras.getString(Notification.EXTRA_TEMPLATE)?.contains("CallStyle") == true

    /** Una notificación nueva o cambiada: si es de una llamada, se cuenta al PC y devuelve true. */
    fun posted(c: NotificationListenerService, s: StatusBarNotification): Boolean {
        val n = s.notification ?: return false
        if (!isCall(n) || s.packageName == c.packageName) return false
        val e = n.extras
        // 1 = entrante, 2 = en curso, 3 = filtrando; sin tipo, el cronómetro dice que ya se habla.
        val state = when (e.getInt(Notification.EXTRA_CALL_TYPE, 0)) {
            1, 3 -> "ringing"
            2 -> "active"
            else -> if (e.getBoolean(Notification.EXTRA_SHOW_CHRONOMETER) || n.flags and Notification.FLAG_ONGOING_EVENT != 0 && n.fullScreenIntent == null) "active" else "ringing"
        }
        @Suppress("DEPRECATION")
        val person = e.getParcelable<Person>(Notification.EXTRA_CALL_PERSON)
        val who = (person?.name ?: e.getCharSequence(Notification.EXTRA_TITLE))?.toString()?.trim()?.take(80) ?: ""
        val actions = JSONArray()
        n.actions?.forEachIndexed { i, a ->
            if (actions.length() < 3 && !a.title.isNullOrBlank() && a.actionIntent != null) actions.put(JSONObject().put("i", i).put("label", a.title.toString().take(24)))
        }
        key = s.key
        sbn = s
        val msg = JSONObject().put("t", "call").put("state", state).put("key", s.key).put("who", who)
            .put("app", Notifs.label(c, s.packageName)).put("actions", actions)
            .put("since", Instant.ofEpochMilli(if (n.`when` > 0) n.`when` else System.currentTimeMillis()).toString())
        tell(c, msg)
        return true
    }

    fun removed(c: Context, k: String) {
        if (k != key) return
        key = null
        sbn = null
        tell(c, JSONObject().put("t", "call").put("state", "none").put("key", k))
    }

    /** Al conectarse con el PC: si hay una llamada, que lo sepa. */
    private fun tell(c: Context, msg: JSONObject) {
        if (!Store.flag(c, "link_notifs", true)) return
        // Lo mismo otra vez (Android la actualiza a menudo) no se repite.
        val same = msg.toString().replace(Regex("\"since\":\"[^\"]*\""), "")
        if (same == told) return
        told = same
        Link.send(msg)
    }

    /** Pulsar uno de sus botones desde el PC. */
    fun act(s: NotificationListenerService, k: String, i: Int): JSONObject? {
        if (k != key) return null
        return Notifs.act(s, sbn, i, null)
    }
}
