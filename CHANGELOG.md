# Historial de versiones

Los cambios de Mito (PC y móvil), de la versión más nueva a la más vieja. El formato sigue [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/) y las versiones, [Versionado Semántico](https://semver.org/lang/es/).

**Cómo se numera** (`X.Y.Z`; antes de la 1.0, `X` es 0):

- **Y** sube cuando Mito **puede hacer algo que antes no podía**, o cuando un cambio **rompe la compatibilidad** (por ejemplo, que la app del móvil vieja deje de entenderse con el PC nuevo).
- **Z** sube con **rediseños, mejoras de lo que ya había, arreglos y rendimiento**.
- Una regla rápida: si se explica con «ahora Mito también puede…», es Y; si con «ahora … funciona, se ve o va mejor», es Z.

El PC y el móvil llevan siempre la misma versión: `escritorio/package.json` y `movil/app/build.gradle.kts` (`versionName`; `versionCode` sale de ella). Cada versión publicada lleva su etiqueta en git (`v0.5.1`).

## [Sin publicar]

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
