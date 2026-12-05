package es.anselmo.mito

import android.animation.ArgbEvaluator
import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import android.view.View
import android.view.animation.PathInterpolator

/**
 * Las piezas del aspecto Nothing de la app de ajustes: la paleta (negro, blanco, grises y el rojo de Nothing), las
 * matrices de puntos (iconos, la isla, el enlace con el PC), los puntos que esperan y el interruptor.
 * Los títulos y las cifras van en Doto (res/font/doto.ttf, SIL Open Font License 1.1: movil/licencias/Doto-OFL.txt),
 * una tipografía de puntos libre parecida a la NDot del sistema.
 */
class Palette(val dark: Boolean) {
    val bg = if (dark) Color.BLACK else 0xFFF2F2F2.toInt()
    val card = if (dark) 0xFF141414.toInt() else Color.WHITE
    val field = if (dark) 0xFF1F1F1F.toInt() else 0xFFEAEAEA.toInt()
    val line = if (dark) 0xFF262626.toInt() else 0xFFE4E4E4.toInt()
    val text = if (dark) Color.WHITE else 0xFF0A0A0A.toInt()
    val text2 = if (dark) 0xFF8C8C8C.toInt() else 0xFF6B6B6B.toInt()
    val pressed = if (dark) 0x1FFFFFFF else 0x14000000
    val switchOff = if (dark) 0xFF2E2E2E.toInt() else 0xFFD6D6D6.toInt()
    val thumbOff = if (dark) 0xFF8C8C8C.toInt() else Color.WHITE
    val red = RED

    companion object {
        /** El rojo de Nothing. */
        const val RED = 0xFFD71921.toInt()
    }
}

/** La curva de todas las animaciones: arranca decidida y se posa suave. */
val EASE = PathInterpolator(0.2f, 0f, 0f, 1f)

private fun Context.px(v: Float) = v * resources.displayMetrics.density

/**
 * Una matriz de puntos: cada fila una cadena; «#» encendido, «r» rojo, «.» apagado (se ve poco) y « » nada.
 * Al ponerse aparece de izquierda a derecha si se pide (reveal).
 */
class Dots(c: Context, rows: List<String>, private val pitchDp: Float, var ink: Int, private val dim: Float = 0.13f) : View(c) {
    var rows: List<String> = rows
        set(v) {
            field = v
            requestLayout()
            invalidate()
        }
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    private var reveal = 1f
    private var anim: ValueAnimator? = null

    private val cols get() = rows.maxOfOrNull { it.length } ?: 0

    fun reveal(delay: Long = 0) {
        anim?.cancel()
        reveal = 0f
        anim = ValueAnimator.ofFloat(0f, 1f).apply {
            duration = 650
            startDelay = delay
            interpolator = EASE
            addUpdateListener {
                reveal = it.animatedValue as Float
                invalidate()
            }
            start()
        }
    }

    override fun onDetachedFromWindow() {
        super.onDetachedFromWindow()
        anim?.cancel()
        reveal = 1f
    }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val p = context.px(pitchDp)
        setMeasuredDimension((cols * p).toInt() + 1, (rows.size * p).toInt() + 1)
    }

    override fun onDraw(canvas: Canvas) {
        val p = context.px(pitchDp)
        val r = p * 0.36f
        val span = cols + 6f
        rows.forEachIndexed { y, row ->
            row.forEachIndexed { x, ch ->
                if (ch == ' ') return@forEachIndexed
                // Durante la entrada, cada columna se enciende un poco después que la anterior.
                val t = ((reveal * span - x) / 6f).coerceIn(0f, 1f)
                val (color, alpha) = when (ch) {
                    'r' -> Palette.RED to t
                    '.' -> ink to dim
                    else -> ink to (dim + (1f - dim) * t)
                }
                paint.color = color
                paint.alpha = (Color.alpha(color) * alpha).toInt()
                canvas.drawCircle(x * p + p / 2, y * p + p / 2, r, paint)
            }
        }
    }

    companion object {
        /** Los iconos de las secciones, 7×7. */
        val ICONS = mapOf(
            "isla" to listOf(".......", ".......", ".#####.", "#####r#", ".#####.", ".......", "......."),
            "notificaciones" to listOf("...#...", "..###..", ".#####.", ".#####.", ".#####.", "#######", "...#..."),
            "ambiente" to listOf("..###..", ".##....", "##.....", "##.....", "##.....", ".##....", "..###.."),
            "voz" to listOf("...#...", "...#.#.", ".#.#.#.", ".#.#.#.", ".#.#.#.", "...#.#.", "...#..."),
            "conexion" to listOf("#..#..#", ".#.#.#.", "..###..", "#######", "..###..", ".#.#.#.", "#..#..#"),
            "pc" to listOf("#######", "#.....#", "#.....#", "#######", "...#...", "..###..", "......."),
            "permisos" to listOf("#######", "#.....#", "#..#..#", "#.###.#", ".#.#.#.", "..#.#..", "...#..."),
            "apariencia" to listOf("..###..", ".#.###.", "#..####", "#..####", "#..####", ".#.###.", "..###.."),
            "acerca" to listOf("...#...", ".......", "..##...", "...#...", "...#...", "...#...", "..###.."),
        )

        val CHEVRON = listOf("#..", ".#.", "..#", ".#.", "#..")
        val BACK = listOf("..#", ".#.", "#..", ".#.", "..#")

        /** La isla vista en puntos: una píldora, con la cámara en medio (hueco si está en marcha, roja si falta algo). */
        fun island(on: Boolean, warn: Boolean): List<String> {
            val w = 27
            val h = 9
            val cx = w / 2
            val cy = h / 2
            return (0 until h).map { y ->
                String(CharArray(w) { x ->
                    val nx = x.coerceIn(4, w - 5).toFloat()
                    val d = Math.hypot((x - nx).toDouble(), (y - cy).toDouble())
                    when {
                        d > 4.4 -> ' '
                        x == cx && y == cy -> if (warn) 'r' else ' '
                        on -> '#'
                        else -> '.'
                    }
                })
            }
        }

        /** El PC y el móvil, con los puntos que van de uno a otro (encendidos si están conectados). */
        fun link(on: Boolean): List<String> {
            val b = if (on) '#' else '.'
            return listOf(
                "###########       #####",
                "#.........#       #...#",
                "#.........#       #...#",
                "#.........# $b $b $b #...#",
                "#.........#       #...#",
                "###########       #...#",
                "     #            #...#",
                "   #####          #####",
            )
        }
    }
}

/** Tres puntos que se encienden por turnos: buscando, probando… */
class DotsLoader(c: Context, private val ink: Int) : View(c) {
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    private var t = 0f
    private val anim = ValueAnimator.ofFloat(0f, 3f).apply {
        duration = 1100
        repeatCount = ValueAnimator.INFINITE
        interpolator = null
        addUpdateListener {
            t = it.animatedValue as Float
            invalidate()
        }
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        anim.start()
    }

    override fun onDetachedFromWindow() {
        super.onDetachedFromWindow()
        anim.cancel()
    }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        setMeasuredDimension(context.px(30f).toInt(), context.px(10f).toInt())
    }

    override fun onDraw(canvas: Canvas) {
        val p = context.px(10f)
        for (i in 0 until 3) {
            val d = Math.abs(((t - i + 3) % 3) - 0.5f)
            paint.color = if (i == 2 && t > 2f) Palette.RED else ink
            paint.alpha = (255 * (1f - (d / 1.5f).coerceIn(0f, 0.85f))).toInt()
            canvas.drawCircle(i * p + p / 2, p / 2, p * 0.26f, paint)
        }
    }
}

/** El interruptor: gris apagado, rojo encendido, la bola se desliza. */
class NSwitch(c: Context, private val p: Palette, on: Boolean) : View(c) {
    var checked = on
        private set
    private var pos = if (on) 1f else 0f
    private var anim: ValueAnimator? = null
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val argb = ArgbEvaluator()
    private val rect = RectF()

    init {
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
    }

    fun set(v: Boolean) {
        checked = v
        anim?.cancel()
        anim = ValueAnimator.ofFloat(pos, if (v) 1f else 0f).apply {
            duration = 220
            interpolator = EASE
            addUpdateListener {
                pos = it.animatedValue as Float
                invalidate()
            }
            start()
        }
    }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        setMeasuredDimension(context.px(50f).toInt(), context.px(30f).toInt())
    }

    override fun onDraw(canvas: Canvas) {
        val w = width.toFloat()
        val h = height.toFloat()
        rect.set(0f, 0f, w, h)
        paint.color = argb.evaluate(pos, p.switchOff, p.red) as Int
        canvas.drawRoundRect(rect, h / 2, h / 2, paint)
        val r = h / 2 - context.px(4f)
        val x = h / 2 + (w - h) * pos
        paint.color = argb.evaluate(pos, p.thumbOff, Color.WHITE) as Int
        canvas.drawCircle(x, h / 2, r, paint)
    }
}
