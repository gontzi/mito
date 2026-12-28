// Mito en Glyph (estilo Nothing de la isla, nothing.css): un «juguete» de la Glyph Matrix de los Nothing. El mismo Mito
// en una rejilla de 11×11 LED: el cuerpo, apagado; la cara, encendida; el rojo, solo para lo que interrumpe (una
// llamada, prisa, una notificación que llega). Se pinta en un canvas a su tamaño de verdad (sin escalar), así que cada
// LED es un punto nítido. Lee lo que island.js le pone a #mito (data-face, data-act, data-react, data-fidget,
// data-gaze) y se lo copia al canvas, para que nothing.css lo mueva a saltos (bailar, inclinarse, botar).
//
// Lo de dentro se anima como una pantalla de LED, por fotogramas: respira (el cuerpo se enciende y se apaga despacio,
// como la luz de los Glyph), parpadea, habla, y cada cosa que hace tiene su secuencia: la nota que sube con la música,
// las palomitas que van a la boca con un vídeo, los botones del mando, el cursor programando, las zetas al dormir…
// En el móvil, con la isla recogida, va más despacio y sin respirar (la isla se repinta menos: menos batería).

/* global window, document, MutationObserver, performance */
(() => {
  const N = 11;
  /** El cuerpo de Mito: el tupé arriba y la judía. */
  const BODY = [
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
  ];

  // Las piezas de la cara: celdas [fila, columna] encendidas.
  const EYES = {
    open: [[5, 3], [6, 3], [5, 7], [6, 7]],
    closed: [[6, 2], [6, 3], [6, 4], [6, 6], [6, 7], [6, 8]],
    happy: [[5, 3], [6, 2], [6, 4], [5, 7], [6, 6], [6, 8]],
    big: [[5, 3], [5, 4], [6, 3], [6, 4], [5, 6], [5, 7], [6, 6], [6, 7]],
    up: [[4, 4], [5, 4], [4, 8], [5, 8]],
    half: [[6, 3], [6, 7]],
    wink: [[5, 3], [6, 3], [6, 6], [6, 7], [6, 8]],
    // Con gafas (programando, trabajando): un marco alrededor de cada ojo.
    glasses: [[5, 3], [6, 3], [5, 7], [6, 7], [4, 2], [4, 3], [4, 4], [4, 6], [4, 7], [4, 8]],
  };
  const MOUTH = {
    smile: [[8, 4], [9, 5], [8, 6]],
    grin: [[8, 3], [9, 4], [9, 5], [9, 6], [8, 7]],
    flat: [[8, 4], [8, 5], [8, 6]],
    frown: [[9, 4], [8, 5], [9, 6]],
    dot: [[8, 5]],
    o: [[8, 5], [9, 5]],
    open: [[8, 4], [8, 5], [8, 6], [9, 4], [9, 5], [9, 6]],
    tongue: [[8, 4], [8, 5], [8, 6], [9, 6]],
  };
  const BROWS = { focus: [[4, 2], [4, 3], [4, 7], [4, 8]], worried: [[4, 3], [3, 2], [4, 7], [3, 8]] };

  /** Cada cara: ojos, boca, cejas y cuánto se encienden (dormido, menos). */
  const FACES = {
    idle: { eyes: "open", mouth: "smile" },
    happy: { eyes: "happy", mouth: "grin" },
    worried: { eyes: "open", mouth: "frown", brows: "worried" },
    sleep: { eyes: "closed", mouth: "dot", dim: 0.55 },
    think: { eyes: "up", mouth: "flat" },
    talk: { eyes: "open", mouth: "dot", talk: true },
    sad: { eyes: "closed", mouth: "frown", brows: "worried" },
    focus: { eyes: "open", mouth: "flat", brows: "focus" },
    watch: { eyes: "big", mouth: "o" },
    wink: { eyes: "wink", mouth: "smile" },
    drowsy: { eyes: "half", mouth: "flat", dim: 0.75 },
  };
  const RED_TOP = [[0, 10]];

  /** Una secuencia de fotogramas que se repite: qué fotograma toca ahora. */
  const step = (now, ms, n) => Math.floor(now / ms) % n;

  /**
   * Lo que hace (data-act), fotograma a fotograma: lo que se enciende fuera de la cara, si cambia los ojos o la boca y
   * si algo va en rojo. Todo en la esquina de arriba a la derecha y en los bordes, donde el cuerpo no llega.
   */
  const ACTS = {
    // Música: una nota que sube y se apaga, y otra detrás; los ojos, contentos.
    music: (now) => {
      const notes = [
        [[2, 9], [2, 10], [3, 10]],
        [[1, 9], [1, 10], [2, 10]],
        [[0, 9], [0, 10], [1, 10], [3, 0]],
        [[2, 0], [3, 0]],
      ];
      return { lit: notes[step(now, 230, 4)], eyes: step(now, 920, 2) ? "happy" : null, mouth: "grin" };
    },
    // Un vídeo: los ojos como platos, la luz de la pantalla que parpadea y, cada poco, una palomita a la boca.
    video: (now) => {
      const t = step(now, 160, 20);
      const pop = t < 5 ? [[[7, 10]], [[7, 9]], [[8, 8]], [[8, 7]], []][t] : [];
      return { lit: [[8, 10], [9, 9], [9, 10], ...pop], eyes: "big", mouth: t >= 3 && t < 6 ? "o" : "dot", glow: [1, 0.8, 1.15, 0.9][step(now, 340, 4)] };
    },
    // Jugando: la lengua fuera y los botones del mando que se aporrean.
    game: (now) => ({ lit: step(now, 120, 2) ? [[10, 1], [10, 9]] : [[10, 2], [10, 8]], mouth: "tongue", brows: "focus" }),
    // Programando: las gafas, los ojos que leen de un lado a otro y el cursor que parpadea.
    code: (now) => ({ lit: step(now, 500, 2) ? [[0, 8], [0, 9], [0, 10]] : [[0, 8], [0, 9]], eyes: "glasses", shift: [-1, 0, 1, 0][step(now, 700, 4)] }),
    work: (now) => ({ lit: step(now, 500, 2) ? [[0, 10], [1, 10]] : [[0, 10]], eyes: "glasses", shift: [-1, 0, 1, 0][step(now, 700, 4)] }),
    // Chateando: los tres puntos de escribir, uno detrás de otro.
    chat: (now) => ({ lit: [[0, 8 + step(now, 300, 3)]] }),
    // En una llamada: el punto rojo, y escucha y habla a ratos.
    call: (now) => ({ red: RED_TOP, mouth: step(now, 1400, 3) === 2 ? (step(now, 180, 2) ? "o" : "dot") : "smile" }),
    // En el mapa: la chincheta que bota.
    maps: (now) => ({ lit: [[[0, 9], [1, 9]], [[1, 9], [2, 9]], [[0, 9], [1, 9]], [[0, 9], [1, 9]]][step(now, 200, 4)] }),
    // Con la cámara: guiña y destellan dos esquinas.
    photo: (now) => ({ lit: step(now, 400, 2) ? [[0, 0], [1, 1]] : [[0, 10], [1, 9]], eyes: "wink" }),
    // Cargando: el rayo que se enciende y se apaga.
    charge: (now) => ({ lit: step(now, 450, 3) < 2 ? [[0, 10], [1, 9], [1, 10], [2, 9]] : [] }),
    // Con poca batería: una gota que le cae por la frente, y el cuerpo más apagado.
    tired: (now) => ({ lit: [[[1, 10]], [[2, 10]], [[3, 10]], [[4, 10]], []][step(now, 260, 5)], eyes: "half", glow: 0.7 }),
    // Con prisa: el rojo que parpadea y los ojos que van de un lado a otro, nerviosos.
    rush: (now) => ({ red: step(now, 250, 2) ? RED_TOP : null, shift: [0, -1, 0, 1][step(now, 650, 4)], brows: "worried" }),
  };

  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");

  function create(mito) {
    const c = document.createElement("canvas");
    c.id = "glyph";
    c.className = "glyph";
    c.setAttribute("aria-hidden", "true");
    mito.after(c);
    const island = document.getElementById("island");
    const ctx = c.getContext("2d");
    let size = 0;
    let dpr = 0;
    let blinkUntil = 0;
    let nextBlink = performance.now() + 2500;
    let timer = 0;
    let on = false;

    const copy = () => {
      for (const k of ["face", "act", "react", "fidget", "gaze", "night"]) {
        if (mito.dataset[k] != null) c.dataset[k] = mito.dataset[k];
        else delete c.dataset[k];
      }
      c.classList.toggle("hopping", mito.classList.contains("hopping"));
    };

    /** En el móvil con la isla recogida, a menos fotogramas y sin respirar (batería). */
    // Tampoco en el PC cuando descansa (data-rest, island.js).
    const saving = () => mito.dataset.rest !== undefined || (island?.classList.contains("phone") && island.dataset.state === "sleep");

    /** Lo que se ve ahora: qué celdas, de qué color y cuánta luz. */
    function frame(now) {
      const d = mito.dataset;
      const still = reduced.matches;
      const face = FACES[d.face] ?? FACES.idle;
      let eyes = face.eyes;
      let mouth = face.mouth;
      let brows = face.brows;
      let extra = [];
      let red = null;
      let shift = d.gaze != null ? 1 : 0;
      let glow = 1;
      let loop = false;
      let tuft = 6;

      // Lo que hace, con su secuencia.
      const act = !still && ACTS[d.act]?.(now);
      if (act) {
        loop = true;
        extra = act.lit ?? [];
        if (act.eyes) eyes = act.eyes;
        if (act.mouth) mouth = act.mouth;
        if (act.brows) brows = act.brows;
        if (act.red !== undefined) red = act.red;
        if (act.shift !== undefined) shift = act.shift;
        if (act.glow) glow = act.glow;
      }
      // Pensando: mira arriba, a un lado y a otro, y tres puntos que se encienden por turnos.
      if (!still && d.face === "think") {
        shift = [-1, 0, 1, 0][step(now, 600, 4)];
        extra = [...extra, ...[[[0, 8]], [[0, 8], [0, 9]], [[0, 8], [0, 9], [0, 10]], []][step(now, 300, 4)]];
        loop = true;
      }
      // Dormido: unas zetas que suben despacio.
      if (!still && d.face === "sleep") {
        extra = [...extra, ...[[[3, 9]], [[2, 10]], [[1, 9], [0, 10]], []][step(now, 700, 4)]];
        loop = true;
      }
      // Hablando, la boca se abre y se cierra.
      if (!still && face.talk) {
        mouth = step(now, 170, 2) ? "o" : "dot";
        loop = true;
      }

      // Las reacciones mandan sobre todo lo demás.
      if (d.react === "notif") {
        eyes = "big";
        mouth = "o";
        red = step(now, 200, 2) ? RED_TOP : null;
        loop = true;
      } else if (d.react === "party" || d.react === "poke") {
        eyes = "happy";
        mouth = "grin";
        if (d.react === "party") {
          loop = true;
          if (step(now, 160, 2)) extra = [...extra, [0, 0], [0, 10], [2, 0], [2, 10], [10, 0], [10, 10]];
        }
      } else if (d.react === "wake") {
        eyes = step(now, 300, 2) ? "open" : "half";
        loop = true;
      } else if (d.fidget === "yawn") {
        eyes = "closed";
        mouth = "open";
      }
      if (d.fidget === "look") {
        shift = step(now, 450, 4) < 2 ? -1 : 1;
        loop = true;
      }
      // El tupé: se mece despacio y, al botar, de un lado a otro deprisa.
      const boing = d.fidget === "boing" || d.react === "notif";
      if (boing) {
        tuft = step(now, 120, 2) ? 5 : 7;
        loop = true;
      } else if (!still && !saving()) tuft = [6, 6, 5, 6, 6, 7][step(now, 570, 6)];

      // Parpadea de vez en cuando (con los ojos abiertos).
      if ((eyes === "open" || eyes === "big" || eyes === "up" || eyes === "glasses") && !still) {
        if (now >= nextBlink) {
          blinkUntil = now + 130;
          nextBlink = now + 2600 + Math.random() * 4200;
        }
        if (now < blinkUntil) eyes = eyes === "glasses" ? "glasses" : "half";
      }
      // Respira: el cuerpo se enciende y se apaga despacio, como la luz de los Glyph (no en el móvil recogido).
      const breathing = !still && !saving();
      const breath = breathing ? 0.82 + 0.18 * Math.sin((now / 3400) * Math.PI * 2) : 1;

      const lit = [...EYES[eyes].map(([r, k]) => [r, Math.min(N - 1, Math.max(0, k + shift))]), ...MOUTH[mouth], ...(brows ? BROWS[brows] : []), ...extra];
      return { lit, red, dim: face.dim ?? 1, body: breath * glow, loop: loop || breathing, tuft };
    }

    function draw() {
      if (!size) return;
      const now = performance.now();
      const f = frame(now);
      const px = size * dpr;
      ctx.clearRect(0, 0, px, px);
      const p = px / N;
      const r = p * 0.36;
      const litSet = new Set(f.lit.map(([y, x]) => y * N + x));
      const redSet = new Set((f.red ?? []).map(([y, x]) => y * N + x));
      const dot = (y, x, color, alpha) => {
        ctx.globalAlpha = Math.min(1, alpha);
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(x * p + p / 2, y * p + p / 2, r, 0, Math.PI * 2);
        ctx.fill();
      };
      for (let y = 0; y < N; y++) {
        for (let x = 0; x < N; x++) {
          const k = y * N + x;
          const body = y === 0 ? x === f.tuft : BODY[y][x] === "#";
          if (redSet.has(k)) dot(y, x, "#d71921", 1);
          else if (litSet.has(k)) dot(y, x, "#ffffff", f.dim);
          else if (body) dot(y, x, "#ffffff", 0.28 * f.dim * f.body);
        }
      }
      ctx.globalAlpha = 1;
      schedule(f.loop);
    }

    // Se repinta a pocos fotogramas por segundo y solo si algo se mueve; en el móvil recogido, aún menos.
    function schedule(loop) {
      clearTimeout(timer);
      if (!on) return;
      timer = setTimeout(draw, !loop ? 2000 : saving() ? 260 : 90);
    }

    new MutationObserver(() => {
      copy();
      if (on) draw();
    }).observe(mito, { attributes: true, attributeFilter: ["data-face", "data-act", "data-react", "data-fidget", "data-gaze", "data-night", "class"] });
    copy();

    return {
      /** Dónde está Mito (el centro y el lado, en px de CSS): el canvas se pone ahí, a su tamaño. */
      place(x, y, s) {
        const ns = Math.max(11, Math.round(s));
        const nd = window.devicePixelRatio || 1;
        c.style.transform = `translate(${(x - ns / 2).toFixed(1)}px, ${(y - ns / 2).toFixed(1)}px)`;
        if (ns !== size || nd !== dpr) {
          size = ns;
          dpr = nd;
          c.width = Math.round(ns * nd);
          c.height = Math.round(ns * nd);
          c.style.width = `${ns}px`;
          c.style.height = `${ns}px`;
          if (on) draw();
        }
      },
      /** Encendido (estilo Nothing) o apagado: apagado no pinta ni gasta. */
      set(active) {
        if (active === on) return;
        on = active;
        if (on) draw();
        else clearTimeout(timer);
      },
    };
  }

  window.MitoGlyph = { create };
})();
