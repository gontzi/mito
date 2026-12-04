// El SDK de Anthropic para la isla del móvil (el WebView): `npm run sdk-movil` lo empaqueta en
// movil/app/src/main/assets/movil/anthropic.js como window.MitoAnthropic. La clave no va aquí: la pone Android.
import Anthropic from "@anthropic-ai/sdk";

window.MitoAnthropic = Anthropic;
