// La pantalla ambiente (AmbientActivity): la hora y Mito contándote la notificación. Llega dormido, se despierta,
// levanta un cartel con el icono de la app y, en su bocadillo, primero «escribiendo» y luego quién y lo que dice,
// palabra a palabra, mientras mueve la boca. Lo que dice llega por MitoAmbient.data() y, si llega otra, por
// window.__ambient(json). Tocar enciende el móvil, sin abrir
// nada; «Abrir» entra en la notificación. Al acabar el rato, Android llama a window.__ambientBye() y Mito baja el
// cartel, se traga el bocadillo y se vuelve a dormir mientras se apaga.
(() => {
  const N = window.MitoAmbient;
  const $ = (id) => document.getElementById(id);
  const stage = $("stage");
  const bubble = $("bubble");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  // Lo que no para (respirar, el cartel que se mece) va a 24 fotogramas, no a los 120 de la pantalla: menos batería por
  // cada notificación. Lo que aparece y se va sigue a toda su frecuencia.
  const ritmo = window.MitoRitmo.createRitmo({ list: () => document.getAnimations() });
  ritmo.pace(24);
  document.addEventListener("animationstart", () => ritmo.adopt());
  let mito = null;
  let iconUrl = null;
  let current = null;
  let run = 0; // cada notificación nueva corta lo que quedaba de la anterior
  const wait = (ms) => new Promise((r) => setTimeout(r, reduced.matches ? Math.min(ms, 120) : ms));

  function clock() {
    const now = new Date();
    $("time").textContent = now.toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" });
    $("date").textContent = now.toLocaleDateString("es-ES", { weekday: "long", day: "numeric", month: "long" });
  }

  /** Una reacción corta de Mito (island.css, data-react), como en la isla. */
  function react(kind, ms) {
    if (!mito || reduced.matches) return;
    delete mito.dataset.react;
    void mito.getBoundingClientRect();
    mito.dataset.react = kind;
    setTimeout(() => mito.dataset.react === kind && delete mito.dataset.react, ms);
  }
  const face = (f) => mito && (mito.dataset.face = f);
  /** Vuelve a lanzar una animación de clase (quitarla, que se entere, ponerla). */
  function replay(el, cls) {
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
  }

  /** El color de la app (la media de los píxeles con color de su icono): el halo, el bocadillo y los trazos. */
  async function tint(url) {
    document.body.style.removeProperty("--notif-tint");
    if (!url) return;
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      const c = document.createElement("canvas");
      c.width = c.height = 24;
      const g = c.getContext("2d", { willReadFrequently: true });
      g.drawImage(img, 0, 0, 24, 24);
      const d = g.getImageData(0, 0, 24, 24).data;
      let r = 0, gr = 0, b = 0, n = 0;
      for (let i = 0; i < d.length; i += 4) {
        const max = Math.max(d[i], d[i + 1], d[i + 2]), min = Math.min(d[i], d[i + 1], d[i + 2]);
        if (d[i + 3] < 200 || max - min < 40 || max < 60) continue;
        r += d[i]; gr += d[i + 1]; b += d[i + 2]; n++;
      }
      if (n >= 8) document.body.style.setProperty("--notif-tint", `rgb(${Math.round(r / n)} ${Math.round(gr / n)} ${Math.round(b / n)})`);
    } catch {}
  }

  /** El cartel: el icono y el nombre de la app. */
  function paintSign(n) {
    $("app").textContent = n.app ?? "";
    if (iconUrl) URL.revokeObjectURL(iconUrl);
    iconUrl = null;
    if (n.icon) {
      try {
        iconUrl = URL.createObjectURL(new Blob([Uint8Array.from(atob(n.icon), (ch) => ch.charCodeAt(0))], { type: "image/png" }));
      } catch {}
    }
    $("icon").hidden = !iconUrl;
    if (iconUrl) $("icon").src = iconUrl;
    tint(iconUrl);
    $("open").hidden = !n.canOpen;
  }

  /** La colita del bocadillo, encima de la boca de Mito. */
  // `w` es el ancho final del bocadillo: mientras cambia de tamaño, lo que mide ahora (y dónde empieza) es aún lo de antes.
  function aimTail(w = bubble.offsetWidth) {
    const hero = $("hero").getBoundingClientRect();
    const scene = $("scene").getBoundingClientRect();
    const x = hero.left + hero.width / 2 - (scene.left + (scene.width - w) / 2); // el bocadillo va centrado
    bubble.style.setProperty("--tail-x", `${Math.max(22, Math.min(x, w - 30))}px`);
  }

  /** Cambia lo de dentro del bocadillo y su tamaño va con un muelle de lo que medía a lo que mide ahora. */
  function morph(change) {
    const from = bubble.getBoundingClientRect();
    change();
    bubble.style.width = "";
    bubble.style.height = "";
    const to = bubble.getBoundingClientRect();
    if (reduced.matches || !bubble.classList.contains("amb-in")) return aimTail();
    bubble.style.width = `${from.width}px`;
    bubble.style.height = `${from.height}px`;
    void bubble.offsetWidth;
    bubble.style.width = `${to.width}px`;
    bubble.style.height = `${to.height}px`;
    aimTail(to.width);
    setTimeout(() => {
      bubble.style.width = "";
      bubble.style.height = "";
    }, 650);
  }

  /** «Escribiendo…» en el bocadillo. */
  const typing = () =>
    morph(() => {
      $("dots").hidden = false;
      $("who").hidden = true;
      $("msg").hidden = true;
    });

  /** Quién y lo que dice, palabra a palabra (cuantas más palabras, más deprisa). Devuelve cuánto tarda. */
  function say(n) {
    const who = String(n.title ?? "").trim();
    const text = String(n.text || who || n.app || "").trim();
    const words = text.split(/(\s+)/).filter((w) => w.length);
    const step = Math.max(28, Math.min(70, 1500 / Math.max(1, words.length)));
    morph(() => {
      $("dots").hidden = true;
      $("who").hidden = !who;
      $("who").textContent = who;
      const msg = $("msg");
      msg.hidden = false;
      msg.replaceChildren(
        ...words.map((w, i) => {
          if (/^\s+$/.test(w)) return document.createTextNode(w);
          const s = document.createElement("span");
          s.className = "w";
          s.textContent = w;
          s.style.animationDelay = `${(who ? 120 : 0) + i * (step / 2)}ms`;
          return s;
        }),
      );
    });
    return (who ? 120 : 0) + words.length * (step / 2) + 350;
  }

  /** Lo que hace Mito con una notificación: la primera vez se despierta antes; las siguientes, ya despierto. */
  async function tell(n, first) {
    const mine = ++run;
    current = n;
    paintSign(n);
    const sign = $("sign");
    if (first) {
      face("sleep");
      await wait(420);
      if (mine !== run) return;
      face("idle");
      react("wake", 900);
      await wait(380);
    }
    if (mine !== run) return;
    // Se sorprende, da un respingo y levanta el cartel (que se sacude: ¡ding!).
    react("notif", 1500);
    replay($("row"), "amb-perk");
    sign.classList.add("amb-up");
    setTimeout(() => replay($("board"), "amb-ding"), 380);
    await wait(420);
    if (mine !== run) return;
    // El bocadillo nace de su boca, escribiendo…
    face("idle");
    typing();
    bubble.classList.add("amb-in");
    aimTail();
    await wait(first ? 750 : 450);
    if (mine !== run) return;
    // … y lo cuenta.
    face("talk");
    const ms = say(n);
    await wait(ms);
    if (mine !== run) return;
    face("happy");
    $("hint").classList.add("amb-in");
  }

  async function start() {
    clock();
    setInterval(clock, 10_000);
    // Mito, el mismo SVG que en la isla, sin accesorios (el cartel hace de campanita); sí los trazos de «¡anda!».
    try {
      const html = await (await fetch("/ui/island.html")).text();
      const m = new DOMParser().parseFromString(html, "text/html").getElementById("mito");
      if (m) {
        m.removeAttribute("id");
        m.querySelectorAll(".acc:not(.shout)").forEach((e) => e.remove());
        $("hero").append(document.adoptNode(m));
        mito = $("hero").querySelector(".mito");
      }
    } catch {}
    let n = null;
    try {
      n = JSON.parse(N?.data() ?? "null");
    } catch {}
    requestAnimationFrame(() => requestAnimationFrame(() => stage.classList.add("amb-on")));
    if (n) tell(n, true);
  }

  // Llega otra con la pantalla encendida: Mito vuelve a reaccionar y el bocadillo pasa a la nueva.
  window.__ambient = (json) => {
    let n = null;
    try {
      n = JSON.parse(json);
    } catch {}
    // Si ya se estaba despidiendo, vuelve.
    stage.classList.remove("amb-bye");
    if (n) tell(n, false);
  };

  // Se acabó el rato: baja el cartel, el bocadillo vuelve a su boca, cierra los ojos y todo se apaga.
  window.__ambientBye = () => {
    run++;
    bubble.classList.remove("amb-in");
    $("sign").classList.remove("amb-up");
    $("hint").classList.remove("amb-in");
    face("sleep");
    stage.classList.add("amb-bye");
  };

  // Tocar: Mito rebota y el móvil se enciende como siempre. Solo «Abrir» entra en la conversación.
  stage.addEventListener("pointerdown", () => {
    N?.touched();
    react("poke", 650);
    replay($("row"), "amb-poke");
  });
  stage.addEventListener("click", () => setTimeout(() => N?.turnOn(), 120));
  $("open").addEventListener("click", (e) => {
    e.stopPropagation();
    N?.open();
  });

  start();
})();
