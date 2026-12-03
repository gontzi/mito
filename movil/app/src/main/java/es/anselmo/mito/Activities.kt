package es.anselmo.mito

/**
 * Las apps conocidas → lo que se hace con ellas, para que Mito reaccione (como escritorio/lib/activity.js en el PC).
 * Lo que no está aquí lo dice la categoría que declara la app (juego, vídeo, social, mapas, productividad).
 */
object Activities {
    private val KNOWN = listOf(
        // Vídeo (YouTube Music no: eso es música, y la música la dice lo que suena).
        "com.google.android.apps.youtube.music" to null,
        "com.google.android.youtube" to "video",
        "com.netflix." to "video",
        "tv.twitch." to "video",
        "com.amazon.avod" to "video",
        "com.disney.disneyplus" to "video",
        "com.wbd.stream" to "video",
        "com.hbo." to "video",
        "com.crunchyroll." to "video",
        "com.zhiliaoapp.musically" to "video",
        "com.ss.android.ugc." to "video",
        "org.videolan.vlc" to "video",
        "com.mxtech." to "video",
        "com.plexapp." to "video",
        "es.movistar." to "video",
        "com.atresmedia." to "video",
        "com.rtve." to "video",
        "com.filmin." to "video",
        // Chatear.
        "com.whatsapp" to "chat",
        "org.telegram." to "chat",
        "org.thunderdog.challegram" to "chat",
        "org.thoughtcrime.securesms" to "chat",
        "com.discord" to "chat",
        "com.instagram." to "chat",
        "com.facebook.orca" to "chat",
        "com.google.android.apps.messaging" to "chat",
        "com.samsung.android.messaging" to "chat",
        "com.nothing.messaging" to "chat",
        "com.Slack" to "chat",
        "com.snapchat." to "chat",
        // El mapa.
        "com.google.android.apps.maps" to "maps",
        "com.waze" to "maps",
        "net.osmand" to "maps",
        "com.citymapper." to "maps",
        "com.tranzmate" to "maps",
        // Programar.
        "com.termux" to "code",
        "com.github.android" to "code",
        // Trabajar.
        "com.google.android.apps.docs" to "work",
        "com.google.android.keep" to "work",
        "notion.id" to "work",
        "md.obsidian" to "work",
        "com.microsoft.office." to "work",
        "com.microsoft.teams" to "chat",
    )

    /** La categoría de una app conocida, o null si no se sabe por el paquete (y entonces se mira la que declara). */
    fun byPackage(pkg: String): String? {
        for ((prefix, cat) in KNOWN) if (pkg == prefix || pkg.startsWith(prefix)) return cat
        return null
    }
}
