<p align="center">
  <a href="https://mito.gontzi.dev"><img src="docs/img/cartel.jpg" alt="Mito vive aquí arriba: un mayordomito en una isla negra arriba de la pantalla" width="100%"></a>
</p>

<p align="center">
  <b>Un mayordomito para Windows y Android que vive en una isla negra arriba de la pantalla.</b><br>
  Le avisa, le enseña lo que suena y le deja hablar con una IA.
</p>

<p align="center">
  <a href="https://github.com/gontzi/mito/releases/latest/download/Mito-Setup.exe"><b>Descargar para Windows</b></a>
  &nbsp;·&nbsp;
  <a href="https://github.com/gontzi/mito/releases/latest/download/mito.apk"><b>Para Android</b></a>
  &nbsp;·&nbsp;
  <a href="https://mito.gontzi.dev">mito.gontzi.dev</a>
  &nbsp;·&nbsp;
  <a href="CHANGELOG.md">Novedades</a>
</p>

<p align="center"><sub>Gratis · versión 0.5.1 · Windows 10 y 11, Android 12 o más y Ubuntu 24.04</sub></p>

<br>

## Él arriba, usted a lo suyo

Mito es redondo, color crema, con tupé y pajarita granate. Vive en una píldora negra pegada al borde de arriba de la pantalla, como la Dynamic Island del iPhone: casi siempre recogida y dormida, y se estira cuando tiene algo que contarle. Se entera de lo que usted está haciendo y se viste para la ocasión.

<p align="center">
  <img src="docs/img/isla-actividades.gif" alt="La isla cambia con lo que usted hace: música, un vídeo, un juego, una llamada, programar y un WhatsApp" width="600">
</p>

| Cuando usted… | Mito… |
|---|---|
| **escucha música** | se pone los cascos y enseña la canción, por dónde va y los botones |
| **ve un vídeo** | saca las palomitas |
| **juega** | coge el mando y enseña la temperatura de la gráfica (y el marcador, con Valorant) |
| **está en una llamada** | se pone los auriculares y cuenta el tiempo; si quiere, la graba y la pasa a texto |
| **programa** | se pone las gafas |
| **recibe un WhatsApp** | da un saltito y le enseña quién escribe y qué dice, para contestar sin abrir nada |
| **tiene algo en el calendario** | le avisa con la cuenta atrás, y al acabar le pregunta si lo ha terminado |

Con un juego o una película a pantalla completa, se aparta solo.

## Hablar con una IA

Mito no es la IA: es la cara. Usted elige quién contesta:

- **Claude**, de Anthropic, con su propia clave de la API. Lo que hablen se queda en su ordenador.
- **Anselmo**, un asistente propio en Cloudflare, con calendario, recordatorios y memoria.

Se le habla escribiendo o de palabra, y se le puede dar una foto, un PDF o una captura de la pantalla. También se le pueden pedir cosas: «abre Spotify», «saca una captura y dime qué error sale». Antes de ejecutar una orden en el ordenador, siempre pregunta.

## La primera vez, Mito le enseña la casa

Al instalarlo se abre un asistente de cuatro pasos, con Mito yendo de uno a otro: elegir la IA (y probarla antes de seguir), las llamadas, el arranque con Windows y el móvil.

<p align="center">
  <img src="docs/img/asistente.gif" alt="El asistente de primera vez: la IA, las llamadas, el arranque y el móvil" width="720">
</p>

<table>
  <tr>
    <td width="33%"><img src="docs/img/asistente-ia.webp" alt="Paso de la IA: Claude o Anselmo"></td>
    <td width="33%"><img src="docs/img/asistente-llamadas.webp" alt="Paso de las llamadas: grabar y transcribir"></td>
    <td width="33%"><img src="docs/img/asistente-listo.webp" alt="Listo: Mito ya vive arriba"></td>
  </tr>
  <tr>
    <td align="center"><sub>La IA, que se prueba antes de seguir</sub></td>
    <td align="center"><sub>Grabar y transcribir llamadas</sub></td>
    <td align="center"><sub>Y listo</sub></td>
  </tr>
</table>

## Todo se decide en Ajustes

Cada cosa que hace Mito se enciende y se apaga por separado, con el mismo diseño que el asistente.

<table>
  <tr>
    <td width="50%"><img src="docs/img/ajustes-isla.webp" alt="Ajustes de la isla"></td>
    <td width="50%"><img src="docs/img/ajustes-llamadas.webp" alt="Ajustes de las llamadas"></td>
  </tr>
</table>

## En el móvil, alrededor de la cámara

En Android, la isla rodea el agujero de la cámara, como en el iPhone: Mito a un lado, lo que cuenta al otro. Un toque la estira; mantenerla pulsada es hablarle. Le enseña lo que suena, las notificaciones, el temporizador, la ruta de Maps o el pedido que viene en camino.

Con el PC y el móvil en la misma Wi-Fi, se hablan entre ellos: las notificaciones del móvil salen en la isla del PC, se contestan desde allí, y lo que se comparte *Al PC* aparece copiado en el ordenador. La app del móvil viene dentro del instalador de Windows: el asistente le enseña un código QR para bajarla.

## Instalarlo

**Windows.** Descargue [`Mito-Setup.exe`](https://github.com/gontzi/mito/releases/latest/download/Mito-Setup.exe) y ábralo. Se instala para su usuario, sin pedir permiso de administrador, y arranca. Si Windows avisa de que es una app desconocida: *Más información → Ejecutar de todas formas*.

**Android.** Descargue [`mito.apk`](https://github.com/gontzi/mito/releases/latest/download/mito.apk) en el móvil (o escanee el QR del asistente del PC) e instálelo. La app le lleva por cinco pasos: la IA, activar la isla en *Accesibilidad*, las notificaciones…

**Ubuntu.** Clone el repositorio y, en `escritorio/`, ejecute `./instalar-ubuntu.sh`.

**Quitarlo.** Desde *Aplicaciones instaladas* de Windows. Al desinstalar, Mito pregunta si borra también sus datos.

## Lo que conviene saber

- **Es gratis.** Si usa Claude, lo que cuesta es lo que gaste su clave en la API de Anthropic.
- **Su clave no sale de su aparato.** Se guarda cifrada (con Windows en el PC, con el Keystore en Android) y la página de la isla no la ve nunca.
- **Mito no sale en las capturas** ni cuando comparte pantalla.
- **En Android no lee la pantalla.** Usa *Accesibilidad* solo para poder ponerse encima de la cámara.
- **Las llamadas se transcriben en su ordenador**, con Whisper; nada se manda fuera para eso.

¿Una duda o un fallo? [Cuéntelo aquí](https://github.com/gontzi/mito/issues).

<p align="center">
  <img src="docs/img/isla-recorrido.gif" alt="La isla abriéndose y cerrándose con lo que pasa" width="600">
</p>

## Para quien quiera tocarlo

Mito tiene dos partes que comparten la misma isla: `escritorio/`, una app de Electron para Windows y Ubuntu, y `movil/`, una app nativa de Android en Kotlin. Las dos hablan con la IA por el mismo [protocolo](PROTOCOLO.md), unas pocas rutas HTTP con JSON, así que conectar otra IA es contestar esas rutas.

```powershell
cd escritorio; npm install; npm start
```

Cómo está hecho cada detalle (la isla, las notificaciones, las llamadas, el móvil, el instalador y cómo probarlo) está en [**Mito por dentro**](docs/TECNICO.md). Lo que trae cada versión, en el [CHANGELOG](CHANGELOG.md).

<br>

<p align="center">
  <sub>Hecho por <a href="https://gontzi.dev">Gontzi</a> · la web es <a href="https://mito.gontzi.dev">mito.gontzi.dev</a></sub>
</p>
