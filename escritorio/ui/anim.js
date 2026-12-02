// El movimiento de la isla, como la Dynamic Island (y Coucou, MIT, github.com/louis-cfm/coucou): crece con un
// muelle al estilo de SwiftUI (.spring(response: 0.42, dampingFraction: 0.82), apenas un rebote) y encoge con una
// curva de 340 ms sin rebote, cubic-bezier(.45, 0, .2, 1). Sin DOM, para poder probarlo con node --test.

(function (root) {
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  function cubicBezier(x1, y1, x2, y2) {
    const cx = (t) => 3 * (1 - t) ** 2 * t * x1 + 3 * (1 - t) * t * t * x2 + t ** 3;
    const cy = (t) => 3 * (1 - t) ** 2 * t * y1 + 3 * (1 - t) * t * t * y2 + t ** 3;
    return (x) => {
      let lo = 0;
      let hi = 1;
      let t = x;
      for (let i = 0; i < 14; i++) {
        if (cx(t) < x) lo = t;
        else hi = t;
        t = (lo + hi) / 2;
      }
      return cy(t);
    };
  }

  const closeCurve = cubicBezier(0.45, 0, 0.2, 1);
  const CLOSE_MS = 340;

  /** Un valor que va a su destino con muelle (al crecer) o con la curva (al encoger). */
  class Tracked {
    constructor(value, { response = 0.42, damping = 0.82 } = {}) {
      this.value = value;
      this.target = value;
      this.velocity = 0;
      this.omega = (2 * Math.PI) / response;
      this.zeta = damping;
      this.mode = "idle";
    }

    get animating() {
      return this.mode !== "idle";
    }

    jump(v) {
      this.value = this.target = v;
      this.velocity = 0;
      this.mode = "idle";
    }

    /** Hacia v: con muelle si crece, con la curva si encoge. */
    to(v, now) {
      if (Math.abs(v - this.target) < 0.01 && this.mode !== "idle") return;
      if (v >= this.value) {
        this.target = v;
        this.mode = "spring";
      } else {
        this.from = this.value;
        this.target = v;
        this.start = now;
        this.velocity = 0;
        this.mode = "curve";
      }
    }

    step(dt, now) {
      if (this.mode === "spring") {
        // Integrado en trocitos: un fotograma perdido no lo desmanda.
        const steps = Math.max(1, Math.ceil(dt / (1 / 240)));
        const h = dt / steps;
        for (let i = 0; i < steps; i++) {
          const acc = this.omega * this.omega * (this.target - this.value) - 2 * this.zeta * this.omega * this.velocity;
          this.velocity += acc * h;
          this.value += this.velocity * h;
        }
        if (Math.abs(this.target - this.value) < 0.05 && Math.abs(this.velocity) < 0.1) this.jump(this.target);
      } else if (this.mode === "curve") {
        const p = clamp((now - this.start) / CLOSE_MS, 0, 1);
        this.value = this.from + (this.target - this.from) * closeCurve(p);
        if (p >= 1) this.jump(this.target);
      }
    }
  }

  const api = { Tracked, cubicBezier, closeCurve, CLOSE_MS };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.AnselmoAnim = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
