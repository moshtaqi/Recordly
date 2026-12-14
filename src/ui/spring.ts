/**
 * A damped spring, stepped once per animation frame. `response` is roughly the time in seconds to
 * settle and `damping` below 1 lets it overshoot a little, the way macOS sheets and the iPhone's
 * Dynamic Island do. Values match FastPopup's notch so the two apps move alike.
 */
export class Spring {
  value: number;
  target: number;
  velocity = 0;
  response = 0.42;
  damping = 0.78;

  constructor(value: number) {
    this.value = value;
    this.target = value;
  }

  step(dt: number) {
    const omega = (2 * Math.PI) / this.response;
    const k = omega * omega;
    const c = 2 * this.damping * omega;
    // Sub-steps keep a stiff spring stable when a frame arrives late.
    const n = Math.max(1, Math.ceil(dt / (1 / 240)));
    const h = dt / n;
    for (let i = 0; i < n; i++) {
      const force = -k * (this.value - this.target) - c * this.velocity;
      this.velocity += force * h;
      this.value += this.velocity * h;
    }
  }

  get settled() {
    return Math.abs(this.value - this.target) < 0.05 && Math.abs(this.velocity) < 0.05;
  }

  snap(v = this.target) {
    this.value = this.target = v;
    this.velocity = 0;
  }
}

export const prefersReducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
