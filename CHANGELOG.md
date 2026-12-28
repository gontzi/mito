# Historial de versiones

Los cambios de Mito (PC y móvil), de la versión más nueva a la más vieja. El formato sigue [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/) y las versiones, [Versionado Semántico](https://semver.org/lang/es/).

**Cómo se numera** (`X.Y.Z`; antes de la 1.0, `X` es 0):

- **Y** sube cuando Mito **puede hacer algo que antes no podía**, o cuando un cambio **rompe la compatibilidad** (por ejemplo, que la app del móvil vieja deje de entenderse con el PC nuevo).
- **Z** sube con **rediseños, mejoras de lo que ya había, arreglos y rendimiento**.
- Una regla rápida: si se explica con «ahora Mito también puede…», es Y; si con «ahora … funciona, se ve o va mejor», es Z.

El PC y el móvil llevan siempre la misma versión: `escritorio/package.json` y `movil/app/build.gradle.kts` (`versionName`; `versionCode` sale de ella). Cada versión publicada lleva su etiqueta en git (`v0.5.1`).

## [0.6.0] - 2026-12-28

### Añadido

- *Ajustes › Llamadas › Qué cuenta como llamada* en el PC: salen solos todos los programas que usan o han usado el micrófono o la cámara, con un interruptor cada uno. Lo encendido sale en la isla y se graba; lo apagado, no. La lista se queda en el PC.
- En el móvil, un widget para la pantalla de inicio: la cara de Mito en puntos, haciendo lo mismo que en la isla. Al tocarlo, escucha.
- *Permisos › Batería sin restricciones* en el móvil, para que Android no le corte la red a Mito en reposo.

### Cambiado

- Mito gasta mucho menos, en el PC y en el móvil. Respirar, bailar o las barras de la música iban a la frecuencia de la pantalla (hasta 144 veces por segundo) todo el día; ahora van a los fotogramas justos y, si no pasa nada, Mito se queda quieto y solo respira y parpadea de vez en cuando. La pantalla ambiente del móvil, también.
- En el PC, un solo vigilante en vez de cuatro para la pantalla completa, las llamadas, lo que hace y el atajo: unos 200 MB menos de memoria. Si se cae, se vuelve a lanzar solo.
- La isla (PC y móvil) se abre y se cierra de otra manera: lo que ya se ve no desaparece para volver, viaja. La carátula sale de detrás de Mito y crece hasta su sitio, y la cuenta y las barras de la música son las mismas en pequeño y en grande. Todo va con un solo movimiento, sin bamboleo, y se cierra por donde se abrió.
- La isla estirada, con un solo margen por los cuatro lados y las curvas de dentro siguiendo a la de fuera. A la izquierda, una sola cosa: la carátula, el icono de la app o Mito, que con imagen se asoma a su esquina. Los controles de la música, en el centro.
- En el móvil, la isla estirada se ciñe a la cámara: ya no queda una franja negra vacía encima.
- Los botones de la isla son siempre iguales: del mismo alto, de lado a lado y todos con fondo.
- Las barras de la música, del color de la carátula. En el PC, la isla pequeña tampoco enseña ya la carátula: sale al estirarla.
- La pantalla ambiente del móvil: tocarla enciende el teléfono como siempre, sin abrir nada. Para entrar en la conversación está el botón *Abrir*.
- En el móvil, la isla pequeña enseña lo que suena siempre igual, venga del móvil o del PC: Mito y las barras. La carátula sale al estirarla.
- El punto de «mensaje sin leer» va sobre Mito cuando la isla enseña algo más.

### Arreglado

- Un grabador de clips (GZ Replay, Medal, Overwolf, la superposición de NVIDIA, Steam…) ya no se toma por una llamada, ni tampoco un juego que Mito no conociera de nombre.
- En el móvil, al abrirse, la isla salía a veces un instante más grande de la cuenta y daba un tirón.
- En *Hoy*, la estrella de la tarea en foco se quedaba sola en su línea. En *Día*, lo que Mito había contestado salía torcido respecto a lo demás.
- La música (del móvil o del PC) dejaba de salir en la isla en cuanto había un mensaje sin leer, hasta abrir el chat. Ahora salen las dos cosas.
- El enlace se cortaba cada poco con el móvil en reposo y tardaba en volver: el PC también pregunta si el móvil sigue ahí, y al encender la pantalla se comprueba y se rehace. También al cambiar de Wi-Fi, con los datos móviles puestos y al volver el PC de estar suspendido.
- En el móvil, la música no salía si empezaba a sonar un reproductor que ya estaba abierto, y a veces faltaba la carátula.
- Notificaciones que no salían en ningún sitio: las que llegaban con Mito escondido en el PC (a pantalla completa), al apagarse la pantalla ambiente o sin conexión, y los mensajes iguales seguidos de la misma persona. Si Android suelta el servicio que las lee, Mito lo pide otra vez.
- Una app colgada en Windows ya no impide ver lo que suena en las demás.

## [0.5.3] - 2026-12-09

### Añadido

- Mito se actualiza solo en el PC. Mira cada pocas horas si hay una versión nueva, la baja por detrás y se instala cuando deja el PC un rato (diez minutos sin tocarlo y sin ninguna llamada a medias), al salir de Mito o al pulsar *Reiniciar* en *Ajustes › Acerca de* o en el menú de la bandeja. Desde esta versión: la 0.5.2 y las de antes hay que actualizarlas a mano una vez.

## [0.5.2] - 2026-12-09

### Cambiado

- La cuenta de la isla compacta (lo que falta para una cita o un recordatorio) va como en la gota del móvil: la cifra arriba y la unidad pequeña debajo («54» / «MIN»; a partir de una hora, «1» / «H+»). Ocupa menos de ancho. En el PC y en el móvil.

## [0.5.1] - 2026-12-09

### Añadido

- PC: asistente de primera vez, con un Mito que va de un paso a otro: la IA, la descarga de lo que hace falta para transcribir llamadas (Whisper con la versión para la gráfica NVIDIA si la hay, y el separador de voces), el arranque, el estilo de la isla y el móvil (la app por la Wi-Fi con un QR, y el enlace sin código).
- El instalador del PC lleva dentro la app del móvil.
- Al desinstalar, Mito pregunta si borrar también sus datos y quita el arranque con Windows.

### Cambiado

- Móvil: la isla compacta es más corta para no tapar los iconos de la barra de estado (wifi, cobertura): menos hueco a los lados y alrededor de la cámara, y con la cuenta al lado, solo las barras de la música (la carátula sale al estirarla).
- Móvil: la gota de la cuenta es redonda, con la cifra en grande y la unidad debajo («52» / «MIN»); los minutos, en corto.

## [0.5.0] - 2026-12-09

### Añadido

- Lo que suena en un aparato sale en la isla del otro, con su carátula y sus controles (pausar, siguiente, anterior se mandan al aparato donde suena). Si suena en los dos, cada isla enseña lo suyo. Enlace: mensajes `media`, `media-art` y `media-cmd`.
- Un aviso atendido en un aparato se cierra en el otro: el evento de Google Calendar del móvil y su notificación de Windows o el recordatorio de la reunión en el PC. Enlace: mensaje `done`.
- Móvil: con música y una cuenta a la vez, la cuenta sale aparte, en una gota que se desprende de la isla, con la hora redondeada (1h, 1h+, 2h).

### Arreglado

- Móvil: las barras de la música vuelven a moverse en la isla compacta mientras suena.

## [0.4.1] - 2026-12-09

### Cambiado

- Enlace: lo copiado sin conexión espera en la cola (solo lo último) y sale al conectarse, en el PC y en el móvil.
- Enlace: al conectarse o cortarse, animación en las dos islas; enlazar ya no pide código ni confirmar, en cualquier orden (el móvil busca el PC hasta 2 minutos).

## [0.4.0] - 2026-12-08

### Añadido

- PC: las llamadas se graban en MP4 (pantalla y sonido) y se transcriben con Whisper en el propio PC, con cada voz del otro lado por separado (sherpa-onnx).
- Ajustes → Llamadas: cada llamada con su vídeo, lo que se dijo y quién lo dijo; ponerle nombre a cada voz al colgar; reproductor propio con el diseño de Nothing.
- La transcripción va a Anselmo (solo el texto y quién dijo cada cosa) para preguntar «¿quién dijo…?» desde cualquier sitio.

### Cambiado

- Ajustes en grande: la columna centrada crece con la ventana.
- Isla: las pestañas que no hay en el dispositivo, ocultas desde el arranque.

### Arreglado

- Enlace: avisa si el móvil tiene otra llave; lo copiado en el PC vuelve a llegar al móvil.
- PC: las apps de voz (Claude, ChatGPT, Copilot…) y OBS ya no cuentan como llamada.
- PC: lo que suena y las notificaciones ya no se quedan colgados.
- Móvil: las notificaciones abren la isla aunque haya una pregunta pendiente; animaciones sin tirones.

## [0.3.2] - 2026-12-06

### Cambiado

- Isla con estilo Nothing, a elegir en Ajustes (PC y móvil).

## [0.3.1] - 2026-12-06

### Cambiado

- PC: Ajustes con el diseño de Nothing del móvil, en ventana de escritorio.

## [0.3.0] - 2026-12-06

### Añadido

- Enlace: las llamadas del móvil salen en el PC; archivos y fotos de un aparato a otro.
- PC: las notificaciones del móvil suenan.

### Cambiado

- Enlace más fiable: llave cifrada por dispositivo y reconexión sola tras reiniciar.
- Icono de la app: Mito sobre negro.

## [0.2.1] - 2026-12-06

### Cambiado

- Móvil: app de ajustes completa con el diseño de Nothing.
- Móvil: la isla en horizontal se queda junto a la cámara; Google Maps con flecha de dirección en vez del texto de la calle; menos batería.

## [0.2.0] - 2026-12-04

### Añadido

- Enlace PC–móvil por Wi-Fi (cifrado): las notificaciones del móvil en el PC, portapapeles compartido y «Al PC».
- Móvil: actividades en directo en la isla (temporizadores, Maps, pedidos, descargas, batería).
- Las notificaciones salen de la isla, con Mito reaccionando; con la pantalla apagada, Mito las cuenta.
- PC: Ajustes al estilo de Apple; juegos reconocidos, con GPU, CPU y marcador en la isla.

## [0.1.0] - 2026-12-04

### Añadido

- Primera versión con repositorio propio: Mito en el PC (Windows y Ubuntu) y en el móvil (Android), con conectores para Anselmo y Claude. Lo anterior se hizo dentro del repositorio de Anselmo.

[Sin publicar]: https://github.com/gontzi/mito/compare/v0.5.3...HEAD
[0.5.3]: https://github.com/gontzi/mito/compare/v0.5.2...v0.5.3
[0.5.2]: https://github.com/gontzi/mito/compare/v0.5.1...v0.5.2
[0.5.1]: https://github.com/gontzi/mito/compare/v0.5.0...v0.5.1
[0.5.0]: https://github.com/gontzi/mito/compare/v0.4.1...v0.5.0
[0.4.1]: https://github.com/gontzi/mito/compare/v0.4.0...v0.4.1
[0.4.0]: https://github.com/gontzi/mito/compare/v0.3.2...v0.4.0
[0.3.2]: https://github.com/gontzi/mito/compare/v0.3.1...v0.3.2
[0.3.1]: https://github.com/gontzi/mito/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/gontzi/mito/compare/v0.2.1...v0.3.0
[0.2.1]: https://github.com/gontzi/mito/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/gontzi/mito/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/gontzi/mito/releases/tag/v0.1.0
