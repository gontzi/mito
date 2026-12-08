package es.anselmo.mito

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.net.URI
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Con quién habla Mito y su clave: la dirección del Worker y la clave de Mito (Anselmo) o la clave de la API (Claude),
 * cifradas con una llave del Android Keystore, que no sale del móvil; y las preferencias (sonido, respuestas
 * habladas). La página de la isla nunca ve la clave.
 */
object Store {
    private const val ALIAS = "mito-clave"
    private fun prefs(c: Context) = c.getSharedPreferences("mito", Context.MODE_PRIVATE)

    private fun key(): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (ks.getKey(ALIAS, null) as? SecretKey)?.let { return it }
        val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        gen.init(
            KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build(),
        )
        return gen.generateKey()
    }

    private fun encrypt(secret: String): String {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key())
        val enc = cipher.doFinal(secret.toByteArray(Charsets.UTF_8))
        return Base64.encodeToString(cipher.iv, Base64.NO_WRAP) + ":" + Base64.encodeToString(enc, Base64.NO_WRAP)
    }

    private fun decrypt(packed: String?): String? {
        if (packed == null) return null
        return try {
            val (iv, enc) = packed.split(":").map { Base64.decode(it, Base64.NO_WRAP) }
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, iv))
            String(cipher.doFinal(enc), Charsets.UTF_8)
        } catch (_: Exception) {
            null
        }
    }

    /** Con quién habla Mito: «anselmo» (su Worker) o «claude» (la API de Anthropic, con la clave de quien lo usa). */
    fun connector(c: Context): String = if (prefs(c).getString("connector", null) == "claude") "claude" else "anselmo"

    fun save(c: Context, url: String, token: String) {
        prefs(c).edit().putString("url", url).putString("token", encrypt(token)).putString("connector", "anselmo").apply()
    }

    fun saveClaude(c: Context, key: String) {
        prefs(c).edit().putString("claude_key", encrypt(key)).putString("connector", "claude").apply()
    }

    /** (dirección, clave) de Anselmo, o null si no hay, no se puede descifrar o Mito habla con Claude. */
    fun config(c: Context): Pair<String, String>? {
        if (connector(c) != "anselmo") return null
        val p = prefs(c)
        val url = normaliseUrl(p.getString("url", null)) ?: return null
        val token = decrypt(p.getString("token", null)) ?: return null
        return url to token
    }

    /** La clave de la API de Claude, si Mito habla con Claude. */
    fun claudeKey(c: Context): String? = if (connector(c) == "claude") decrypt(prefs(c).getString("claude_key", null)) else null

    fun hasConfig(c: Context) = config(c) != null || claudeKey(c) != null

    fun url(c: Context): String = prefs(c).getString("url", "") ?: ""

    // ── El enlace con el PC (Link.kt): quién es este móvil, con qué PC está enlazado y la llave, cifrada ──

    /** El id de este móvil para el enlace (se inventa la primera vez). */
    fun phoneId(c: Context): String = prefs(c).getString("link_me", null) ?: java.util.UUID.randomUUID().toString().also { prefs(c).edit().putString("link_me", it).apply() }

    fun saveLink(c: Context, pcId: String, pcName: String, key: ByteArray) {
        prefs(c).edit().putString("link_pc", pcId).putString("link_name", pcName).putString("link_key", encrypt(Base64.encodeToString(key, Base64.NO_WRAP))).apply()
    }

    /** (id, nombre, llave) del PC enlazado, o null. */
    fun link(c: Context): Triple<String, String, ByteArray>? {
        val p = prefs(c)
        val id = p.getString("link_pc", null) ?: return null
        val key = decrypt(p.getString("link_key", null))?.let { Base64.decode(it, Base64.NO_WRAP) } ?: return null
        return Triple(id, p.getString("link_name", null) ?: "el PC", key)
    }

    /** Si hay un PC enlazado (sin abrir su llave). */
    fun linked(c: Context) = prefs(c).getString("link_pc", null) != null

    fun forgetLink(c: Context) = prefs(c).edit().remove("link_pc").remove("link_name").remove("link_key").remove("link_host").remove("pref.link_badkey").apply()

    /** Dónde estaba el PC la última vez (para probar ahí antes de preguntar por la red). */
    fun linkHost(c: Context): String? = prefs(c).getString("link_host", null)
    fun setLinkHost(c: Context, host: String) = prefs(c).edit().putString("link_host", host).apply()

    fun flag(c: Context, name: String, default: Boolean) = prefs(c).getBoolean("pref.$name", default)
    fun setFlag(c: Context, name: String, value: Boolean) = prefs(c).edit().putBoolean("pref.$name", value).apply()

    /** Un ajuste con varias opciones (el tema de la app: «system», «dark» o «light»). */
    fun choice(c: Context, name: String, default: String) = prefs(c).getString("choice.$name", default) ?: default
    fun setChoice(c: Context, name: String, value: String) = prefs(c).edit().putString("choice.$name", value).apply()

    /** Como normaliseUrl de escritorio/lib/config.js: https, o http solo en el propio aparato; sin ruta. */
    fun normaliseUrl(raw: String?): String? {
        if (raw.isNullOrBlank()) return null
        return try {
            val u = URI(raw.trim())
            val host = u.host ?: return null
            val local = host == "localhost" || host == "127.0.0.1"
            if (u.scheme != "https" && !(u.scheme == "http" && local)) return null
            if (u.userInfo != null) return null
            "${u.scheme}://$host${if (u.port > 0) ":${u.port}" else ""}"
        } catch (_: Exception) {
            null
        }
    }
}
