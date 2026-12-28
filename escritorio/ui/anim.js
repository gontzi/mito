// El movimiento de la isla, como la Dynamic Island: todo son muelles (SwiftUI .spring(response:dampingFraction:)),
// también al encoger, y siempre parten de donde está y a la velocidad que lleva: si cambia de idea a mitad, no hay
// frenazo ni salto. Crecer se pasa apenas un pelo (1 %: se nota viva, no se bambolea); encoger llega sin pasarse, que
// ahí un rebote parece un fallo. La isla entera usa el mismo en cada cambio (island.js, layout): el ancho, el alto,
// Mito y lo de dentro son un solo gesto. Sin DOM, para poder probarlo con node --test.

(function (root) {
  const GROW = { response: 0.42, damping: 0.82 };
  const SHRINK = { response: 0.34, damping: 1 };

  /** De a a b, según k (0 a 1; con el muelle, puede pasarse un pelo). */
  const lerp = (a, b, k) => a + (b - a) * k;
  /** Dónde va k entre from y to, de 0 a 1 y con los extremos suaves: lo que aparece mientras la isla se abre. */
  function ramp(k, from, to) {
    const t = Math.min(1, Math.max(0, (k - from) / (to - from)));
    return t * t * (3 - 2 * t);
  }

  /** Un valor que va a su destino con muelle, distinto al crecer y al encoger, sin perder la velocidad. */
  class Tracked {
    constructor(value, { grow = GROW, shrink = SHRINK, eps = 0.05 } = {}) {
      /** Lo bastante cerca para darlo por llegado (en px; en una escala, mucho menos). */
      this.eps = eps;
      this.value = value;
      this.target = value;
      this.velocity = 0;
      this.grow = grow;
      this.shrink = shrink;
      this.mode = "idle";
      this.set(grow);
    }

    set({ response, damping }) {
      this.omega = (2 * Math.PI) / response;
      this.zeta = damping;
    }

    get animating() {
      return this.mode !== "idle";
    }

    jump(v) {
      this.value = this.target = v;
      this.velocity = 0;
      this.mode = "idle";
    }

    /** Hacia v, desde donde está y con la velocidad que lleva; con `spring`, con ese muelle (si no, según crezca o encoja). */
    to(v, spring = null) {
      if (Math.abs(v - this.target) < 0.01 && this.mode !== "idle") return;
      if (Math.abs(v - this.value) < 0.01 && Math.abs(this.velocity) < 0.1) return this.jump(v);
      this.set(spring ?? (v >= this.value ? this.grow : this.shrink));
      this.target = v;
      this.mode = "spring";
    }

    /** Un empujón (px/s), para el rebote al soltar el dedo. */
    kick(velocity) {
      this.velocity += velocity;
      this.mode = "spring";
    }

    step(dt) {
      // Un paso hacia atrás (la hora del fotograma puede ser anterior a la del arranque) lo lanzaría muy lejos.
      if (this.mode !== "spring" || !(dt > 0)) return;
      // Integrado en trocitos: un fotograma perdido no lo desmanda.
      const steps = Math.max(1, Math.ceil(dt / (1 / 240)));
      const h = dt / steps;
      for (let i = 0; i < steps; i++) {
        const acc = this.omega * this.omega * (this.target - this.value) - 2 * this.zeta * this.omega * this.velocity;
        this.velocity += acc * h;
        this.value += this.velocity * h;
      }
      if (Math.abs(this.target - this.value) < this.eps && Math.abs(this.velocity) < this.eps * 10) this.jump(this.target);
    }
  }

  const api = { Tracked, GROW, SHRINK, lerp, ramp };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.AnselmoAnim = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
