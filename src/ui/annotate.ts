/**
 * Annotations shared by the screenshot markup window and the video editor. Everything is in the
 * picture's own pixels, and one canvas renderer draws them on screen and into exported files, so
 * what you see is exactly what gets saved.
 */

export type Tool = "select" | "arrow" | "rect" | "ellipse" | "line" | "pen" | "text" | "highlight" | "blur" | "step" | "spotlight";

export type Kind = Exclude<Tool, "select">;

export interface Ann {
  id: string;
  kind: Kind;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  /** Freehand points, for the pen. */
  points?: [number, number][];
  color: string;
  /** Stroke size step, 1–3. */
  size: 1 | 2 | 3;
  text?: string;
  /** Number shown in a step marker. */
  n?: number;
  /** Video only: when it shows, in milliseconds of the source video. */
  start?: number;
  end?: number;
}

/** Annotation colours. These mark up content, so they are the only colours in the app. */
export const COLORS = [
  { name: "Red", value: "#ff3b30" },
  { name: "Yellow", value: "#ffcc00" },
  { name: "Green", value: "#34c759" },
  { name: "Blue", value: "#0a84ff" },
  { name: "White", value: "#ffffff" },
  { name: "Black", value: "#000000" },
];

export const TOOLS: { tool: Tool; label: string; key: string }[] = [
  { tool: "select", label: "Select", key: "V" },
  { tool: "arrow", label: "Arrow", key: "A" },
  { tool: "rect", label: "Rectangle", key: "R" },
  { tool: "ellipse", label: "Ellipse", key: "O" },
  { tool: "line", label: "Line", key: "L" },
  { tool: "pen", label: "Pen", key: "P" },
  { tool: "text", label: "Text", key: "T" },
  { tool: "highlight", label: "Highlight", key: "H" },
  { tool: "blur", label: "Blur", key: "B" },
  { tool: "step", label: "Numbered step", key: "N" },
  { tool: "spotlight", label: "Spotlight", key: "S" },
];

let counter = 0;
export const newId = () => `a${Date.now().toString(36)}${(counter++).toString(36)}`;

/** Stroke width in picture pixels: grows with the picture so marks look the same at any size. */
export function strokeOf(a: Pick<Ann, "size">, base: number) {
  return base * [0, 0.7, 1, 1.6][a.size];
}

/** A size that suits the picture: about 0.28% of its diagonal, never below 3 px. */
export function baseFor(width: number, height: number) {
  return Math.max(3, Math.hypot(width, height) * 0.0028);
}

export function box(a: Ann) {
  return { x: Math.min(a.x1, a.x2), y: Math.min(a.y1, a.y2), w: Math.abs(a.x2 - a.x1), h: Math.abs(a.y2 - a.y1) };
}

export function visibleAt(a: Ann, t?: number) {
  if (t === undefined || a.start === undefined || a.end === undefined) return true;
  return t >= a.start && t < a.end;
}

/** Fade for video annotations: 160 ms in and out. */
function fadeAt(a: Ann, t?: number) {
  if (t === undefined || a.start === undefined || a.end === undefined) return 1;
  const d = 160;
  return Math.max(0, Math.min(1, (t - a.start) / d, (a.end - t) / d));
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, rr);
}

/** A tapered arrow: thin at the tail, wide at the head, filled as one shape. */
function arrow(ctx: CanvasRenderingContext2D, a: Ann, base: number) {
  const len = Math.hypot(a.x2 - a.x1, a.y2 - a.y1);
  if (len < 2) return;
  const w = strokeOf(a, base);
  const head = Math.min(len * 0.45, w * 5.2);
  const ang = Math.atan2(a.y2 - a.y1, a.x2 - a.x1);
  const cos = Math.cos(ang);
  const sin = Math.sin(ang);
  const p = (along: number, across: number): [number, number] => [a.x1 + cos * along - sin * across, a.y1 + sin * along + cos * across];
  const shaft = len - head * 0.82;
  const pts = [p(0, -w * 0.25), p(shaft, -w * 0.72), p(len - head, -head * 0.62), p(len, 0), p(len - head, head * 0.62), p(shaft, w * 0.72), p(0, w * 0.25)];
  ctx.beginPath();
  ctx.moveTo(...pts[0]);
  for (const q of pts.slice(1)) ctx.lineTo(...q);
  ctx.closePath();
  ctx.lineJoin = "round";
  ctx.fill();
  ctx.lineWidth = w * 0.35;
  ctx.strokeStyle = ctx.fillStyle;
  ctx.stroke();
}

function pixelate(ctx: CanvasRenderingContext2D, source: CanvasImageSource, a: Ann, scratch: HTMLCanvasElement) {
  const b = box(a);
  if (b.w < 2 || b.h < 2) return;
  // Mosaic rather than blur: a blur can sometimes be reversed, big blocks cannot.
  const cell = Math.max(10, Math.round(Math.min(b.w, b.h) / 10));
  const sw = Math.max(1, Math.round(b.w / cell));
  const sh = Math.max(1, Math.round(b.h / cell));
  scratch.width = sw;
  scratch.height = sh;
  const s = scratch.getContext("2d")!;
  s.imageSmoothingEnabled = true;
  s.drawImage(source, b.x, b.y, b.w, b.h, 0, 0, sw, sh);
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  roundRect(ctx, b.x, b.y, b.w, b.h, Math.min(8, b.w / 8));
  ctx.clip();
  ctx.drawImage(scratch, 0, 0, sw, sh, b.x, b.y, b.w, b.h);
  ctx.restore();
}

export function fontFor(a: Ann, base: number) {
  return Math.round(base * [0, 5, 7, 10][a.size]);
}

const FONT = `"Segoe UI Variable Display", "Segoe UI", system-ui, sans-serif`;

export function textBox(ctx: CanvasRenderingContext2D, a: Ann, base: number) {
  const size = fontFor(a, base);
  ctx.font = `600 ${size}px ${FONT}`;
  const lines = (a.text || " ").split("\n");
  const width = Math.max(...lines.map((l) => ctx.measureText(l).width), size * 0.5);
  const padX = size * 0.45;
  const padY = size * 0.28;
  return { size, lines, w: width + padX * 2, h: lines.length * size * 1.22 + padY * 2, padX, padY };
}

/** Dark text on light colours, white text on the rest. */
function inkFor(color: string) {
  return ["#ffffff", "#ffcc00", "#34c759"].includes(color) ? "#000" : "#fff";
}

export interface RenderOptions {
  /** Video time in ms; omit for screenshots. */
  t?: number;
  /** Hide one annotation (the text being typed is shown by the text box instead). */
  skip?: string;
}

/**
 * Draws `source` and every annotation onto `ctx`, which must be the size of the source.
 * Order matters: hiding comes first, then dimming, then marks, so marks stay readable.
 */
export function render(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  width: number,
  height: number,
  anns: Ann[],
  opts: RenderOptions = {},
  scratch: HTMLCanvasElement = document.createElement("canvas"),
) {
  const base = baseFor(width, height);
  ctx.save();
  ctx.clearRect(0, 0, width, height);
  ctx.drawImage(source, 0, 0, width, height);

  const shown = anns.filter((a) => a.id !== opts.skip && visibleAt(a, opts.t));

  for (const a of shown.filter((a) => a.kind === "blur")) {
    ctx.globalAlpha = 1;
    pixelate(ctx, source, a, scratch);
  }

  const spots = shown.filter((a) => a.kind === "spotlight");
  if (spots.length) {
    const fade = Math.max(...spots.map((a) => fadeAt(a, opts.t)));
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, width, height);
    for (const a of spots) {
      const b = box(a);
      ctx.roundRect(b.x, b.y, b.w, b.h, Math.min(14, b.w / 6, b.h / 6));
    }
    ctx.fillStyle = `rgb(0 0 0 / ${0.6 * fade})`;
    ctx.fill("evenodd");
    ctx.restore();
  }

  for (const a of shown) {
    if (a.kind === "blur" || a.kind === "spotlight") continue;
    ctx.save();
    ctx.globalAlpha = fadeAt(a, opts.t);
    ctx.fillStyle = a.color;
    ctx.strokeStyle = a.color;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    const w = strokeOf(a, base);
    // A soft shadow keeps marks visible on any background.
    if (a.kind !== "highlight") {
      ctx.shadowColor = "rgb(0 0 0 / 0.35)";
      ctx.shadowBlur = w * 1.4;
      ctx.shadowOffsetY = w * 0.3;
    }
    const b = box(a);
    switch (a.kind) {
      case "arrow":
        arrow(ctx, a, base);
        break;
      case "line":
        ctx.lineWidth = w;
        ctx.beginPath();
        ctx.moveTo(a.x1, a.y1);
        ctx.lineTo(a.x2, a.y2);
        ctx.stroke();
        break;
      case "rect":
        ctx.lineWidth = w;
        roundRect(ctx, b.x, b.y, b.w, b.h, w * 1.6);
        ctx.stroke();
        break;
      case "ellipse":
        ctx.lineWidth = w;
        ctx.beginPath();
        ctx.ellipse(b.x + b.w / 2, b.y + b.h / 2, b.w / 2, b.h / 2, 0, 0, Math.PI * 2);
        ctx.stroke();
        break;
      case "pen": {
        const pts = a.points ?? [];
        if (pts.length < 2) break;
        ctx.lineWidth = w;
        ctx.beginPath();
        ctx.moveTo(...pts[0]);
        // Smooth through midpoints so a shaky hand still draws a clean line.
        for (let i = 1; i < pts.length - 1; i++) {
          const [x, y] = pts[i];
          const [nx, ny] = pts[i + 1];
          ctx.quadraticCurveTo(x, y, (x + nx) / 2, (y + ny) / 2);
        }
        ctx.lineTo(...pts[pts.length - 1]);
        ctx.stroke();
        break;
      }
      case "highlight":
        // Plain translucent fill: a multiply blend vanishes on dark screens.
        ctx.globalAlpha *= 0.38;
        roundRect(ctx, b.x, b.y, b.w, b.h, Math.min(6, b.h / 4));
        ctx.fill();
        break;
      case "step": {
        const r = fontFor({ ...a, size: a.size }, base) * 0.85;
        ctx.beginPath();
        ctx.arc(a.x1, a.y1, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.shadowColor = "transparent";
        ctx.fillStyle = inkFor(a.color);
        ctx.font = `700 ${Math.round(r * 1.15)}px ${FONT}`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(String(a.n ?? 1), a.x1, a.y1 + r * 0.05);
        break;
      }
      case "text": {
        const tb = textBox(ctx, a, base);
        // Text sits on a pill of its colour, so it reads on busy screens.
        roundRect(ctx, a.x1, a.y1, tb.w, tb.h, tb.size * 0.32);
        ctx.fill();
        ctx.shadowColor = "transparent";
        ctx.fillStyle = inkFor(a.color);
        ctx.textBaseline = "top";
        tb.lines.forEach((line, i) => ctx.fillText(line, a.x1 + tb.padX, a.y1 + tb.padY + i * tb.size * 1.22 + tb.size * 0.06));
        break;
      }
    }
    ctx.restore();
  }
  ctx.restore();
}

/** The box an annotation occupies, for selecting and moving it. */
export function bounds(ctx: CanvasRenderingContext2D, a: Ann, width: number, height: number) {
  const base = baseFor(width, height);
  if (a.kind === "text") {
    const tb = textBox(ctx, a, base);
    return { x: a.x1, y: a.y1, w: tb.w, h: tb.h };
  }
  if (a.kind === "step") {
    const r = fontFor(a, base) * 0.85;
    return { x: a.x1 - r, y: a.y1 - r, w: r * 2, h: r * 2 };
  }
  if (a.kind === "pen" && a.points?.length) {
    const xs = a.points.map((p) => p[0]);
    const ys = a.points.map((p) => p[1]);
    const x = Math.min(...xs);
    const y = Math.min(...ys);
    return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
  }
  return box(a);
}

function distToSegment(px: number, py: number, a: Ann) {
  const dx = a.x2 - a.x1;
  const dy = a.y2 - a.y1;
  const l2 = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((px - a.x1) * dx + (py - a.y1) * dy) / l2));
  return Math.hypot(px - (a.x1 + t * dx), py - (a.y1 + t * dy));
}

/** The front-most annotation under a point, if any. `slack` is in picture pixels. */
export function hitTest(ctx: CanvasRenderingContext2D, anns: Ann[], x: number, y: number, width: number, height: number, slack: number, t?: number) {
  for (let i = anns.length - 1; i >= 0; i--) {
    const a = anns[i];
    if (!visibleAt(a, t)) continue;
    if (a.kind === "arrow" || a.kind === "line") {
      if (distToSegment(x, y, a) <= slack + strokeOf(a, baseFor(width, height))) return a;
      continue;
    }
    if (a.kind === "pen" && a.points) {
      if (a.points.some(([px, py]) => Math.hypot(px - x, py - y) <= slack * 1.5)) return a;
      continue;
    }
    const b = bounds(ctx, a, width, height);
    if (x >= b.x - slack && y >= b.y - slack && x <= b.x + b.w + slack && y <= b.y + b.h + slack) return a;
  }
  return null;
}

export function moved(a: Ann, dx: number, dy: number): Ann {
  return {
    ...a,
    x1: a.x1 + dx,
    y1: a.y1 + dy,
    x2: a.x2 + dx,
    y2: a.y2 + dy,
    points: a.points?.map(([x, y]) => [x + dx, y + dy]),
  };
}

/** Undo history: a stack of whole annotation lists, small enough at these sizes. */
export class History {
  private past: Ann[][] = [];
  private future: Ann[][] = [];
  push(state: Ann[]) {
    this.past.push(state);
    if (this.past.length > 200) this.past.shift();
    this.future = [];
  }
  undo(current: Ann[]) {
    const prev = this.past.pop();
    if (!prev) return null;
    this.future.push(current);
    return prev;
  }
  redo(current: Ann[]) {
    const next = this.future.pop();
    if (!next) return null;
    this.past.push(current);
    return next;
  }
  get canUndo() {
    return this.past.length > 0;
  }
  get canRedo() {
    return this.future.length > 0;
  }
}
