package es.anselmo.mito

import android.content.ClipData
import android.content.ClipDescription
import android.content.ClipboardManager
import android.content.Context
import android.net.ConnectivityManager
import android.net.LinkProperties
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PersistableBundle
import android.provider.Settings
import android.util.Base64
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStream
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.Inet4Address
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Socket
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.MessageDigest
import java.security.SecureRandom
import java.security.spec.ECGenParameterSpec
import java.security.spec.X509EncodedKeySpec
import java.util.concurrent.Executors
import javax.crypto.Cipher
import javax.crypto.KeyAgreement
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * El enlace con el PC, por la Wi-Fi de casa (como escritorio/lib/link.js, del otro lado): el móvil le manda sus
 * notificaciones y lo que copia, y recibe lo que se copia en el PC.
 *
 * - Encontrarlo: «MITO?» por UDP (difusión, 47821); el PC contesta quién es. Antes se prueba donde estaba la última vez.
 * - Enlazarse (una vez, desde la app): las claves públicas (ECDH P-256), el código de 6 cifras que enseñan los dos y,
 *   cuando le dan a «Enlazar» en el PC, la llave del enlace, guardada cifrada (Store).
 * - Hablar: con la Wi-Fi, se conecta solo (TCP 47820) y se queda conectado; todo va cifrado (AES-256-GCM) con una
 *   llave nueva en cada conexión. Si se corta, vuelve a probar (cada vez más espaciado, hasta 5 minutos).
 *
 * Lo que copia en el móvil: Android no deja leer el portapapeles a una app de fondo, así que va al PC cuando abre la
 * isla (que entonces tiene el foco), al compartir un texto con Mito o al seleccionarlo y elegir «Al PC».
 */
object Link {
    private const val PORT = 47820
    private const val DISCOVERY = 47821
    private const val PING_MS = 60_000L
    private const val CLIP_MAX = 20_000

    /** La cabecera X.509 de una clave pública P-256: con los 65 bytes del punto detrás, la clave entera. */
    private val P256_HEADER = byteArrayOf(
        0x30, 0x59, 0x30, 0x13, 0x06, 0x07, 0x2a, 0x86.toByte(), 0x48, 0xce.toByte(), 0x3d, 0x02, 0x01, 0x06, 0x08, 0x2a,
        0x86.toByte(), 0x48, 0xce.toByte(), 0x3d, 0x03, 0x01, 0x07, 0x03, 0x42, 0x00,
    )

    private val io = Executors.newSingleThreadExecutor()
    private val writer = Executors.newSingleThreadExecutor()
    private val main = Handler(Looper.getMainLooper())
    private val random = SecureRandom()

    private var app: Context? = null
    private var started = false
    @Volatile private var wifi = false
    @Volatile private var socket: Socket? = null
    @Volatile private var out: OutputStream? = null
    @Volatile private var key: ByteArray? = null
    @Volatile private var connectedAt = 0L
    private var retry = 0
    private var lastClipText: String? = null
    private var lastClipStamp = 0L

    fun connected() = key != null && socket != null

    /** Con el servicio de la isla: escucha la Wi-Fi y, si hay PC enlazado, se conecta. */
    fun start(c: Context) {
        app = c.applicationContext
        if (started) return
        started = true
        val cm = c.getSystemService(ConnectivityManager::class.java)
        cm.registerNetworkCallback(
            NetworkRequest.Builder().addTransportType(NetworkCapabilities.TRANSPORT_WIFI).build(),
            object : ConnectivityManager.NetworkCallback() {
                override fun onAvailable(network: Network) {
                    wifi = true
                    retry = 0
                    soon(1_000)
                }

                override fun onLost(network: Network) {
                    wifi = false
                    close()
                }
            },
        )
    }

    /** Algo ha pasado (se ha encendido la pantalla, ha llegado una notificación): si no está conectado, que pruebe ya. */
    fun nudge() {
        if (!connected() && wifi && app?.let { Store.link(it) } != null && retry > 0) {
            retry = 0
            soon(0)
        }
    }

    private val tryConnect = Runnable { io.execute { runCatching { connect() } } }

    private fun soon(ms: Long) {
        main.removeCallbacks(tryConnect)
        main.postDelayed(tryConnect, ms)
    }

    private fun connect() {
        val c = app ?: return
        if (connected() || !wifi) return
        val (pcId, _, linkKey) = Store.link(c) ?: return
        val hosts = (listOfNotNull(Store.linkHost(c)) + discover(c).filter { it.optString("id") == pcId }.map { it.optString("host") }).distinct()
        for (h in hosts) if (runCatching { session(c, h, pcId, linkKey) }.getOrDefault(false)) {
            retry = 0
            Store.setLinkHost(c, h)
            return
        }
        retry++
        soon(minOf(20_000L * retry, 300_000L))
    }

    /** Los PC con Mito de la red (lo que contestan a «MITO?»), con su dirección en `host`. */
    private fun discover(c: Context): List<JSONObject> {
        val found = LinkedHashMap<String, JSONObject>()
        runCatching {
            DatagramSocket().use { s ->
                s.broadcast = true
                s.soTimeout = 250
                val ask = "MITO?".toByteArray()
                for (to in broadcasts(c)) runCatching { s.send(DatagramPacket(ask, ask.size, to, DISCOVERY)) }
                val until = System.currentTimeMillis() + 1_500
                val buf = ByteArray(2048)
                while (System.currentTimeMillis() < until) {
                    val p = DatagramPacket(buf, buf.size)
                    try {
                        s.receive(p)
                    } catch (_: java.net.SocketTimeoutException) {
                        continue
                    }
                    val o = runCatching { JSONObject(String(p.data, 0, p.length, Charsets.UTF_8)) }.getOrNull() ?: continue
                    if (o.optInt("mito") < 1 || o.optString("id").isBlank()) continue
                    found[o.optString("id")] = o.put("host", p.address.hostAddress)
                }
            }
        }
        return found.values.toList()
    }

    /** A dónde gritar: a toda la red de la Wi-Fi (su dirección de difusión) y, por si acaso, a 255.255.255.255. */
    private fun broadcasts(c: Context): List<InetAddress> {
        val out = mutableListOf<InetAddress>()
        val cm = c.getSystemService(ConnectivityManager::class.java)
        val lp: LinkProperties? = cm.allNetworks.firstOrNull { cm.getNetworkCapabilities(it)?.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) == true }?.let { cm.getLinkProperties(it) }
        lp?.linkAddresses?.forEach { la ->
            val a = la.address as? Inet4Address ?: return@forEach
            val ip = a.address.fold(0) { acc, b -> (acc shl 8) or (b.toInt() and 0xff) }
            val mask = if (la.prefixLength == 0) 0 else -1 shl (32 - la.prefixLength)
            val bc = ip or mask.inv()
            out.add(InetAddress.getByAddress(byteArrayOf((bc ushr 24).toByte(), (bc ushr 16).toByte(), (bc ushr 8).toByte(), bc.toByte())))
        }
        out.add(InetAddress.getByName("255.255.255.255"))
        return out
    }

    private fun phoneName(c: Context): String =
        runCatching { Settings.Global.getString(c.contentResolver, Settings.Global.DEVICE_NAME) }.getOrNull()?.takeIf { it.isNotBlank() } ?: Build.MODEL

    /** Conectarse y presentarse con la llave del enlace. Si sale bien, se queda leyendo en su hilo. */
    private fun session(c: Context, host: String, pcId: String, linkKey: ByteArray): Boolean {
        val s = Socket()
        s.connect(InetSocketAddress(host, PORT), 3_000)
        s.soTimeout = 8_000
        val input = BufferedReader(InputStreamReader(s.getInputStream(), Charsets.UTF_8))
        val o = s.getOutputStream()
        val myNonce = ByteArray(16).also { random.nextBytes(it) }
        o.write((JSONObject().put("t", "hello").put("v", 1).put("id", Store.phoneId(c)).put("name", phoneName(c)).put("nonce", b64(myNonce)).toString() + "\n").toByteArray())
        val hello = JSONObject(input.readLine() ?: return s.closeFalse())
        if (hello.optString("t") == "error") {
            // El PC ya no conoce este móvil (lo han olvidado allí): se olvida aquí también.
            if (hello.optString("error") == "unknown") Store.forgetLink(c)
            return s.closeFalse()
        }
        if (hello.optString("t") != "hello" || hello.optString("id") != pcId) return s.closeFalse()
        val k = hmac(linkKey, "mito-session".toByteArray() + myNonce + Base64.decode(hello.optString("nonce"), Base64.NO_WRAP))
        o.write((seal(k, JSONObject().put("t", "auth")) + "\n").toByteArray())
        val ok = unseal(k, input.readLine() ?: return s.closeFalse())
        if (ok?.optString("t") != "auth") return s.closeFalse()
        s.soTimeout = 150_000
        socket = s
        out = o
        key = k
        connectedAt = System.currentTimeMillis()
        main.post { MainActivity.refreshLink() }
        main.postDelayed(ping, PING_MS)
        Thread({ read(s, input, k) }, "mito-enlace").start()
        return true
    }

    private val ping: Runnable = Runnable {
        if (!connected()) return@Runnable
        send(JSONObject().put("t", "ping"))
        main.postDelayed(ping, PING_MS)
    }

    private fun read(s: Socket, input: BufferedReader, k: ByteArray) {
        try {
            while (true) {
                val line = input.readLine() ?: break
                val msg = unseal(k, line) ?: break
                main.post { handle(msg) }
            }
        } catch (_: Exception) {
        }
        if (socket === s) {
            close()
            if (wifi) soon(5_000)
        }
    }

    /** Lo que manda el PC: lo que ha copiado, o que descarte una notificación (la ha quitado en el PC). */
    private fun handle(msg: JSONObject) {
        val c = app ?: return
        when (msg.optString("t")) {
            "clip" -> {
                if (!Store.flag(c, "link_clip", true)) return
                val text = msg.optString("text").take(CLIP_MAX).ifEmpty { return }
                lastClipText = text
                c.getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("Mito", text))
                lastClipStamp = System.currentTimeMillis()
                IslandService.instance?.event("clip", JSONObject().put("from", "PC").put("text", text))
            }
            "dismiss" -> MediaListener.notification("dismiss", msg.optString("key"))
        }
    }

    private fun close() {
        main.removeCallbacks(ping)
        val s = socket
        socket = null
        out = null
        key = null
        runCatching { s?.close() }
        main.post { MainActivity.refreshLink() }
    }

    fun send(msg: JSONObject) {
        val k = key ?: return
        writer.execute {
            val o = out ?: return@execute
            try {
                synchronized(o) { o.write((seal(k, msg) + "\n").toByteArray()) }
            } catch (_: Exception) {
                close()
                if (wifi) soon(5_000)
            }
        }
    }

    // ── Lo que manda el móvil ──

    /** Una notificación que ha salido en la isla (la misma, ya con lo que se puede enseñar con el móvil bloqueado). */
    fun notif(c: Context, n: JSONObject) {
        if (!connected() || !Store.flag(c, "link_notifs", true)) return nudge()
        send(JSONObject().put("t", "notif").put("n", n))
    }

    fun gone(key: String) {
        if (connected()) send(JSONObject().put("t", "gone").put("key", key))
    }

    /**
     * La isla se ha abierto (y tiene el foco, así que puede leer el portapapeles): si ha copiado algo nuevo desde que se
     * conectó, al PC. Lo que una app marca como privado (una contraseña) no.
     */
    fun clipFromPhone(c: Context) {
        if (!connected() || !Store.flag(c, "link_clip", true)) return
        val cm = c.getSystemService(ClipboardManager::class.java)
        val d = runCatching { cm.primaryClipDescription }.getOrNull() ?: return
        val stamp = d.timestamp
        if (stamp <= lastClipStamp || stamp < connectedAt) return
        lastClipStamp = stamp
        if (sensitive(d.extras)) return
        val text = runCatching { cm.primaryClip?.getItemAt(0)?.coerceToText(c)?.toString() }.getOrNull()?.take(CLIP_MAX) ?: return
        if (text.isBlank() || text == lastClipText) return
        lastClipText = text
        send(JSONObject().put("t", "clip").put("text", text))
    }

    private fun sensitive(e: PersistableBundle?) = e?.getBoolean(ClipDescription.EXTRA_IS_SENSITIVE, false) == true || e?.getBoolean("android.content.extra.IS_SENSITIVE", false) == true

    /** Un texto que ha compartido con Mito o ha seleccionado («Al PC»): al PC, y dice si ha podido. */
    fun sendText(c: Context, text: String): Boolean {
        if (!connected()) return false
        lastClipText = text.take(CLIP_MAX)
        send(JSONObject().put("t", "clip").put("text", lastClipText))
        return true
    }

    fun forget(c: Context) {
        Store.forgetLink(c)
        close()
    }

    // ── Enlazarse (desde la app) ──

    /** Busca el PC, le presenta este móvil y, con el código en pantalla, espera a que digan que sí en el PC. */
    fun pair(c: Context, onCode: (pc: String, code: String) -> Unit, onDone: (ok: Boolean, text: String) -> Unit) {
        app = c.applicationContext
        io.execute {
            val done = { ok: Boolean, t: String ->
                main.post { onDone(ok, t) }
                Unit
            }
            val pc = discover(c).firstOrNull()
                ?: return@execute done(false, "No encuentro el PC. Tiene que estar en la misma Wi-Fi y con «Enlazar…» pulsado en los Ajustes de Mito (Móvil).")
            try {
                Socket().use { s ->
                    s.connect(InetSocketAddress(pc.optString("host"), PORT), 3_000)
                    s.soTimeout = 75_000
                    val input = BufferedReader(InputStreamReader(s.getInputStream(), Charsets.UTF_8))
                    val kpg = KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1")) }
                    val kp = kpg.generateKeyPair()
                    val myPub = kp.public.encoded.copyOfRange(kp.public.encoded.size - 65, kp.public.encoded.size)
                    s.getOutputStream().write((JSONObject().put("t", "pair").put("v", 1).put("id", Store.phoneId(c)).put("name", phoneName(c)).put("pub", b64(myPub)).toString() + "\n").toByteArray())
                    val r = JSONObject(input.readLine() ?: return@execute done(false, "El PC ha cortado."))
                    if (r.optString("t") == "error") return@execute done(false, r.optString("error"))
                    val theirs = KeyFactory.getInstance("EC").generatePublic(X509EncodedKeySpec(P256_HEADER + Base64.decode(r.optString("pub"), Base64.NO_WRAP)))
                    val secret = KeyAgreement.getInstance("ECDH").run {
                        init(kp.private)
                        doPhase(theirs, true)
                        generateSecret()
                    }
                    val name = r.optString("name").ifBlank { "el PC" }
                    main.post { onCode(name, code(secret)) }
                    val lk = sha256("mito-link-key".toByteArray() + secret)
                    val ok = unseal(lk, input.readLine() ?: return@execute done(false, "No se ha enlazado."))
                    if (ok?.optString("t") != "paired") return@execute done(false, "No se ha enlazado.")
                    Store.saveLink(c, r.optString("id"), name, lk)
                    Store.setLinkHost(c, pc.optString("host"))
                    retry = 0
                    soon(800)
                    done(true, name)
                }
            } catch (e: Exception) {
                done(false, if (e is java.net.SocketTimeoutException) "No han contestado en el PC." else "No se ha podido: ${e.message ?: "sin conexión"}.")
            }
        }
    }

    // ── Las cuentas (iguales en el PC: lib/link.js) ──

    fun code(secret: ByteArray): String {
        val h = sha256("mito-code".toByteArray() + secret)
        val n = ((h[0].toLong() and 0xff) shl 24) or ((h[1].toLong() and 0xff) shl 16) or ((h[2].toLong() and 0xff) shl 8) or (h[3].toLong() and 0xff)
        return "%06d".format(n % 1_000_000)
    }

    private fun sha256(b: ByteArray) = MessageDigest.getInstance("SHA-256").digest(b)

    private fun hmac(k: ByteArray, b: ByteArray) = Mac.getInstance("HmacSHA256").run {
        init(SecretKeySpec(k, "HmacSHA256"))
        doFinal(b)
    }

    private fun seal(k: ByteArray, o: JSONObject): String {
        val iv = ByteArray(12).also { random.nextBytes(it) }
        val cph = Cipher.getInstance("AES/GCM/NoPadding")
        cph.init(Cipher.ENCRYPT_MODE, SecretKeySpec(k, "AES"), GCMParameterSpec(128, iv))
        return b64(iv + cph.doFinal(o.toString().toByteArray(Charsets.UTF_8)))
    }

    private fun unseal(k: ByteArray, line: String): JSONObject? = runCatching {
        val b = Base64.decode(line.trim(), Base64.DEFAULT)
        val cph = Cipher.getInstance("AES/GCM/NoPadding")
        cph.init(Cipher.DECRYPT_MODE, SecretKeySpec(k, "AES"), GCMParameterSpec(128, b, 0, 12))
        JSONObject(String(cph.doFinal(b, 12, b.size - 12), Charsets.UTF_8))
    }.getOrNull()

    private fun b64(b: ByteArray) = Base64.encodeToString(b, Base64.NO_WRAP)

    private fun Socket.closeFalse(): Boolean {
        runCatching { close() }
        return false
    }
}
