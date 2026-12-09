// Mito en el móvil: la misma isla que en el escritorio (escritorio/ui), flotando alrededor de la cámara, encima de
// todas las apps. La página se copia de escritorio/ui al compilar y se le añade el puente con Android (assets/movil).
plugins {
    id("com.android.application")
}

android {
    namespace = "es.anselmo.mito"
    compileSdk = 36

    defaultConfig {
        applicationId = "es.anselmo.mito"
        minSdk = 31
        targetSdk = 36
        // La misma versión que el PC (escritorio/package.json; historial en CHANGELOG.md). versionCode sale de ella
        // (mayor·10000 + menor·100 + parche: 0.5.1 → 501), así siempre sube, como pide Android.
        versionName = "0.5.1"
        versionCode = versionName!!.split(".").map(String::toInt).let { (a, b, c) -> a * 10_000 + b * 100 + c }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            // Firmada con la clave de depuración: es para instalarla él mismo, no para la tienda.
            signingConfig = signingConfigs.getByName("debug")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

// La isla del escritorio, tal cual, en assets/ui; island.html con el puente y los estilos del móvil delante.
val copyIsland by tasks.registering(Copy::class) {
    from(rootProject.file("../escritorio/ui"))
    into(layout.projectDirectory.dir("src/main/assets/ui"))
    // Si cambia lo que se añade a island.html (aquí abajo), se vuelve a copiar.
    inputs.file(project.buildFile)
    filesMatching("island.html") {
        filter { line ->
            line
                // Sin esto, el WebView pinta la página ampliada: un px de CSS, un dp de Android.
                .replace("<meta charset=\"utf-8\">", "<meta charset=\"utf-8\">\n<meta name=\"viewport\" content=\"width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover\">")
                .replace("<link rel=\"stylesheet\" href=\"island.css\">", "<link rel=\"stylesheet\" href=\"island.css\">\n<link rel=\"stylesheet\" href=\"../movil/mobile.css\">")
                .replace("<script src=\"anim.js\"></script>", "<script src=\"../movil/anthropic.js\"></script>\n<script src=\"../movil/claude.js\"></script>\n<script src=\"../movil/bridge.js\"></script>\n<script src=\"anim.js\"></script>")
        }
    }
}
// El conector de Claude es el mismo que en el PC: escritorio/lib/claude.js, a assets/movil (con el SDK de
// Anthropic empaquetado por «npm run sdk-movil» en escritorio).
val copyClaude by tasks.registering(Copy::class) {
    from(rootProject.file("../escritorio/lib/claude.js"))
    into(layout.projectDirectory.dir("src/main/assets/movil"))
}

tasks.named("preBuild") { dependsOn(copyIsland, copyClaude) }
