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
 * La dirección del Worker y la clave de Mito (cifrada con una llave del Android Keystore, que no sale del móvil),
 * y las preferencias (sonido, respuestas habladas). La página de la isla nunca ve la clave.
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

    fun save(c: Context, url: String, token: String) {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key())
        val enc = cipher.doFinal(token.toByteArray(Charsets.UTF_8))
        val packed = Base64.encodeToString(cipher.iv, Base64.NO_WRAP) + ":" + Base64.encodeToString(enc, Base64.NO_WRAP)
        prefs(c).edit().putString("url", url).putString("token", packed).apply()
    }

    /** (dirección, clave), o null si no hay o no se puede descifrar. */
    fun config(c: Context): Pair<String, String>? {
        val p = prefs(c)
        val url = normaliseUrl(p.getString("url", null)) ?: return null
        val packed = p.getString("token", null) ?: return null
        return try {
            val (iv, enc) = packed.split(":").map { Base64.decode(it, Base64.NO_WRAP) }
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, iv))
            url to String(cipher.doFinal(enc), Charsets.UTF_8)
        } catch (_: Exception) {
            null
        }
    }

    fun url(c: Context): String = prefs(c).getString("url", "") ?: ""

    fun flag(c: Context, name: String, default: Boolean) = prefs(c).getBoolean("pref.$name", default)
    fun setFlag(c: Context, name: String, value: Boolean) = prefs(c).edit().putBoolean("pref.$name", value).apply()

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
