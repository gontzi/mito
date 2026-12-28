// El ritmo de lo que no para: respirar, bailar, las barras de la música, el punto que late… En CSS, una animación sin
// fin va a la frecuencia de la pantalla (143 veces por segundo en un monitor de 144 Hz) y obliga a pintar la isla cada
// vez, todo el día: era casi todo lo que gastaba Mito, en el PC y en el móvil. Aquí esas animaciones se paran y se les
// adelanta el reloj a mano, a los fotogramas justos. Y cuando no pasa nada (rest), cada una termina su ciclo, se queda
// en su pose de reposo y no se pinta nada hasta la próxima vuelta suelta (burst).
// Las que tienen fin (saltar, saludar, los cambios de forma) siguen siendo del navegador, a toda su frecuencia.

(function (root) {
  /** Dónde se queda quieta cada una (de 0 a 1 de su ciclo), en una pose que se entienda sola; si no, al principio. */
  const REST = { pop: [0.5], pulse: [0.5], badge: [0.5], twinkle: [0.5], zap: [0.5], steer: [0.25, 0.75], blink: [0, 0.5], zzz: [0.35], note: [0.3], dots: [0.3], "blink-step": [0] };

  /** Lo que falta (en ciclos, más de 0 y hasta 1) desde `phase` hasta la próxima pose de reposo. */
  function untilRest(phase, rests = [0]) {
    return Math.min(...rests.map((r) => { const d = (((r - phase) % 1) + 1) % 1; return d < 1e-4 ? 1 : d; }));
  }

  /**
   * list(): las animaciones en marcha (document.getAnimations()). Las sin fin se adoptan: paradas para el navegador y
   * movidas desde aquí. seen(a): si se ve (lo de dentro de la isla cerrada no se mueve). now y later: el reloj (para
   * probarlo).
   */
  function createRitmo({ list, seen = () => true, now = () => performance.now(), later = (f, ms) => setTimeout(f, ms) }) {
    /** animación → hasta qué momento suyo llega antes de quedarse quieta (Infinity: no para; null: ya está quieta). */
    const all = new Map();
    let fps = 30;
    let resting = false;
    let timer = 0;
    let last = 0;

    const target = (a) => {
      const t = a.effect.getComputedTiming();
      // Aún en su espera inicial: hasta su pose de reposo del primer ciclo.
      const at = Math.max(a.currentTime ?? 0, t.delay);
      return at + untilRest((((at - t.delay) / t.duration) % 1 + 1) % 1, REST[a.animationName]) * t.duration;
    };

    const goal = (a) => (!seen(a) ? null : resting ? target(a) : Infinity);

    /** Las nuevas, a su ritmo; y las que ya no se ven, quietas (o al revés). Al empezar una y al cambiar la isla de forma. */
    function adopt() {
      for (const a of list()) {
        if (all.has(a)) {
          if (!seen(a)) all.set(a, null);
          else if (!resting) all.set(a, Infinity);
          continue;
        }
        if (!a.animationName) continue;
        const t = a.effect?.getComputedTiming();
        if (!t || t.iterations !== Infinity || !(t.duration > 0)) continue;
        const at = a.currentTime ?? 0;
        a.pause();
        a.currentTime = at;
        all.set(a, goal(a));
      }
      run();
    }

    function tick() {
      timer = 0;
      const t = now();
      const dt = Math.min(200, Math.max(0, t - last));
      last = t;
      for (const [a, end] of all) {
        // Quitada (cambió de cara, se escondió): el navegador ya la ha soltado.
        if (a.playState === "idle") all.delete(a);
        else if (end !== null) {
          const next = a.currentTime + dt;
          a.currentTime = Math.min(next, end);
          if (next >= end) all.set(a, null);
        }
      }
      run();
    }

    function run() {
      if (timer) return;
      let any = false;
      for (const end of all.values()) if (end !== null) any = true;
      if (!any) return;
      if (now() - last > 2000 / fps) last = now();
      timer = later(tick, 1000 / fps);
    }

    return {
      adopt,
      /** Sin parar, a esos fotogramas por segundo. */
      pace(n) {
        if (!resting && fps === n) return;
        fps = n;
        resting = false;
        for (const a of all.keys()) all.set(a, goal(a));
        run();
      },
      /** A descansar: cada una llega a su pose de reposo y se queda ahí. */
      rest(n = fps) {
        fps = n;
        if (resting) return;
        resting = true;
        for (const a of all.keys()) all.set(a, goal(a));
        run();
      },
      /** Descansando, una vuelta suelta: respira una vez y vuelve a quedarse quieta. */
      burst() {
        if (!resting) return;
        for (const [a, end] of all) if (end === null) all.set(a, goal(a));
        run();
      },
      get resting() { return resting; },
      /** ¿Se está moviendo algo? (para las pruebas) */
      get busy() { return Boolean(timer); },
      get size() { return all.size; },
    };
  }

  const api = { createRitmo, untilRest, REST };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.MitoRitmo = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
