package es.anselmo.mito

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.hardware.display.DisplayManager
import android.util.DisplayMetrics
import android.view.Display
import android.widget.RemoteViews
import kotlin.math.min
import kotlin.math.sqrt

/**
 * El widget de Mito para la pantalla de inicio: solo su cara, en la matriz de 11×11 puntos de la isla
 * (escritorio/ui/glyph.js), haciendo lo mismo que hace allí: bailando con la música, con palomitas viendo un vídeo,
 * con gafas programando, durmiendo… La isla le cuenta su cara y lo que hace (bridge.js → IslandService.mitoState).
 * Como mucho, un punto muy leve abajo a la derecha: si está conectado con el PC (lleno) o no (hueco).
 * Al tocarlo, Mito escucha, como al mantener el botón de encendido (AssistActivity). Sin tarjeta: Mito flota encima
 * del fondo de pantalla.
 *
 * Se mueve con un ViewFlipper (lo único que anima un widget sin despertar a la app): una vuelta de FRAMES vistas,
 * cada una STEP_MS, con los fotogramas de glyph.js en esos instantes; la última, con los ojos cerrados (parpadea). Las
 * vistas iguales comparten bitmap.
 */
class MitoWidget : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        // Que un widget que no quepa no tire la app (y con ella, la isla).
        runCatching { manager.updateAppWidget(ids, views(context)) }
    }

    companion object {
        private const val N = 11
        private const val FRAMES = 24
        private const val STEP_MS = 230L

        /** El cuerpo de Mito: el tupé arriba y la judía (el de glyph.js). */
        private val BODY = listOf(
            "......#....",
            "...#####...",
            "..#######..",
            ".#########.",
            ".#########.",
            "###########",
            "###########",
            "###########",
            ".#########.",
            "..#######..",
            "...#####...",
        )

        // Las piezas de la cara, como en glyph.js: celdas [fila, columna] encendidas.
        private val EYES = mapOf(
            "open" to cells(5, 3, 6, 3, 5, 7, 6, 7),
            "closed" to cells(6, 2, 6, 3, 6, 4, 6, 6, 6, 7, 6, 8),
            "happy" to cells(5, 3, 6, 2, 6, 4, 5, 7, 6, 6, 6, 8),
            "big" to cells(5, 3, 5, 4, 6, 3, 6, 4, 5, 6, 5, 7, 6, 6, 6, 7),
            "up" to cells(4, 4, 5, 4, 4, 8, 5, 8),
            "half" to cells(6, 3, 6, 7),
            "wink" to cells(5, 3, 6, 3, 6, 6, 6, 7, 6, 8),
            "glasses" to cells(5, 3, 6, 3, 5, 7, 6, 7, 4, 2, 4, 3, 4, 4, 4, 6, 4, 7, 4, 8),
        )
        private val MOUTH = mapOf(
            "smile" to cells(8, 4, 9, 5, 8, 6),
            "grin" to cells(8, 3, 9, 4, 9, 5, 9, 6, 8, 7),
            "flat" to cells(8, 4, 8, 5, 8, 6),
            "frown" to cells(9, 4, 8, 5, 9, 6),
            "dot" to cells(8, 5),
            "o" to cells(8, 5, 9, 5),
            "open" to cells(8, 4, 8, 5, 8, 6, 9, 4, 9, 5, 9, 6),
            "tongue" to cells(8, 4, 8, 5, 8, 6, 9, 6),
        )
        private val BROWS = mapOf(
            "focus" to cells(4, 2, 4, 3, 4, 7, 4, 8),
            "worried" to cells(4, 3, 3, 2, 4, 7, 3, 8),
        )

        private class Face(val eyes: String, val mouth: String, val brows: String? = null, val dim: Float = 1f, val talk: Boolean = false)

        private val FACES = mapOf(
            "idle" to Face("open", "smile"),
            "happy" to Face("happy", "grin"),
            "worried" to Face("open", "frown", "worried"),
            "sleep" to Face("closed", "dot", dim = 0.55f),
            "think" to Face("up", "flat"),
            "talk" to Face("open", "dot", talk = true),
            "sad" to Face("closed", "frown", "worried"),
            "focus" to Face("open", "flat", "focus"),
            "watch" to Face("big", "o"),
            "wink" to Face("wink", "smile"),
            "drowsy" to Face("half", "flat", dim = 0.75f),
        )
        private val RED_TOP = cells(0, 10)

        private fun cells(vararg v: Int): List<Pair<Int, Int>> = (v.indices step 2).map { v[it] to v[it + 1] }

        /** Qué fotograma toca ahora en una secuencia que se repite (step de glyph.js). */
        private fun step(now: Long, ms: Long, n: Int) = ((now / ms) % n).toInt()

        /** Lo que hace (data-act), fotograma a fotograma, como ACTS en glyph.js. */
        private class Act(
            val lit: List<Pair<Int, Int>> = emptyList(),
            val eyes: String? = null,
            val mouth: String? = null,
            val brows: String? = null,
            val red: List<Pair<Int, Int>>? = null,
            val shift: Int? = null,
            val glow: Float = 1f,
        )

        private fun act(name: String, now: Long): Act? = when (name) {
            "music" -> {
                val notes = listOf(cells(2, 9, 2, 10, 3, 10), cells(1, 9, 1, 10, 2, 10), cells(0, 9, 0, 10, 1, 10, 3, 0), cells(2, 0, 3, 0))
                Act(notes[step(now, 230, 4)], eyes = if (step(now, 920, 2) == 1) "happy" else null, mouth = "grin")
            }
            "video" -> {
                val t = step(now, 160, 20)
                val pop = if (t < 5) listOf(cells(7, 10), cells(7, 9), cells(8, 8), cells(8, 7), emptyList())[t] else emptyList()
                Act(cells(8, 10, 9, 9, 9, 10) + pop, eyes = "big", mouth = if (t in 3..5) "o" else "dot", glow = listOf(1f, 0.8f, 1.15f, 0.9f)[step(now, 340, 4)])
            }
            "game" -> Act(if (step(now, 120, 2) == 1) cells(10, 1, 10, 9) else cells(10, 2, 10, 8), mouth = "tongue", brows = "focus")
            "code" -> Act(if (step(now, 500, 2) == 1) cells(0, 8, 0, 9, 0, 10) else cells(0, 8, 0, 9), eyes = "glasses", shift = listOf(-1, 0, 1, 0)[step(now, 700, 4)])
            "work" -> Act(if (step(now, 500, 2) == 1) cells(0, 10, 1, 10) else cells(0, 10), eyes = "glasses", shift = listOf(-1, 0, 1, 0)[step(now, 700, 4)])
            "chat" -> Act(cells(0, 8 + step(now, 300, 3)))
            "call" -> Act(red = RED_TOP, mouth = if (step(now, 1400, 3) == 2) (if (step(now, 180, 2) == 1) "o" else "dot") else "smile")
            "maps" -> Act(listOf(cells(0, 9, 1, 9), cells(1, 9, 2, 9), cells(0, 9, 1, 9), cells(0, 9, 1, 9))[step(now, 200, 4)])
            "photo" -> Act(if (step(now, 400, 2) == 1) cells(0, 0, 1, 1) else cells(0, 10, 1, 9), eyes = "wink")
            "charge" -> Act(if (step(now, 450, 3) < 2) cells(0, 10, 1, 9, 1, 10, 2, 9) else emptyList())
            "tired" -> Act(listOf(cells(1, 10), cells(2, 10), cells(3, 10), cells(4, 10), emptyList())[step(now, 260, 5)], eyes = "half", glow = 0.7f)
            "rush" -> Act(red = if (step(now, 250, 2) == 1) RED_TOP else null, shift = listOf(0, -1, 0, 1)[step(now, 650, 4)], brows = "worried")
            else -> null
        }

        /** Un fotograma: qué celdas van encendidas, cuáles en rojo, la luz de la cara y la del cuerpo. */
        private data class Frame(
            val lit: Set<Int>, val red: Set<Int>, val dim: Float, val body: Float,
            /** Cómo se mueve todo Mito (nothing.css): giro en grados y desplazamiento, en partes de su tamaño. */
            val rot: Float = 0f, val dx: Float = 0f, val dy: Float = 0f,
        )

        /**
         * El movimiento de todo el dibujo, como nothing.css con el canvas de glyph.js: bailar con la música (g-dance),
         * inclinarse jugando (g-tilt), asentir en una llamada (g-nod), temblar con prisa (g-jitter), hundirse cansado.
         * Además, como los «fidget» de island.js, contento o viendo algo se menea de un lado a otro de vez en cuando y,
         * contento, da un bote. Los tiempos van en pasos de STEP_MS (230 ms: un paso de g-dance).
         */
        private fun motion(face: String, act: String, now: Long): Triple<Float, Float, Float> {
            val i = (now / STEP_MS).toInt()
            return when (act) {
                "music" -> listOf(Triple(-8f, 0f, 0f), Triple(0f, 0f, -0.09f), Triple(8f, 0f, 0f), Triple(0f, 0f, -0.09f))[i % 4]
                "game" -> Triple(if (step(now, 550, 2) == 0) -6f else 6f, 0f, 0f)
                "call" -> Triple(0f, 0f, when ((now % 3000) / 30) { in 68 until 76, in 84 until 100 -> 0.05f; else -> 0f })
                "rush" -> Triple(0f, when (i % 12) { 9 -> -0.06f; 10 -> 0.06f; 11 -> -0.04f; else -> 0f }, 0f)
                "tired" -> Triple(0f, 0f, 0.06f)
                else -> when {
                    // Se menea (g-tilt, de un lado a otro) un momento en cada vuelta.
                    (face == "happy" || face == "idle" || act == "video") && i % FRAMES in 12..15 -> Triple(if (i % 2 == 0) -6f else 6f, 0f, 0f)
                    // Contento, además, un bote (g-hop).
                    face == "happy" && i % FRAMES in 5..6 -> Triple(0f, 0f, if (i % FRAMES == 5) -0.13f else -0.06f)
                    else -> Triple(0f, 0f, 0f)
                }
            }
        }

        private fun frame(faceName: String, actName: String, now: Long, blink: Boolean): Frame {
            val face = FACES[faceName] ?: FACES.getValue("idle")
            var eyes = face.eyes
            var mouth = face.mouth
            var brows = face.brows
            var extra = emptyList<Pair<Int, Int>>()
            var red: List<Pair<Int, Int>>? = null
            var shift = 0
            var glow = 1f
            act(actName, now)?.let { a ->
                extra = a.lit
                a.eyes?.let { eyes = it }
                a.mouth?.let { mouth = it }
                a.brows?.let { brows = it }
                if (a.red != null || actName == "rush" || actName == "call") red = a.red
                a.shift?.let { shift = it }
                glow = a.glow
            }
            if (faceName == "think") {
                shift = listOf(-1, 0, 1, 0)[step(now, 600, 4)]
                extra = extra + listOf(cells(0, 8), cells(0, 8, 0, 9), cells(0, 8, 0, 9, 0, 10), emptyList())[step(now, 300, 4)]
            }
            if (faceName == "sleep") extra = extra + listOf(cells(3, 9), cells(2, 10), cells(1, 9, 0, 10), emptyList())[step(now, 700, 4)]
            if (face.talk) mouth = if (step(now, 170, 2) == 1) "o" else "dot"
            if (blink && eyes in setOf("open", "big", "up")) eyes = "half"
            val lit = EYES.getValue(eyes).map { (r, k) -> r to (k + shift).coerceIn(0, N - 1) } +
                MOUTH.getValue(mouth) + (brows?.let { BROWS[it] } ?: emptyList()) + extra
            val (rot, dx, dy) = motion(faceName, actName, now)
            return Frame(lit.map { it.first * N + it.second }.toSet(), (red ?: emptyList()).map { it.first * N + it.second }.toSet(), face.dim, glow, rot, dx, dy)
        }

        private fun prefs(c: Context) = c.getSharedPreferences("widget", Context.MODE_PRIVATE)

        /** La isla dice cómo está Mito: si ha cambiado, el widget pone esa cara. */
        fun state(c: Context, face: String, act: String) {
            val p = prefs(c)
            if (p.getString("face", "idle") == face && p.getString("act", "") == act) return
            p.edit().putString("face", face).putString("act", act).apply()
            refresh(c)
        }

        /** Vuelve a pintar los widgets que haya (ha cambiado su cara, se ha conectado o desconectado el PC…). */
        fun refresh(c: Context) {
            runCatching {
                val m = AppWidgetManager.getInstance(c)
                val ids = m.getAppWidgetIds(ComponentName(c, MitoWidget::class.java))
                if (ids.isNotEmpty()) m.updateAppWidget(ids, views(c))
            }
        }

        fun views(c: Context): RemoteViews {
            val p = prefs(c)
            val face = p.getString("face", "idle") ?: "idle"
            val act = p.getString("act", "") ?: ""
            // El punto del PC: null sin PC enlazado.
            val pc = if (Store.linked(c)) Link.connected() else null
            val frames = List(FRAMES) { frame(face, act, it * STEP_MS, blink = it == FRAMES - 1) }
            val pitch = pitch(c, frames.toSet().size)
            val cache = HashMap<Frame, Bitmap>()
            val rv = RemoteViews(c.packageName, R.layout.widget_mito)
            rv.removeAllViews(R.id.widget_mito_flip)
            for (f in frames) {
                val bmp = cache.getOrPut(f) { draw(f, pc, pitch) }
                val v = RemoteViews(c.packageName, R.layout.widget_mito_frame)
                v.setImageViewBitmap(R.id.widget_mito_art, bmp)
                rv.addView(R.id.widget_mito_flip, v)
            }
            val tap = PendingIntent.getActivity(
                c, 0,
                Intent(c, AssistActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
            )
            rv.setOnClickPendingIntent(R.id.widget_mito_root, tap)
            return rv
        }

        /** El aire alrededor, en puntos de la matriz: para que al girar y botar no se corte. */
        private const val MARGIN = 1.6f

        /**
         * Lo que mide cada punto de la matriz, en px: 30, o lo que quepa. Android no admite un widget cuyos bitmaps
         * pasen de una pantalla y media (6 bytes por píxel): en una pequeña, o con muchos fotogramas distintos, van a menos
         * tamaño.
         */
        @Suppress("DEPRECATION")
        private fun pitch(c: Context, bitmaps: Int): Float {
            val dm = DisplayMetrics()
            c.getSystemService(DisplayManager::class.java).getDisplay(Display.DEFAULT_DISPLAY).getRealMetrics(dm)
            val side = sqrt(6.0 * dm.widthPixels * dm.heightPixels * 0.8 / 4 / bitmaps)
            return min(30.0, side / (N + MARGIN * 2)).toFloat()
        }

        /** La cara en la matriz, como la pinta glyph.js: la cara en blanco, el cuerpo tenue, el rojo para lo urgente. */
        private fun draw(f: Frame, pc: Boolean?, pitch: Float): Bitmap {
            val glyph = pitch * N
            val margin = pitch * MARGIN
            val size = (glyph + margin * 2).toInt()
            val bmp = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
            val cv = Canvas(bmp)
            val paint = Paint(Paint.ANTI_ALIAS_FLAG)
            val r = pitch * 0.36f
            cv.save()
            cv.translate(margin + f.dx * glyph, margin + f.dy * glyph)
            cv.rotate(f.rot, glyph / 2, glyph / 2)
            for (y in 0 until N) for (x in 0 until N) {
                val k = y * N + x
                val (color, alpha) = when {
                    k in f.red -> Palette.RED to 1f
                    k in f.lit -> 0xFFFFFFFF.toInt() to f.dim
                    BODY[y][x] == '#' -> 0xFFFFFFFF.toInt() to 0.28f * f.dim * f.body
                    else -> continue
                }
                paint.color = color
                paint.alpha = (255 * alpha.coerceIn(0f, 1f)).toInt()
                cv.drawCircle(x * pitch + pitch / 2, y * pitch + pitch / 2, r, paint)
            }
            cv.restore()
            // El PC, muy leve, en la esquina de abajo a la derecha (fuera del cuerpo): lleno, conectado; hueco, no.
            if (pc != null) {
                paint.color = 0xFFFFFFFF.toInt()
                paint.alpha = if (pc) 90 else 60
                paint.style = if (pc) Paint.Style.FILL else Paint.Style.STROKE
                paint.strokeWidth = 2f
                cv.drawCircle(size - pitch / 2, size - pitch / 2, 5f, paint)
                paint.style = Paint.Style.FILL
            }
            return bmp
        }
    }
}
