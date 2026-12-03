// El movimiento de la isla, como la Dynamic Island: todo son muelles (SwiftUI .spring(response:dampingFraction:)),
// también al encoger, y siempre parten de donde está y a la velocidad que lleva: si cambia de idea a mitad, no hay
// frenazo ni salto. Al crecer, un rebote que se ve (como la del iPhone al abrir una actividad); al encoger, rápido y
// casi sin pasarse. Sin DOM, para poder probarlo con node --test.

(function (root) {
  /** Crecer: la isla se pasa un poco y vuelve. Encoger: vuelve a su sitio sin rebote que se note. */
  const GROW = { response: 0.5, damping: 0.72 };
  const SHRINK = { response: 0.4, damping: 0.9 };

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

    /** Hacia v, desde donde está y con la velocidad que lleva. */
    to(v) {
      if (Math.abs(v - this.target) < 0.01 && this.mode !== "idle") return;
      if (Math.abs(v - this.value) < 0.01 && Math.abs(this.velocity) < 0.1) return this.jump(v);
      this.set(v >= this.value ? this.grow : this.shrink);
      this.target = v;
      this.mode = "spring";
    }

    /** Un empujón (px/s), para el rebote al soltar el dedo. */
    kick(velocity) {
      this.velocity += velocity;
      this.mode = "spring";
    }

    step(dt) {
      if (this.mode !== "spring") return;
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

  const api = { Tracked, GROW, SHRINK };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.AnselmoAnim = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
