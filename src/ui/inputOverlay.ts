/**
 * Draws recorded clicks and shortcuts over a video frame: a ring that ripples out where the mouse
 * went down, and a key badge at the bottom for shortcuts. Typing shows as a plain "Typing" badge,
 * because the letters themselves were never recorded.
 */

export type InputEvent =
  | { type: "down" | "up"; t: number; x: number; y: number; button: string }
  | { type: "move" | "scroll"; t: number; x: number; y: number }
  | { type: "key"; t: number; label: string }
  | { type: "typing"; t: number };

export interface InputLog {
  version: number;
  origin: { x: number; y: number };
  size: { width: number; height: number };
  events: InputEvent[];
}

const RIPPLE = 650;
const KEY_HOLD = 1300;

export function renderInput(ctx: CanvasRenderingContext2D, log: InputLog, t: number, width: number, height: number) {
  const sx = width / log.size.width;
  const sy = height / log.size.height;
  const unit = Math.max(1, Math.hypot(width, height) / 1500);

  ctx.save();
  for (const e of log.events) {
    if (e.type !== "down") continue;
    const age = t - e.t;
    if (age < 0 || age > RIPPLE) continue;
    const k = age / RIPPLE;
    const ease = 1 - (1 - k) ** 3;
    const x = (e.x - log.origin.x) * sx;
    const y = (e.y - log.origin.y) * sy;
    const r = (14 + 22 * ease) * unit;
    ctx.globalAlpha = 1 - k;
    ctx.lineWidth = 3 * unit;
    ctx.strokeStyle = e.button === "right" ? "rgb(255 255 255 / 0.95)" : "rgb(255 255 255 / 0.95)";
    ctx.shadowColor = "rgb(0 0 0 / 0.5)";
    ctx.shadowBlur = 6 * unit;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = (1 - k) * 0.35;
    ctx.fillStyle = "#fff";
    ctx.beginPath();
    ctx.arc(x, y, 10 * unit * (1 - k * 0.5), 0, Math.PI * 2);
    ctx.fill();
    if (e.button === "right") {
      // A right click gets a second, inner ring.
      ctx.globalAlpha = 1 - k;
      ctx.beginPath();
      ctx.arc(x, y, r * 0.55, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  ctx.restore();

  // The most recent key or typing burst still on screen.
  let last: InputEvent | null = null;
  for (const e of log.events) {
    if ((e.type === "key" || e.type === "typing") && e.t <= t && t - e.t < KEY_HOLD) last = e;
  }
  if (!last) return;
  const label = last.type === "key" ? last.label : "Typing…";
  const age = t - last.t;
  const fade = Math.min(1, age / 90, (KEY_HOLD - age) / 220);
  const size = Math.round(22 * unit);
  ctx.save();
  ctx.globalAlpha = Math.max(0, fade);
  ctx.font = `600 ${size}px "Segoe UI Variable Display", "Segoe UI", system-ui, sans-serif`;
  const w = ctx.measureText(label).width + size * 1.3;
  const h = size * 1.9;
  const x = (width - w) / 2;
  const y = height - h - size * 1.6 + (1 - Math.min(1, age / 140)) * size * 0.4;
  ctx.fillStyle = "rgb(0 0 0 / 0.82)";
  ctx.shadowColor = "rgb(0 0 0 / 0.4)";
  ctx.shadowBlur = size * 0.8;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, h * 0.32);
  ctx.fill();
  ctx.shadowColor = "transparent";
  ctx.strokeStyle = "rgb(255 255 255 / 0.14)";
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = "#f5f5f7";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(label, width / 2, y + h / 2 + size * 0.04);
  ctx.restore();
}

/** Clicks and keys as marks for the timeline. */
export function markers(log: InputLog | null) {
  if (!log) return [];
  return log.events.filter((e) => e.type === "down" || e.type === "key").map((e) => ({ t: e.t, kind: e.type === "down" ? "click" : "key" }));
}
