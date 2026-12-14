import type { Edge } from "./bridge";

/** A rectangle in the overlay's CSS pixels. */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
  r: number;
}

export interface Area {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Gap between the bar and the edge of the work area. */
export const MARGIN = 10;

export const isSide = (edge: Edge) => edge === "left" || edge === "right";

/**
 * Places a shape of `w` × `h` against `edge` of `work`, centred on the dock point `t` (0..1 along
 * the edge) but never past either end of it.
 */
export function placeOnEdge(work: Area, edge: Edge, t: number, w: number, h: number, r: number): Box {
  const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi));
  if (isSide(edge)) {
    const cy = work.y + t * work.height;
    const y = clamp(cy - h / 2, work.y + MARGIN, work.y + work.height - MARGIN - h);
    const x = edge === "left" ? work.x + MARGIN : work.x + work.width - MARGIN - w;
    return { x, y, w, h, r };
  }
  const cx = work.x + t * work.width;
  const x = clamp(cx - w / 2, work.x + MARGIN, work.x + work.width - MARGIN - w);
  const y = edge === "top" ? work.y + MARGIN : work.y + work.height - MARGIN - h;
  return { x, y, w, h, r };
}

/** The edge and position along it that a point dropped at (`px`, `py`) snaps to. */
export function nearestDock(work: Area, px: number, py: number): { edge: Edge; t: number } {
  const d = {
    left: px - work.x,
    right: work.x + work.width - px,
    top: py - work.y,
    bottom: work.y + work.height - py,
  };
  // The long edges are the natural home, so the short ones need the pointer a bit closer.
  const bias = work.width > work.height ? { left: 1.25, right: 1.25, top: 1, bottom: 1 } : { left: 1, right: 1, top: 1.25, bottom: 1.25 };
  const edge = (Object.keys(d) as Edge[]).reduce((a, b) => (d[a] * bias[a] <= d[b] * bias[b] ? a : b));
  const t = isSide(edge) ? (py - work.y) / work.height : (px - work.x) / work.width;
  // Gentle magnet towards the middle, where most people want it.
  const snapped = Math.abs(t - 0.5) < 0.04 ? 0.5 : t;
  return { edge, t: Math.min(0.98, Math.max(0.02, snapped)) };
}

/**
 * A rounded rectangle whose corners are eased Béziers rather than circular arcs, so curves flow
 * into the straight sides (the "continuous corner" look). `squash` stretches it along the direction
 * of travel while it moves.
 */
export function roundedPath(b: Box) {
  const { x, y, w, h } = b;
  const r = Math.max(0, Math.min(b.r, w / 2, h / 2));
  const k = r * 0.5523 * 1.04;
  const R = x + w;
  const B = y + h;
  return [
    `M${x + r} ${y}`,
    `L${R - r} ${y}`,
    `C${R - r + k} ${y} ${R} ${y + r - k} ${R} ${y + r}`,
    `L${R} ${B - r}`,
    `C${R} ${B - r + k} ${R - r + k} ${B} ${R - r} ${B}`,
    `L${x + r} ${B}`,
    `C${x + r - k} ${B} ${x} ${B - r + k} ${x} ${B - r}`,
    `L${x} ${y + r}`,
    `C${x} ${y + r - k} ${x + r - k} ${y} ${x + r} ${y}`,
    "Z",
  ].join(" ");
}

type P = [number, number];
const at = (c: P, a: number, r: number): P => [c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)];
const dist = (a: P, b: P) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/**
 * The neck that joins two circles when they come close, as in a lava lamp: drawn on top of both
 * circles, the three read as one liquid shape. Past a certain distance the neck snaps and the
 * smaller drop flies free. After Hiroyuki Sato's metaball construction.
 */
export function metaballNeck(c1: P, r1: number, c2: P, r2: number, v = 0.55, handle = 2.4) {
  const d = dist(c1, c2);
  if (r1 <= 0 || r2 <= 0 || d > r1 + r2 * 4 || d <= Math.abs(r1 - r2)) return "";
  let u1 = 0;
  let u2 = 0;
  if (d < r1 + r2) {
    u1 = Math.acos((r1 * r1 + d * d - r2 * r2) / (2 * r1 * d));
    u2 = Math.acos((r2 * r2 + d * d - r1 * r1) / (2 * r2 * d));
  }
  const between = Math.atan2(c2[1] - c1[1], c2[0] - c1[0]);
  const spread = Math.acos(Math.max(-1, Math.min(1, (r1 - r2) / d)));
  const a1 = between + u1 + (spread - u1) * v;
  const a2 = between - u1 - (spread - u1) * v;
  const a3 = between + Math.PI - u2 - (Math.PI - u2 - spread) * v;
  const a4 = between - Math.PI + u2 + (Math.PI - u2 - spread) * v;
  const p1 = at(c1, a1, r1);
  const p2 = at(c1, a2, r1);
  const p3 = at(c2, a3, r2);
  const p4 = at(c2, a4, r2);
  const total = r1 + r2;
  const d2 = Math.min(v * handle, dist(p1, p3) / total) * Math.min(1, (d * 2) / total);
  const h1 = at(p1, a1 - Math.PI / 2, r1 * d2);
  const h2 = at(p2, a2 + Math.PI / 2, r1 * d2);
  const h3 = at(p3, a3 + Math.PI / 2, r2 * d2);
  const h4 = at(p4, a4 - Math.PI / 2, r2 * d2);
  const f = (p: P) => `${p[0].toFixed(2)} ${p[1].toFixed(2)}`;
  return `M${f(p1)} C${f(h1)} ${f(h3)} ${f(p3)} A${r2} ${r2} 0 ${d > r1 ? 1 : 0} 0 ${f(p4)} C${f(h4)} ${f(h2)} ${f(p2)} Z`;
}

/** Signed distance from a point to a rounded rectangle: negative inside, positive outside. */
function roundedRectSdf(b: Box, px: number, py: number): number {
  const r = Math.min(b.r, b.w / 2, b.h / 2);
  const qx = Math.abs(px - (b.x + b.w / 2)) - (b.w / 2 - r);
  const qy = Math.abs(py - (b.y + b.h / 2)) - (b.h / 2 - r);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

/**
 * The two small pieces that round off the sharp points where a circular cut-out meets the edge of a
 * panel. Each fillet is a circle of radius `f` that touches the panel's edge from the inside and the
 * cut-out from the outside; the piece between it, the edge and the cut-out is removed. Returns SVG
 * path data, empty when the cut-out does not cross the edge.
 */
export function biteFillets(b: Box, cx: number, cy: number, bite: number, f: number): string {
  if (bite <= 0.5 || b.w < 4 || b.h < 4) return "";
  const ring = bite + f;
  // Fillet centres lie on the circle of radius bite + f around the cut-out, at depth f inside the panel.
  const g = (a: number) => roundedRectSdf(b, cx + ring * Math.cos(a), cy + ring * Math.sin(a)) + f;
  const roots: number[] = [];
  const N = 96;
  let prevA = 0;
  let prevG = g(0);
  for (let i = 1; i <= N; i++) {
    const a = (i / N) * Math.PI * 2;
    const ga = g(a);
    if ((prevG < 0) !== (ga < 0)) {
      let lo = prevA;
      let hi = a;
      let glo = prevG;
      for (let k = 0; k < 24; k++) {
        const mid = (lo + hi) / 2;
        const gm = g(mid);
        if ((glo < 0) !== (gm < 0)) hi = mid;
        else {
          lo = mid;
          glo = gm;
        }
      }
      roots.push((lo + hi) / 2);
    }
    prevA = a;
    prevG = ga;
  }
  if (roots.length !== 2) return "";

  const parts: string[] = [];
  for (const a of roots) {
    const fx = cx + ring * Math.cos(a);
    const fy = cy + ring * Math.sin(a);
    // Outward normal of the panel's edge near the fillet.
    const e = 0.5;
    let nx = roundedRectSdf(b, fx + e, fy) - roundedRectSdf(b, fx - e, fy);
    let ny = roundedRectSdf(b, fx, fy + e) - roundedRectSdf(b, fx, fy - e);
    const nl = Math.hypot(nx, ny) || 1;
    nx /= nl;
    ny /= nl;
    const t1x = fx + nx * f;
    const t1y = fy + ny * f;
    const t2x = cx + (fx - cx) * (bite / ring);
    const t2y = cy + (fy - cy) * (bite / ring);
    const a1 = Math.atan2(t1y - fy, t1x - fx);
    const a2 = Math.atan2(t2y - fy, t2x - fx);
    let d = a2 - a1;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    const sweep = d > 0 ? 1 : 0;
    // Close the piece outside the panel and through the cut-out, where removing more changes nothing.
    const far = bite * 3;
    const p = (x: number, y: number) => `${x.toFixed(2)} ${y.toFixed(2)}`;
    parts.push(
      `M${p(t1x, t1y)}A${f} ${f} 0 0 ${sweep} ${p(t2x, t2y)}L${p(cx, cy)}L${p(cx + nx * far, cy + ny * far)}L${p(t1x + nx * far, t1y + ny * far)}Z`,
    );
  }
  return parts.join("");
}
