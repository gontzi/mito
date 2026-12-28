package es.anselmo.mito

import android.app.KeyguardManager
import android.content.BroadcastReceiver
import android.content.ClipData
import android.content.ClipDescription
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.ConnectivityManager
import android.net.LinkProperties
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PersistableBundle
import android.os.PowerManager
import android.os.SystemClock
import android.provider.Settings
import android.util.Base64
import android.util.Log
import org.json.JSONArray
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
import java.security.KeyPair
import java.security.KeyPairGenerator
import java.security.MessageDigest
import java.security.SecureRandom
import java.security.spec.ECGenParameterSpec
import java.security.spec.X509EncodedKeySpec
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicLong
import javax.crypto.Cipher
import javax.crypto.KeyAgreement
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * El enlace con el PC, por la Wi-Fi de casa (como escritorio/lib/link.js, del otro lado): el móvil le manda sus
 * notificaciones (con sus botones, para pulsarlos o contestarlas desde el PC), sus llamadas, lo que copia y si se está
 * usando; los dos se mandan archivos.
 *
 * - Encontrarlo: «MITO?» por UDP (difusión, 47821); el PC contesta quién es. Antes se prueba donde estaba la última vez.
 * - Enlazarse (una vez, desde la app): las claves públicas (ECDH P-256), el código de 6 cifras que enseñan los dos y,
 *   cuando le dan a «Enlazar» en el PC, la llave del enlace, guardada cifrada (Store).
 * - Hablar: con la Wi-Fi, se conecta solo (TCP 47820) y se queda conectado. Versión 2: en cada conexión, una clave de
 *   usar y tirar (ECDH) y, con la llave del enlace, dos llaves (una por sentido); cada línea lleva su número, que solo
 *   crece. Si se corta, vuelve a probar (cada vez más espaciado, hasta 5 minutos).
 * - Encima: lo que sabe hacer cada uno (`caps`), preguntas con respuesta (`rid` → `res`) y una cola para lo pequeño
 *   que se manda sin conexión (lo copiado, solo lo último). Los archivos, en LinkFiles.
 *
 * Lo que copia en el móvil: Android no deja leer el portapapeles a una app de fondo, así que va al PC cuando abre la
 * isla (que entonces tiene el foco), al compartir un texto con Mito o al seleccionarlo y elegir «Al PC».
 */
object Link {
    private const val PORT = 47820
    private const val DISCOVERY = 47821
    private const val VERSION = 2
    private const val PING_MS = 60_000L
    /** Lo que se espera a que el PC conteste a un «¿sigues ahí?» antes de darlo por muerto y conectarse de nuevo. */
    private const val PROBE_MS = 4_000L
    /** Lo que se espera a que el PC diga que ha enseñado un aviso, antes de enseñarlo aquí. */
    private const val NOTIF_ACK_MS = 2_500L
    private const val CLIP_MAX = 20_000
    private const val QUEUE_MS = 10 * 60_000L
    private const val QUEUE_MAX = 50
    /** Lo que busca el PC al enlazar, si aún no está esperando un móvil. */
    private const val PAIR_WAIT_MS = 120_000L
    private val CAPS = listOf("files", "presence", "reply", "call", "done", "media")

    /** La cabecera X.509 de una clave pública P-256: con los 65 bytes del punto detrás, la clave entera. */
    private val P256_HEADER = byteArrayOf(
        0x30, 0x59, 0x30, 0x13, 0x06, 0x07, 0x2a, 0x86.toByte(), 0x48, 0xce.toByte(), 0x3d, 0x02, 0x01, 0x06, 0x08, 0x2a,
        0x86.toByte(), 0x48, 0xce.toByte(), 0x3d, 0x03, 0x01, 0x07, 0x03, 0x42, 0x00,
    )

    private val io = Executors.newSingleThreadExecutor()
    private val writer = Executors.newSingleThreadExecutor()
    private val main = Handler(Looper.getMainLooper())
    private val random = SecureRandom()

    /**
     * Una conexión ya autenticada: escribe con su llave y su número, y abre lo que llega comprobando el número.
     * `write` va siempre por el hilo `writer` (o por quien espera una respuesta, fuera del principal).
     */
    private class Chan(val s: Socket, val out: OutputStream, val tx: ByteArray, val rx: ByteArray, val v2: Boolean) {
        private var txSeq = 0L
        private var rxSeq = 0L

        @Synchronized fun write(msg: JSONObject) {
            val m = if (v2) JSONObject(msg.toString()).put("seq", ++txSeq) else msg
            out.write((seal(tx, m) + "\n").toByteArray())
            out.flush()
        }

        fun open(line: String): JSONObject? {
            val m = unseal(rx, line) ?: return null
            if (v2) {
                // Cada línea con su número, uno más que la anterior: ni repetidas ni cambiadas de sitio.
                if (m.optLong("seq", -1) != rxSeq + 1) return null
                rxSeq++
                m.remove("seq")
            }
            return m
        }
    }

    private var app: Context? = null
    private var started = false
    /** Las redes Wi-Fi que hay: al cambiar de una a otra, la nueva llega antes de irse la vieja. */
    private val nets = java.util.Collections.synchronizedSet(LinkedHashSet<Network>())
    private val wifi get() = nets.isNotEmpty()
    /** Cuándo llegó lo último del PC (con el reloj que sigue contando con el móvil dormido). */
    @Volatile private var lastRx = 0L
    @Volatile private var chan: Chan? = null
    @Volatile private var connectedAt = 0L
    @Volatile private var pcCaps: Set<String> = emptySet()
    @Volatile private var retry = 0
    private var lastClipText: String? = null
    private var lastClipStamp = 0L

    /** Lo que ha dicho el PC de sí mismo: si se está usando y si quiere los avisos solo donde está. */
    @Volatile private var pcActive = false
    @Volatile private var pcRoute = true
    private var presenceSent: Boolean? = null

    private val pending = ConcurrentHashMap<Long, (JSONObject) -> Unit>()
    private val nextRid = AtomicLong(1)
    private val queue = ArrayDeque<Pair<JSONObject, Long>>()

    fun connected() = chan != null
    fun pcHas(cap: String) = cap in pcCaps

    /**
     * ¿Está con el PC? Con el PC en uso (y «Avisos solo donde está» puesto allí) y este móvil sin usar (pantalla
     * apagada o bloqueado): la isla no se estira ni se enciende la pantalla; el aviso sale en el PC.
     */
    fun atPc(c: Context) = connected() && pcRoute && pcActive && !inUse(c)

    private fun inUse(c: Context) =
        c.getSystemService(PowerManager::class.java).isInteractive && !c.getSystemService(KeyguardManager::class.java).isKeyguardLocked

    /** Con el servicio de la isla: escucha la Wi-Fi y la pantalla y, si hay PC enlazado, se conecta. */
    fun start(c: Context) {
        app = c.applicationContext
        if (started) return
        started = true
        val cm = c.getSystemService(ConnectivityManager::class.java)
        cm.registerNetworkCallback(
            NetworkRequest.Builder().addTransportType(NetworkCapabilities.TRANSPORT_WIFI).build(),
            object : ConnectivityManager.NetworkCallback() {
                override fun onAvailable(network: Network) {
                    nets.add(network)
                    retry = 0
                    // Ya conectado por otra Wi-Fi (cambia de banda o de punto de acceso): ¿sigue valiendo?
                    if (connected()) check() else soon(300)
                }

                override fun onLost(network: Network) {
                    nets.remove(network)
                    if (!wifi) close() else check()
                }
            },
        )
        // Si lo está usando o no, para el PC (los avisos salen donde está).
        val screen = object : BroadcastReceiver() {
            override fun onReceive(context: Context, intent: Intent) = presence(context)
        }
        c.applicationContext.registerReceiver(
            screen,
            IntentFilter(Intent.ACTION_SCREEN_ON).apply {
                addAction(Intent.ACTION_SCREEN_OFF)
                addAction(Intent.ACTION_USER_PRESENT)
            },
            Context.RECEIVER_NOT_EXPORTED,
        )
    }

    /**
     * Algo ha pasado (se ha encendido la pantalla, ha llegado una notificación): si no está conectado, que pruebe ya; y
     * si lo parece, que lo compruebe (dormido, el móvil no se entera de que el PC ha cortado).
     */
    fun nudge() {
        if (connected()) return check()
        val c = app ?: return
        if (!wifi || !Store.linked(c)) return
        retry = 0
        stayAwake(10_000)
        soon(0)
    }

    /** ¿Sigue ahí el PC? Si no dice nada en PROBE_MS, se corta y se vuelve a conectar enseguida. */
    private fun check() {
        val ch = chan ?: return
        val asked = SystemClock.elapsedRealtime()
        if (asked - lastRx < PROBE_MS) return
        stayAwake(PROBE_MS + 6_000)
        send(JSONObject().put("t", "ping"))
        main.postDelayed({
            if (chan !== ch || lastRx >= asked) return@postDelayed
            Log.i("Mito", "enlace: el PC no contesta; me conecto de nuevo")
            close()
            retry = 0
            soon(0)
        }, PROBE_MS)
    }

    private var lock: PowerManager.WakeLock? = null

    /** Que el móvil no se duerma a medias (conectándose, mandando un aviso): unos segundos, y se suelta solo. */
    @Synchronized private fun stayAwake(ms: Long) {
        val c = app ?: return
        val l = lock ?: c.getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "mito:enlace").apply { setReferenceCounted(false) }.also { lock = it }
        runCatching { l.acquire(ms) }
    }

    private val tryConnect = Runnable { io.execute { runCatching { connect() }.onFailure { Log.w("Mito", "enlace: ${it.message}") } } }

    private fun soon(ms: Long) {
        main.removeCallbacks(tryConnect)
        main.postDelayed(tryConnect, ms)
    }

    private fun connect() {
        val c = app ?: return
        if (connected() || !wifi) return
        val (pcId, _, linkKey) = Store.link(c) ?: return
        // Primero donde estaba y los que dicen ser ese PC; si ninguno lo dice (se reinstaló Mito allí y cambió de id),
        // los demás Mito de la red: quien tenga la llave del enlace es el PC, y los otros no pasan de saludar.
        fun tryHost(h: String): Boolean {
            if (!runCatching { session(c, h, pcId, linkKey) }.onFailure { Log.w("Mito", "enlace: con $h falla: $it") }.getOrDefault(false)) return false
            retry = 0
            Store.setLinkHost(c, h)
            return true
        }
        // Donde estaba la última vez, sin esperar a buscarlo (casi siempre sigue ahí).
        val last = Store.linkHost(c)
        if (last != null && tryHost(last)) return
        val found = discover(c)
        val same = found.filter { it.optString("id") == pcId }.map { it.optString("host") }
        val hosts = (if (same.isEmpty()) found.map { it.optString("host") } else same).distinct() - setOfNotNull(last)
        if (found.isEmpty()) Log.i("Mito", "enlace: no encuentro el PC en la red")
        for (h in hosts) if (tryHost(h)) return
        retry++
        soon(minOf(10_000L * retry, 60_000L))
    }

    /** Los PC con Mito de la red (lo que contestan a «MITO?»), con su dirección en `host`. */
    private fun discover(c: Context): List<JSONObject> {
        val found = LinkedHashMap<String, JSONObject>()
        runCatching {
            DatagramSocket().use { s ->
                s.broadcast = true
                wifiNet()?.let { n -> runCatching { n.bindSocket(s) } }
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

    private fun ecKeys(): KeyPair = KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1")) }.generateKeyPair()

    /** Los 65 bytes del punto de una clave pública P-256 (lo que se manda). */
    private fun point(kp: KeyPair) = kp.public.encoded.let { it.copyOfRange(it.size - 65, it.size) }

    private fun agree(kp: KeyPair, theirPoint: String): ByteArray {
        val theirs = KeyFactory.getInstance("EC").generatePublic(X509EncodedKeySpec(P256_HEADER + Base64.decode(theirPoint, Base64.NO_WRAP)))
        return KeyAgreement.getInstance("ECDH").run {
            init(kp.private)
            doPhase(theirs, true)
            generateSecret()
        }
    }

    private fun wifiNet(): Network? = synchronized(nets) { nets.lastOrNull() }

    /**
     * Un socket con el PC, por la Wi-Fi aunque Android prefiera ahora los datos (recién encendida, o una Wi-Fi sin
     * internet): por los datos, la dirección de casa no lleva a ningún sitio. Si no deja (una VPN), por donde vaya.
     */
    private fun dial(host: String): Socket {
        val to = InetSocketAddress(host, PORT)
        val s = Socket()
        val bound = wifiNet()?.let { n -> runCatching { n.bindSocket(s) }.isSuccess } == true
        try {
            s.connect(to, 3_000)
            return s
        } catch (e: java.io.IOException) {
            runCatching { s.close() }
            if (!bound || e is java.net.SocketTimeoutException) throw e
        }
        return Socket().apply { connect(to, 3_000) }
    }

    /** Conectarse y presentarse con la llave del enlace. Si sale bien, se queda leyendo en su hilo. */
    private fun session(c: Context, host: String, pcId: String, linkKey: ByteArray): Boolean {
        val s = dial(host)
        s.soTimeout = 8_000
        s.tcpNoDelay = true
        val input = BufferedReader(InputStreamReader(s.getInputStream(), Charsets.UTF_8))
        val o = s.getOutputStream()
        val myNonce = ByteArray(16).also { random.nextBytes(it) }
        val eph = ecKeys()
        o.write(
            (JSONObject().put("t", "hello").put("v", VERSION).put("id", Store.phoneId(c)).put("name", phoneName(c))
                .put("nonce", b64(myNonce)).put("eph", b64(point(eph))).toString() + "\n").toByteArray(),
        )
        val hello = JSONObject(input.readLine() ?: return s.closeFalse("el PC ha cortado al saludar"))
        if (hello.optString("t") == "error") {
            Log.w("Mito", "enlace: el PC dice ${hello.optString("error")}")
            // Ese PC ya no conoce este móvil (lo han olvidado allí): se olvida aquí también. Solo si es él (otro PC con
            // Mito tampoco lo conoce, y eso no dice nada); si no puede abrir su llave ahora («locked»), se reintenta.
            if (hello.optString("error") == "unknown" && hello.optString("id") == pcId) Store.forgetLink(c)
            return s.closeFalse()
        }
        if (hello.optString("t") != "hello") return s.closeFalse("el PC no saluda")
        // Lo que dice que es el PC es la llave del enlace (si no la tiene, la autenticación de abajo falla), no su id:
        // si el id ha cambiado (se reinstaló Mito allí, otras preferencias), se apunta el nuevo al conectarse.
        val newId = hello.optString("id").takeIf { it.isNotBlank() && it != pcId }
        val pcNonce = Base64.decode(hello.optString("nonce"), Base64.NO_WRAP)
        val ch = if (hello.optInt("v") >= 2 && hello.optString("eph").isNotEmpty()) {
            val base = hmac(linkKey, "mito-session-2".toByteArray() + myNonce + pcNonce + agree(eph, hello.optString("eph")))
            Chan(s, o, hmac(base, "mito-up".toByteArray()), hmac(base, "mito-down".toByteArray()), true)
        } else {
            // Un PC que ya habló la versión 2 no vuelve a la 1: si contesta así, es que alguien ha tocado el saludo.
            if (Store.flag(c, "link_v2", false)) {
                Log.w("Mito", "enlace: el PC contesta con la versión 1 y ya hablaba la 2: no me conecto")
                return s.closeFalse()
            }
            val k = hmac(linkKey, "mito-session".toByteArray() + myNonce + pcNonce)
            Chan(s, o, k, k, false)
        }
        ch.write(JSONObject().put("t", "auth").put("caps", JSONArray(CAPS)))
        val answer = input.readLine() ?: return s.closeFalse("el PC ha cortado al autenticarse (v${if (ch.v2) 2 else 1})")
        // El PC conoce este móvil pero con otra llave (se volvió a enlazar con otro PC): se cuenta en la app para que
        // se vuelvan a enlazar. Solo se enseña; no se olvida nada (un aviso sin cifrar no basta para borrar el enlace).
        if (runCatching { JSONObject(answer) }.getOrNull()?.let { it.optString("t") == "error" && it.optString("error") == "key" } == true) {
            if (!Store.flag(c, "link_badkey", false)) {
                Store.setFlag(c, "link_badkey", true)
                main.post { MainActivity.refreshLink() }
            }
            return s.closeFalse("el PC tiene otra llave: hay que volver a enlazar")
        }
        val ok = ch.open(answer)
        if (ok?.optString("t") != "auth") return s.closeFalse("la respuesta del PC no se abre (v${if (ch.v2) 2 else 1})")
        if (Store.flag(c, "link_badkey", false)) Store.setFlag(c, "link_badkey", false)
        Log.i("Mito", "enlace: conectado con el PC (versión ${if (ch.v2) 2 else 1})")
        if (newId != null) {
            Log.i("Mito", "enlace: el PC ha cambiado de id; lo apunto")
            Store.saveLink(c, newId, hello.optString("name").ifBlank { Store.link(c)?.second ?: "el PC" }, linkKey)
        }
        if (ch.v2) Store.setFlag(c, "link_v2", true)
        pcCaps = ok.optJSONArray("caps")?.let { a -> (0 until a.length()).map { a.optString(it) }.toSet() } ?: emptySet()
        s.soTimeout = 150_000
        lastRx = SystemClock.elapsedRealtime()
        chan = ch
        connectedAt = System.currentTimeMillis()
        presenceSent = null
        main.post { MainActivity.refreshLink() }
        MitoWidget.refresh(c)
        // La isla lo enseña con su animación (los dos aparatos se juntan).
        IslandService.instance?.event("linked", JSONObject().put("connected", true).put("name", Store.link(c)?.second ?: "el PC"))
        main.postDelayed(ping, PING_MS)
        Thread({ read(ch, input) }, "mito-enlace").start()
        // Lo que esperaba a que se conectara, y si lo está usando.
        val waiting = synchronized(queue) { queue.filter { System.currentTimeMillis() - it.second < QUEUE_MS }.map { it.first }.also { queue.clear() } }
        waiting.forEach { send(it) }
        presence(c)
        MediaListener.toPc()
        return true
    }

    private val ping: Runnable = Runnable {
        if (!connected()) return@Runnable
        send(JSONObject().put("t", "ping"))
        main.postDelayed(ping, PING_MS)
    }

    private fun read(ch: Chan, input: BufferedReader) {
        try {
            while (true) {
                val line = input.readLine() ?: break
                val msg = ch.open(line) ?: break
                lastRx = SystemClock.elapsedRealtime()
                dispatch(msg)
            }
        } catch (_: Exception) {
        }
        if (chan === ch) {
            close()
            if (wifi) soon(1_000)
        }
    }

    /** Lo que llega: las respuestas, aquí; los archivos, en su hilo; lo demás, en el principal. */
    private fun dispatch(msg: JSONObject) {
        val c = app ?: return
        when (msg.optString("t")) {
            "pong" -> {}
            // El PC también pregunta: con la pantalla apagada, lo que llega despierta al móvil y sus temporizadores no.
            "ping" -> {
                stayAwake(1_000)
                send(JSONObject().put("t", "pong"))
            }
            "res" -> pending.remove(msg.optLong("rid"))?.invoke(msg)
            "file", "chunk", "file-end", "file-cancel" -> LinkFiles.incoming(c, msg) { answer(msg, it) }
            else -> main.post {
                val r = runCatching { handle(c, msg) }.getOrElse { JSONObject().put("error", it.message ?: "No se ha podido.") }
                answer(msg, r)
            }
        }
    }

    /** Si era una pregunta, la respuesta (sin nada, «ok»). */
    private fun answer(msg: JSONObject, r: JSONObject?) {
        if (!msg.has("rid")) return
        val body = r ?: JSONObject().put("ok", true)
        send(JSONObject(body.toString()).put("t", "res").put("rid", msg.get("rid")))
    }

    /** Lo que manda el PC: lo que ha copiado, descartar o pulsar una notificación, contestarla, si se está usando. */
    private fun handle(c: Context, msg: JSONObject): JSONObject? {
        return when (msg.optString("t")) {
            "clip" -> {
                if (!Store.flag(c, "link_clip", true)) return null
                val text = msg.optString("text").take(CLIP_MAX).ifEmpty { return null }
                lastClipText = text
                c.getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("Mito", text))
                lastClipStamp = System.currentTimeMillis()
                IslandService.instance?.event("clip", JSONObject().put("from", "PC").put("text", text))
                null
            }
            "dismiss" -> MediaListener.notification("dismiss", msg.optString("key"))
            // Atendida en el PC (la de Windows, p. ej. el evento de Google Calendar): la misma de aquí se quita.
            "done" -> MediaListener.done(msg)
            // Lo que suena en el PC, su carátula y los controles de lo de aquí desde el PC.
            "media" -> {
                MediaListener.fromPc(msg.optJSONObject("now"))
                null
            }
            "media-art" -> {
                MediaListener.fromPcArt(if (msg.isNull("data")) null else msg.optString("data"))
                null
            }
            "media-cmd" -> MediaListener.command(msg.optString("cmd"))
            "act" -> MediaListener.notifAction(msg.optString("key"), msg.optInt("i", -1), null)
            "reply" -> MediaListener.notifAction(msg.optString("key"), msg.optInt("i", -1), msg.optString("text").take(2000).ifBlank { null } ?: return JSONObject().put("error", "Sin texto"))
            "presence" -> {
                pcActive = msg.optBoolean("active")
                pcRoute = msg.optBoolean("route", true)
                null
            }
            else -> if (msg.has("rid")) JSONObject().put("error", "Eso no lo sé hacer.") else null
        }
    }

    private fun close() {
        main.removeCallbacks(ping)
        val ch = chan
        chan = null
        pcCaps = emptySet()
        pcActive = false
        runCatching { ch?.s?.close() }
        // Las preguntas sin contestar ya no se contestarán.
        for (rid in pending.keys.toList()) pending.remove(rid)?.invoke(JSONObject().put("error", "El PC se ha desconectado."))
        app?.let { LinkFiles.dropAll(it) }
        // Sin PC, lo que sonaba allí deja de salir.
        MediaListener.fromPc(null)
        MediaListener.fromPcArt(null)
        main.post { MainActivity.refreshLink() }
        app?.let { MitoWidget.refresh(it) }
        // Solo si estaba conectado: la isla lo enseña con su animación (la línea se rompe).
        if (ch != null) IslandService.instance?.event("linked", JSONObject().put("connected", false).put("name", app?.let { Store.link(it)?.second } ?: "el PC"))
    }

    /**
     * Manda algo al PC. Sin conexión, false; con `queue`, espera (un rato) y sale al conectarse. Con `replace` además,
     * solo vale lo último de su tipo (lo copiado: el PC solo quiere lo más nuevo).
     */
    fun send(msg: JSONObject, queue: Boolean = false, replace: Boolean = false): Boolean {
        val ch = chan
        if (ch == null) {
            if (queue) synchronized(this.queue) {
                if (replace) this.queue.removeAll { it.first.optString("t") == msg.optString("t") }
                this.queue.addLast(msg to System.currentTimeMillis())
                while (this.queue.size > QUEUE_MAX) this.queue.removeFirst()
            }
            return false
        }
        writer.execute {
            try {
                ch.write(msg)
            } catch (_: Exception) {
                if (chan === ch) {
                    close()
                    if (wifi) soon(1_000)
                }
            }
        }
        return true
    }

    /** Una pregunta al PC: `done` recibe su respuesta, o `{error}` si no contesta o no está. */
    fun request(msg: JSONObject, timeoutMs: Long = 20_000, done: (JSONObject) -> Unit) {
        if (!connected()) return done(JSONObject().put("error", "El PC no está conectado."))
        val rid = nextRid.getAndIncrement()
        pending[rid] = done
        main.postDelayed({ pending.remove(rid)?.invoke(JSONObject().put("error", "El PC no contesta.")) }, timeoutMs)
        send(JSONObject(msg.toString()).put("rid", rid))
    }

    /** Lo mismo, esperando (nunca desde el hilo principal ni desde el que lee). */
    fun ask(msg: JSONObject, timeoutMs: Long = 20_000): JSONObject {
        val latch = CountDownLatch(1)
        var out: JSONObject = JSONObject().put("error", "El PC no contesta.")
        request(msg, timeoutMs) {
            out = it
            latch.countDown()
        }
        latch.await(timeoutMs + 1_000, TimeUnit.MILLISECONDS)
        return out
    }

    // ── Lo que manda el móvil ──

    /**
     * Una notificación que ha salido en la isla (la misma, ya con lo que se puede enseñar con el móvil bloqueado). Sin
     * conexión, espera en la cola y se intenta conectar ya. `missed`, si se pasa, se llama cuando el PC no la ha
     * enseñado (no contesta, o Mito está escondido allí): entonces tiene que salir aquí.
     */
    fun notif(c: Context, n: JSONObject, missed: (() -> Unit)? = null) {
        val msg = JSONObject().put("t", "notif").put("n", n)
        if (!Store.flag(c, "link_notifs", true)) {
            missed?.invoke()
            return
        }
        if (!connected()) {
            missed?.invoke()
            if (Store.linked(c)) send(msg, queue = true)
            return nudge()
        }
        stayAwake(NOTIF_ACK_MS + 1_500)
        request(msg, NOTIF_ACK_MS) { r ->
            if (r.has("error") || !r.optBoolean("shown", true)) main.post { missed?.invoke() }
            if (r.has("error")) nudge()
        }
    }

    fun gone(key: String) {
        val msg = JSONObject().put("t", "gone").put("key", key)
        if (connected()) send(msg)
        else synchronized(queue) { queue.removeAll { it.first.optString("t") == "notif" && it.first.optJSONObject("n")?.optString("key") == key } }
    }

    /** Si lo está usando (pantalla encendida y desbloqueado), cuando cambia. */
    fun presence(c: Context) {
        if (!connected()) return
        val now = inUse(c)
        if (now == presenceSent) return
        presenceSent = now
        send(JSONObject().put("t", "presence").put("active", now))
    }

    /**
     * La isla se ha abierto (y tiene el foco, así que puede leer el portapapeles): si ha copiado algo nuevo, al PC. Lo
     * copiado antes de conectarse vale si es de hace poco (lo que espera la cola); sin conexión, espera en la cola (solo
     * lo último). Lo que una app marca como privado (una contraseña) no.
     */
    fun clipFromPhone(c: Context) {
        if (!Store.flag(c, "link_clip", true) || (!connected() && !Store.linked(c))) return
        val cm = c.getSystemService(ClipboardManager::class.java)
        val d = runCatching { cm.primaryClipDescription }.getOrNull() ?: return
        val stamp = d.timestamp
        if (stamp <= lastClipStamp || (stamp < connectedAt && System.currentTimeMillis() - stamp > QUEUE_MS)) return
        lastClipStamp = stamp
        if (sensitive(d.extras)) return
        val text = runCatching { cm.primaryClip?.getItemAt(0)?.coerceToText(c)?.toString() }.getOrNull()?.take(CLIP_MAX) ?: return
        if (text.isBlank() || text == lastClipText) return
        lastClipText = text
        send(JSONObject().put("t", "clip").put("text", text), queue = true, replace = true)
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
        Store.setFlag(c, "link_v2", false)
        close()
    }

    // ── Enlazarse (desde la app) ──

    /** Para dejar de buscar el PC al enlazar (el botón «Cancelar» de la app). */
    @Volatile private var pairCancelled = false

    fun cancelPair() {
        pairCancelled = true
    }

    /**
     * Busca el PC y le presenta este móvil. Da igual qué se pulse antes: si el PC aún no está esperando (no se ha pulsado
     * «Enlazar con el móvil» allí), sigue buscando hasta PAIR_WAIT_MS. El PC, esperando, dice que sí solo. `onCode` avisa
     * de que ya ha encontrado el PC y se están enlazando. Cancelado, `onDone(false, "")`.
     */
    fun pair(c: Context, onCode: (pc: String, code: String) -> Unit, onDone: (ok: Boolean, text: String) -> Unit) {
        app = c.applicationContext
        pairCancelled = false
        io.execute {
            val done = { ok: Boolean, t: String ->
                main.post { onDone(ok, t) }
                Unit
            }
            val until = System.currentTimeMillis() + PAIR_WAIT_MS
            var waiting: String? = null
            while (true) {
                if (pairCancelled) return@execute done(false, "")
                for (pc in discover(c)) {
                    if (pairCancelled) return@execute done(false, "")
                    when (val r = pairWith(c, pc, onCode)) {
                        null -> return@execute done(true, Store.link(c)?.second ?: "el PC")
                        is PairWait -> waiting = r.text
                        is PairFail -> return@execute done(false, r.text)
                    }
                }
                if (System.currentTimeMillis() > until) {
                    return@execute done(false, waiting?.let { "El PC no está esperando: pulse «Enlazar con el móvil» en los Ajustes de Mito del PC y vuelva a probar." }
                        ?: "No encuentro el PC. Tiene que estar en la misma Wi-Fi y con «Enlazar con el móvil» pulsado en los Ajustes de Mito.")
                }
                Thread.sleep(1_000)
            }
        }
    }

    private sealed class PairResult
    /** El PC está, pero no esperando un móvil (todavía): se sigue buscando. */
    private class PairWait(val text: String) : PairResult()
    /** Ha ido mal enlazándose: se deja. */
    private class PairFail(val text: String) : PairResult()

    /** Enlazarse con un PC encontrado: null si ha ido bien. */
    private fun pairWith(c: Context, pc: JSONObject, onCode: (pc: String, code: String) -> Unit): PairResult? = try {
        Socket().use { s ->
            wifiNet()?.let { n -> runCatching { n.bindSocket(s) } }
            s.connect(InetSocketAddress(pc.optString("host"), PORT), 3_000)
            s.soTimeout = 75_000
            val input = BufferedReader(InputStreamReader(s.getInputStream(), Charsets.UTF_8))
            val kp = ecKeys()
            s.getOutputStream().write((JSONObject().put("t", "pair").put("v", VERSION).put("id", Store.phoneId(c)).put("name", phoneName(c)).put("pub", b64(point(kp))).toString() + "\n").toByteArray())
            val r = JSONObject(input.readLine() ?: return PairWait("El PC ha cortado."))
            if (r.optString("t") == "error") return PairWait(r.optString("error"))
            val secret = agree(kp, r.optString("pub"))
            val name = r.optString("name").ifBlank { "el PC" }
            main.post { onCode(name, code(secret)) }
            val lk = sha256("mito-link-key".toByteArray() + secret)
            val ok = unseal(lk, input.readLine() ?: return PairFail("No se ha enlazado."))
            if (ok?.optString("t") != "paired") return PairFail("No se ha enlazado.")
            Store.saveLink(c, r.optString("id"), name, lk)
            Store.setLinkHost(c, pc.optString("host"))
            // Un enlace nuevo empieza sin saber qué versión habla el PC.
            Store.setFlag(c, "link_v2", false)
            retry = 0
            soon(800)
            null
        }
    } catch (e: Exception) {
        // Sin conexión con ese (se ha ido de la red, otro Mito que no escucha): se sigue buscando.
        if (e is java.net.SocketTimeoutException) PairFail("No han contestado en el PC.") else PairWait(e.message ?: "sin conexión")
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

    private fun Socket.closeFalse(why: String? = null): Boolean {
        if (why != null) Log.w("Mito", "enlace: $why")
        runCatching { close() }
        return false
    }
}
