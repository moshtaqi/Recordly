/**
 * The notch outline, ported from FastPopup's NotchSurface. The shape hangs from the top edge: its
 * two top corners curve outwards into the screen edge ("shoulders") and its bottom corners are
 * rounded. Corners are eased Béziers that start a little before a plain arc would, so curves flow
 * into the straight edges the way Apple's continuous corners do.
 */
const PULL = 0.268;

type Pt = [number, number];

function corner(from: Pt, vertex: Pt, to: Pt) {
  const c1: Pt = [vertex[0] + (from[0] - vertex[0]) * PULL, vertex[1] + (from[1] - vertex[1]) * PULL];
  const c2: Pt = [vertex[0] + (to[0] - vertex[0]) * PULL, vertex[1] + (to[1] - vertex[1]) * PULL];
  return `C${c1[0]} ${c1[1]} ${c2[0]} ${c2[1]} ${to[0]} ${to[1]}`;
}

/** Outline of a notch `width` × `height` centred in a canvas `canvasWidth` wide. */
export function notchPath(canvasWidth: number, width: number, height: number, shoulder: number, radius: number) {
  const w = Math.max(0, width);
  const h = Math.max(0, height);
  const s = Math.min(Math.max(shoulder, 0), h);
  const x = (canvasWidth - w) / 2;
  const right = x + w;
  const bottom = h;
  // Eased corners reach slightly further than their radius.
  const c = Math.min(radius * 1.3, w / 2, h - s);

  return [
    `M${x - s} 0`,
    corner([x - s, 0], [x, 0], [x, s]),
    `L${x} ${bottom - c}`,
    corner([x, bottom - c], [x, bottom], [x + c, bottom]),
    `L${right - c} ${bottom}`,
    corner([right - c, bottom], [right, bottom], [right, bottom - c]),
    `L${right} ${s}`,
    corner([right, s], [right, 0], [right + s, 0]),
    "Z",
  ].join(" ");
}
