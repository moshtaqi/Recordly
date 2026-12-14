import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  defaultSettings,
  inApp,
  fileName,
  formatBytes,
  formatTime,
  invoke,
  listen,
  type Edge,
  type RecState,
  type SavedItem,
  type Settings,
} from "../ui/bridge";
import {
  IconCamera,
  IconClock,
  IconClose,
  IconCopy,
  IconFolder,
  IconGear,
  IconMic,
  IconMicOff,
  IconPause,
  IconPen,
  IconPin,
  IconPlay,
  IconPointer,
  IconRegion,
  IconScreen,
  IconSpeaker,
  IconStop,
  IconTrash,
  IconWindow,
} from "../ui/icons";
import { convertFileSrc } from "@tauri-apps/api/core";
import { isSide, metaballNeck, nearestDock, placeOnEdge, roundedPath, type Area, type Box, biteFillets } from "../ui/dock";
import { prefersReducedMotion, Spring } from "../ui/spring";
import "./notch.css";

type Mode = "rest" | "peek" | "menu" | "countdown" | "rec" | "recMenu" | "saving" | "saved" | "drag" | "stowed";
type Size = { w: number; h: number; r: number };

/** Sizes along a top or bottom edge. On a side edge the thin states turn upright and the menu becomes a column. */
const SIZES: Record<Exclude<Mode, "drag" | "stowed">, Size> = {
  rest: { w: 46, h: 8, r: 4 },
  peek: { w: 58, h: 10, r: 5 },
  menu: { w: 468, h: 164, r: 26 },
  countdown: { w: 184, h: 96, r: 28 },
  rec: { w: 150, h: 32, r: 16 },
  recMenu: { w: 404, h: 88, r: 28 },
  saving: { w: 150, h: 32, r: 16 },
  saved: { w: 460, h: 128, r: 26 },
};
const SIDE: Partial<Record<Mode, Size>> = {
  rest: { w: 8, h: 46, r: 4 },
  peek: { w: 10, h: 58, r: 5 },
  menu: { w: 158, h: 366, r: 26 },
};
/** While dragged the pill gathers into a drop. */
const DROP = 20;
/** The round close button tucked into the panel's corner. */
const CLOSE_R = 12;
/** The gap cut around it, so it reads as a separate button sitting in a notch of the panel. */
const CLOSE_GAP = 4;
/** How round the two points are where the cut-out meets the panel's edge. */
const CLOSE_FILLET = 6;

/**
 * Where the close button sits on a panel: on the corner that faces away from the screen edge, so it
 * never lands off screen. Top-left for a bar on the bottom or right, top-right on the left, and
 * bottom-left when the bar hangs from the top.
 */
function closeCenter(b: { x: number; y: number; w: number; h: number }, edge: Edge): [number, number] {
  // Well inside the corner, so the button reads as part of the panel rather than stuck onto it.
  const inset = 11;
  if (edge === "top") return [b.x + inset, b.y + b.h - inset];
  if (edge === "left") return [b.x + b.w - inset, b.y + inset];
  return [b.x + inset, b.y + inset];
}

/** How long the pointer rests on the pill before it opens. */
const DWELL = 260;

const idle: RecState = { phase: "idle", elapsedMs: 0, countdown: 0, micOn: false, micMuted: false };

const previewWork = (): Area => ({ x: 0, y: 0, width: window.innerWidth, height: window.innerHeight - 48 });

export default function Notch() {
  const [rec, setRec] = useState<RecState>(idle);
  const [saved, setSaved] = useState<SavedItem | null>(null);
  const [settings, setSettings] = useState<Settings>(defaultSettings);
  const [hovered, setHovered] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [opened, setOpened] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [fullscreen, setFullscreen] = useState(false);
  const [work, setWork] = useState<Area | null>(null);
  const [drag, setDrag] = useState<{ x: number; y: number } | null>(null);
  const [flying, setFlying] = useState(false);
  // Closed with the X: tucked away in the tray until the tray icon or the shortcut brings it back.
  const [stowed, setStowed] = useState(false);

  // --- Wiring to the Rust side -------------------------------------------------------------
  useEffect(() => {
    invoke<Settings>("settings_get").then((s) => s && setSettings(s));
    if (inApp) invoke<Area>("notch_work_area").then((a) => setWork(a && a.width > 0 ? a : previewWork()));
    else setWork(previewWork());
    const offs = [
      listen<boolean>("notch://hover", setHovered),
      listen<null>("notch://toggle", () => {
        setStowed((was) => {
          if (was) setOpened(true);
          else setOpened((o) => !o);
          return false;
        });
      }),
      listen<null>("notch://show", () => {
        setStowed(false);
        setOpened(true);
      }),
      listen<boolean>("notch://fullscreen", setFullscreen),
      listen<RecState>("rec://state", (s) => {
        setRec(s);
        if (s.phase !== "idle") setSaved(null);
      }),
      listen<SavedItem>("rec://saved", (item) => {
        setSaved(item);
        setOpened(false);
      }),
      listen<Settings>("settings://changed", setSettings),
      listen<string>("app://message", setMessage),
    ];
    // Preview mode: `?demo=menu|rec|saved|countdown&edge=left` shows a state without the app.
    const q = new URLSearchParams(location.search);
    const demo = q.get("demo");
    const edge = q.get("edge") as Edge | null;
    if (edge) setSettings((s) => ({ ...s, dockEdge: edge }));
    if (demo === "menu") setOpened(true);
    if (demo === "peek") setHovered(true);
    if (demo === "rec" || demo === "recMenu") {
      setRec({ ...idle, phase: "recording", elapsedMs: 83_000, micOn: true });
      if (demo === "recMenu") setOpened(true);
    }
    if (demo === "saved")
      setSaved({ kind: "video", path: "C:\\Videos\\Recordly\\Recording 2026-12-14 at 10.42.08.mp4", thumb: new URLSearchParams(location.search).get("thumb") ?? "", width: 1920, height: 1080, durationMs: 47_000, bytes: 38_400_000 });
    if (demo === "countdown") setRec({ ...idle, phase: "countdown", countdown: 3 });
    return () => offs.forEach((off) => off());
  }, []);

  // The timer counts locally between the backend's updates so it never stutters.
  useEffect(() => {
    if (rec.phase !== "recording") {
      setElapsed(rec.elapsedMs);
      return;
    }
    const start = performance.now() - rec.elapsedMs;
    const id = setInterval(() => setElapsed(performance.now() - start), 250);
    return () => clearInterval(id);
  }, [rec.phase, rec.elapsedMs]);

  // The saved card closes on its own unless the pointer is on it.
  useEffect(() => {
    if (!saved || hovered) return;
    const id = setTimeout(() => setSaved(null), 8000);
    return () => clearTimeout(id);
  }, [saved, hovered]);

  // The pill answers the pointer at once by swelling a little (peek), but only opens once the
  // pointer has rested on it, so passing over it on the way somewhere else does nothing. Closing
  // waits a little longer so a small overshoot does not close it.
  const [peek, setPeek] = useState(false);
  const [engaged, setEngaged] = useState(false);
  // Right after a drop the pointer is still on the pill; it should not spring open until the
  // pointer has left once.
  const justDropped = useRef(false);
  useEffect(() => {
    if (hovered && justDropped.current) return;
    if (!hovered) justDropped.current = false;
    if (hovered) {
      setPeek(true);
      const id = setTimeout(() => setEngaged(true), DWELL);
      return () => clearTimeout(id);
    }
    const id = setTimeout(() => {
      setEngaged(false);
      setPeek(false);
    }, 380);
    return () => clearTimeout(id);
  }, [hovered]);

  const busy = rec.phase === "recording" || rec.phase === "paused";
  const mode: Mode = useMemo(() => {
    if (drag) return "drag";
    if (stowed && rec.phase === "idle" && !saved) return "stowed";
    if (rec.phase === "countdown") return "countdown";
    if (rec.phase === "saving") return "saving";
    if (busy) return engaged || opened ? "recMenu" : "rec";
    if (saved) return "saved";
    if (rec.phase === "selecting") return "rest";
    if (settings.barMode === "open" || engaged || opened) return "menu";
    return peek ? "peek" : "rest";
  }, [drag, stowed, rec.phase, busy, engaged, opened, saved, peek, settings.barMode]);

  // Full-screen videos and games push the bar aside unless it is needed to stop a recording.
  // "Hidden" keeps it out of sight until the shortcut or the tray asks for it.
  const away = mode === "stowed" || (fullscreen && !busy && rec.phase !== "countdown" && !opened) || (settings.barMode === "hidden" && mode === "rest");
  useEffect(() => {
    if (fullscreen && !busy) setOpened(false);
  }, [fullscreen, busy]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpened(false);
        setSaved(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // --- Where the shape goes ------------------------------------------------------------------
  const edge = settings.dockEdge;
  const side = isSide(edge);
  const wide = mode === "saved" && saved?.kind === "image";
  const sizeOf = (m: Exclude<Mode, "drag" | "stowed">): Size => {
    const base = (side && SIDE[m]) || SIZES[m];
    return m === "saved" && wide ? { ...base, w: 548 } : base;
  };
  const target: Box | null = useMemo(() => {
    if (!work) return null;
    if (drag) return { x: drag.x - DROP / 2, y: drag.y - DROP / 2, w: DROP, h: DROP, r: DROP / 2 };
    if (mode === "stowed") {
      // Closing folds the panel into its close button, which then fades away.
      const m = sizeOf("menu");
      const [cx, cy] = closeCenter(placeOnEdge(work, edge, settings.dockOffset, m.w, m.h, m.r), edge);
      return { x: cx - CLOSE_R, y: cy - CLOSE_R, w: CLOSE_R * 2, h: CLOSE_R * 2, r: CLOSE_R };
    }
    const s = sizeOf(mode as Exclude<Mode, "drag" | "stowed">);
    return placeOnEdge(work, edge, settings.dockOffset, s.w, s.h, s.r);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [work, drag, mode, edge, settings.dockOffset, side, wide]);

  // --- Motion --------------------------------------------------------------------------------
  const shapeRef = useRef<SVGPathElement>(null);
  const trailRefs = [useRef<SVGCircleElement>(null), useRef<SVGCircleElement>(null)];
  const neckRefs = [useRef<SVGPathElement>(null), useRef<SVGPathElement>(null)];
  const wrapRef = useRef<HTMLDivElement>(null);
  const sp = useRef<null | Record<"x" | "y" | "w" | "h" | "r" | "t1x" | "t1y" | "t2x" | "t2y" | "close", Spring>>(null);
  const closeCircleRef = useRef<SVGCircleElement>(null);
  const biteRef = useRef<SVGCircleElement>(null);
  const filletRef = useRef<SVGPathElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const edgeRef = useRef(settings.dockEdge);
  edgeRef.current = settings.dockEdge;
  const goo = mode === "drag" || flying;
  // Read inside the frame loop, which is created once.
  const gooRef = useRef(goo);
  gooRef.current = goo;

  const draw = useCallback(
    (tgt: Box) => {
      const s = sp.current;
      if (!s) return;
      const cur: Box = { x: s.x.value, y: s.y.value, w: Math.max(0, s.w.value), h: Math.max(0, s.h.value), r: Math.max(0, s.r.value) };
      const path = shapeRef.current;
      if (path) {
        path.setAttribute("d", roundedPath(cur));
        // Squash and stretch along the direction of travel, only while it is dragged or thrown.
        // The centre's speed is used, not the corner's: opening on the bottom or right edge moves
        // the corner as the panel grows, and that must not read as travel.
        const vx = s.x.velocity + s.w.velocity / 2;
        const vy = s.y.velocity + s.h.velocity / 2;
        const speed = Math.hypot(vx, vy);
        const k = gooRef.current ? Math.min(0.1, speed / 14000) : 0;
        if (k > 0.01) {
          const a = (Math.atan2(vy, vx) * 180) / Math.PI;
          const cx = cur.x + cur.w / 2;
          const cy = cur.y + cur.h / 2;
          path.setAttribute("transform", `translate(${cx} ${cy}) rotate(${a}) scale(${1 + k} ${1 - k * 0.7}) rotate(${-a}) translate(${-cx} ${-cy})`);
        } else path.removeAttribute("transform");
      }
      const cx = cur.x + cur.w / 2;
      const cy = cur.y + cur.h / 2;
      const body: [number, number] = [cx, cy];
      const bodyR = Math.min(cur.w, cur.h) / 2;
      const drops = [
        [s.t1x, s.t1y, 0.42],
        [s.t2x, s.t2y, 0.26],
      ] as const;
      let prev: [number, number] = body;
      let prevR = bodyR;
      drops.forEach(([tx, ty, f], i) => {
        const c = trailRefs[i].current;
        const neck = neckRefs[i].current;
        const p: [number, number] = [tx.value, ty.value];
        const lag = Math.hypot(p[0] - cx, p[1] - cy);
        // Drops only show while they trail behind; caught up, they melt back into the body.
        const rad = gooRef.current ? Math.max(0, Math.min(Math.max(bodyR, 6) * f, lag * 0.3)) : 0;
        if (c) {
          c.setAttribute("cx", p[0].toFixed(2));
          c.setAttribute("cy", p[1].toFixed(2));
          c.setAttribute("r", rad.toFixed(2));
        }
        if (neck) neck.setAttribute("d", rad > 0.5 && prevR > 0.5 ? metaballNeck(prev, prevR, p, rad) : "");
        prev = p;
        prevR = rad;
      });
      // The close button rides on the corner of the moving panel and grows in once it has opened.
      const cr = Math.max(0, s.close.value);
      const [bx, by] = closeCenter(cur, edgeRef.current);
      for (const [el, rr] of [
        [closeCircleRef.current, cr],
        [biteRef.current, cr > 0.5 ? cr + CLOSE_GAP : 0],
      ] as const) {
        if (!el) continue;
        el.setAttribute("cx", bx.toFixed(2));
        el.setAttribute("cy", by.toFixed(2));
        el.setAttribute("r", rr.toFixed(2));
      }
      filletRef.current?.setAttribute("d", cr > 0.5 ? biteFillets(cur, bx, by, cr + CLOSE_GAP, CLOSE_FILLET) : "");
      const btn = closeBtnRef.current;
      if (btn) {
        btn.style.transform = `translate(${bx - CLOSE_R}px, ${by - CLOSE_R}px) scale(${Math.min(1, cr / CLOSE_R)})`;
        btn.style.opacity = String(Math.min(1, cr / CLOSE_R));
      }

      // Panel content sits at its final place; it is revealed through the moving shape.
      const wrap = wrapRef.current;
      if (wrap) {
        const top = cur.y - tgt.y;
        const left = cur.x - tgt.x;
        const right = tgt.x + tgt.w - (cur.x + cur.w);
        const bottom = tgt.y + tgt.h - (cur.y + cur.h);
        wrap.style.clipPath = `inset(${top}px ${right}px ${bottom}px ${left}px round ${cur.r}px)`;
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const hitRef = useRef<{ x: number; y: number; width: number; height: number } | null>(null);
  const setHit = useCallback((r: { x: number; y: number; width: number; height: number }) => {
    hitRef.current = r;
    if (inApp) invoke("notch_set_hit", { rect: r });
  }, []);
  // In the browser preview there is no cursor watcher in Rust, so the pointer is checked here.
  useEffect(() => {
    if (inApp) return;
    const move = (e: PointerEvent) => {
      const r = hitRef.current;
      setHovered(!!r && e.clientX >= r.x && e.clientX <= r.x + r.width && e.clientY >= r.y && e.clientY <= r.y + r.height);
    };
    window.addEventListener("pointermove", move);
    return () => window.removeEventListener("pointermove", move);
  }, []);

  useLayoutEffect(() => {
    if (!target) return;
    const cx = target.x + target.w / 2;
    const cy = target.y + target.h / 2;
    if (!sp.current) {
      sp.current = {
        x: new Spring(target.x),
        y: new Spring(target.y),
        w: new Spring(target.w),
        h: new Spring(target.h),
        r: new Spring(target.r),
        t1x: new Spring(cx),
        t1y: new Spring(cy),
        t2x: new Spring(cx),
        t2y: new Spring(cy),
        close: new Spring(0),
      };
    }
    const s = sp.current;
    const closing = target.w * target.h < s.w.target * s.h.target;
    const tune = (list: Spring[], response: number, damping: number) =>
      list.forEach((x) => {
        x.response = response;
        x.damping = damping;
      });
    if (mode === "drag") {
      // Follow the pointer closely, with a soft, wobbly body.
      tune([s.x, s.y], 0.14, 0.9);
      tune([s.w, s.h, s.r], 0.3, 0.86);
    } else if (flying) {
      // Thrown to the edge: a quick flight, then a splat that wobbles into the pill.
      tune([s.x, s.y], 0.34, 0.92);
      tune([s.w, s.h, s.r], 0.36, 0.84);
    } else if (closing) {
      tune([s.x, s.y, s.w, s.h, s.r], 0.28, 1);
    } else {
      // Opening has a little bounce; closing settles without one.
      tune([s.x, s.y, s.w, s.h, s.r], 0.38, 0.9);
    }
    tune([s.t1x, s.t1y], 0.1, 0.9);
    tune([s.t2x, s.t2y], 0.14, 0.9);
    s.x.target = target.x;
    s.y.target = target.y;
    s.w.target = target.w;
    s.h.target = target.h;
    s.r.target = target.r;
    s.close.target = mode === "menu" ? CLOSE_R : 0;
    s.close.response = mode === "menu" ? 0.34 : 0.16;
    s.close.damping = mode === "menu" ? 0.82 : 1;

    const canvas = { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight };
    const hitFor = (b: Box) => {
      if (away) return { x: 0, y: 0, width: 0, height: 0 };
      if (mode === "drag") return canvas;
      // The resting pill is thin; its hover target is not.
      // The resting pill is thin, so its hover target is wider; an open panel also takes the
      // close button that sits on its corner.
      const pad = mode === "rest" || mode === "peek" ? 12 : mode === "menu" ? CLOSE_R + CLOSE_GAP : 0;
      return { x: b.x - pad, y: b.y - pad, width: b.w + pad * 2, height: b.h + pad * 2 };
    };
    const union = (a: Box, b: Box): Box => {
      const x = Math.min(a.x, b.x);
      const y = Math.min(a.y, b.y);
      return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y, r: 0 };
    };
    setHit(hitFor(union({ x: s.x.value, y: s.y.value, w: s.w.value, h: s.h.value, r: 0 }, target)));

    if (prefersReducedMotion()) {
      Object.values(s).forEach((x) => x.snap());
      for (const x of [s.t1x, s.t2x]) x.snap(cx);
      for (const y of [s.t1y, s.t2y]) y.snap(cy);
      draw(target);
      setFlying(false);
      setHit(hitFor(target));
      return;
    }

    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      // The trailing drops chase the body's centre, wherever it is right now.
      s.t1x.target = s.t2x.target = s.x.value + s.w.value / 2;
      s.t1y.target = s.t2y.target = s.y.value + s.h.value / 2;
      Object.values(s).forEach((x) => x.step(dt));
      draw(target);
      if (mode !== "drag" && Object.values(s).every((x) => x.settled)) {
        Object.values(s).forEach((x) => x.snap());
        draw(target);
        setHit(hitFor(target));
        setFlying(false);
        return;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, mode, flying, away, draw, setHit]);

  // Moving the bar from Settings flies it there the same way a drag does.
  const lastDock = useRef(`${settings.dockEdge}:${settings.dockOffset}`);
  useEffect(() => {
    const key = `${settings.dockEdge}:${settings.dockOffset}`;
    if (key !== lastDock.current && sp.current) setFlying(true);
    lastDock.current = key;
  }, [settings.dockEdge, settings.dockOffset]);

  // --- Dragging ------------------------------------------------------------------------------
  const press = useRef<{ x: number; y: number; id: number } | null>(null);
  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest("button")) return;
    if (!["rest", "peek", "menu"].includes(mode) || settings.barMode === "open" && mode !== "menu") return;
    press.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
    wrapRef.current?.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const p = press.current;
    if (!p) return;
    if (drag || Math.hypot(e.clientX - p.x, e.clientY - p.y) > 5) {
      if (!drag) {
        setOpened(false);
        setEngaged(false);
      }
      setDrag({ x: e.clientX, y: e.clientY });
    }
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const p = press.current;
    press.current = null;
    wrapRef.current?.releasePointerCapture(e.pointerId);
    if (!p) return;
    if (!drag) {
      // A plain click on the pill opens it straight away.
      if (mode === "rest" || mode === "peek") setOpened(true);
      return;
    }
    const dock = nearestDock(work ?? previewWork(), e.clientX, e.clientY);
    const next = { ...settings, dockEdge: dock.edge, dockOffset: dock.t };
    lastDock.current = `${dock.edge}:${dock.t}`;
    setSettings(next);
    setFlying(true);
    setDrag(null);
    setPeek(false);
    setEngaged(false);
    justDropped.current = true;
    if (inApp) invoke("settings_set", { settings: next });
  };

  if (!work || !target) return <div className="overlay" />;

  const ghostDock = drag ? nearestDock(work, drag.x, drag.y) : null;
  const ghostSize = ghostDock ? (isSide(ghostDock.edge) ? SIDE.rest! : SIZES.rest) : null;
  const ghost = ghostDock && ghostSize ? placeOnEdge(work, ghostDock.edge, ghostDock.t, ghostSize.w, ghostSize.h, ghostSize.r) : null;
  const vertical = side && mode === "menu";

  return (
    <div className={`overlay edge-${edge}${away ? " is-away" : ""}${mode === "stowed" ? " is-stowed" : ""}${drag ? " is-dragging" : ""}`}>
      <svg className="bar-svg" width="100%" height="100%" aria-hidden="true">
        <defs>
          {/* The notch the close button sits in: a circle cut out of the panel's corner. */}
          <mask id="bite" maskUnits="userSpaceOnUse" x="0" y="0" width="100%" height="100%">
            <rect width="100%" height="100%" fill="#fff" />
            <circle ref={biteRef} r="0" fill="#000" />
            <path ref={filletRef} fill="#000" />
          </mask>
        </defs>
        {/* One group, so the outline glow wraps the body, its drops and the necks between them as a single shape. */}
        <g className={`bar-body${goo ? " is-goo" : ""}`}>
          <circle ref={trailRefs[1]} r="0" />
          <path ref={neckRefs[1]} />
          <circle ref={trailRefs[0]} r="0" />
          <path ref={neckRefs[0]} />
          <path ref={shapeRef} mask="url(#bite)" />
          <circle ref={closeCircleRef} r="0" className="close-disc" />
        </g>
      </svg>

      {ghost && <div className="ghost" style={{ left: ghost.x, top: ghost.y, width: ghost.w, height: ghost.h, borderRadius: ghost.r }} />}

      <div
        ref={wrapRef}
        className={`bar-content mode-${mode}`}
        style={{ left: target.x, top: target.y, width: target.w, height: target.h }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <div key={`${mode}-${vertical}`} className={`bar-inner mode-${mode}`}>
          {mode === "menu" && <Menu settings={settings} onSettings={setSettings} vertical={vertical} />}
          {mode === "countdown" && <Countdown value={rec.countdown} />}
          {mode === "rec" && <RecPill elapsed={elapsed} paused={false} />}
          {mode === "saving" && <SavingPill />}
          {mode === "recMenu" && <RecMenu rec={rec} elapsed={elapsed} />}
          {mode === "saved" && saved && <Saved item={saved} onClose={() => setSaved(null)} />}
        </div>
      </div>
      <button
        ref={closeBtnRef}
        className="bar-close"
        aria-label="Hide to the tray"
        title="Hide to the tray"
        tabIndex={mode === "menu" ? 0 : -1}
        style={{ pointerEvents: mode === "menu" ? "auto" : "none" }}
        onClick={() => {
          setOpened(false);
          setEngaged(false);
          setStowed(true);
        }}
        onPointerEnter={() => closeCircleRef.current?.classList.add("is-hot")}
        onPointerLeave={() => closeCircleRef.current?.classList.remove("is-hot")}
      >
        <IconClose size={11} />
      </button>
      {message && <Message text={message} box={target} edge={edge} onDone={() => setMessage(null)} />}
    </div>
  );
}

/** A problem worth telling, such as a taken shortcut, shown beside the bar for a few seconds. */
function Message({ text, box, edge, onDone }: { text: string; box: Box; edge: Edge; onDone: () => void }) {
  useEffect(() => {
    const id = setTimeout(onDone, 5200);
    return () => clearTimeout(id);
  }, [text, onDone]);
  const gap = 10;
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  const style: React.CSSProperties =
    edge === "bottom"
      ? { left: cx, top: box.y - gap, transform: "translate(-50%, -100%)" }
      : edge === "top"
        ? { left: cx, top: box.y + box.h + gap, transform: "translateX(-50%)" }
        : edge === "left"
          ? { left: box.x + box.w + gap, top: cy, transform: "translateY(-50%)" }
          : { left: box.x - gap, top: cy, transform: "translate(-100%, -50%)" };
  return (
    <div className="bar-message" style={style} role="status">
      {text}
    </div>
  );
}

// --- Panels -------------------------------------------------------------------------------

function Menu({ settings, onSettings, vertical }: { settings: Settings; onSettings: (s: Settings) => void; vertical: boolean }) {
  const toggle = (key: "mic" | "systemAudio" | "showInput") => {
    const next = { ...settings, [key]: !settings[key] };
    onSettings(next);
    invoke("settings_set", { settings: next });
  };

  return (
    <div className={`menu${vertical ? " is-vertical" : ""}`}>
      <div className="tiles">
        <Tile icon={<IconScreen size={22} />} label="Screen" hint="Record a display" onClick={() => invoke("rec_pick", { kind: "screen" })} />
        <Tile icon={<IconRegion size={22} />} label="Region" hint="Drag an area" onClick={() => invoke("rec_pick", { kind: "region" })} />
        <Tile icon={<IconWindow size={22} />} label="Window" hint="Follow one app" onClick={() => invoke("rec_pick", { kind: "window" })} />
        <Tile icon={<IconCamera size={22} />} label="Screenshot" hint="Capture and mark up" onClick={() => invoke("rec_pick", { kind: "shot" })} />
      </div>
      <div className="menu-foot">
        <div className="chips">
          <Chip on={settings.mic} onClick={() => toggle("mic")} icon={settings.mic ? <IconMic size={16} /> : <IconMicOff size={16} />} label="Mic" />
          <Chip on={settings.systemAudio} onClick={() => toggle("systemAudio")} icon={<IconSpeaker size={16} />} label="Sound" />
          <Chip on={settings.showInput} onClick={() => toggle("showInput")} icon={<IconPointer size={16} />} label="Clicks & keys" />
        </div>
        <div className="round-actions">
          <RoundButton label="Recent recordings" onClick={() => invoke("open_window", { name: "library" })}>
            <IconClock size={17} />
          </RoundButton>
          <RoundButton label="Settings" onClick={() => invoke("open_window", { name: "settings" })}>
            <IconGear size={17} />
          </RoundButton>
        </div>
      </div>
    </div>
  );
}

function Tile({ icon, label, hint, onClick }: { icon: React.ReactNode; label: string; hint: string; onClick: () => void }) {
  return (
    <button className="tile" onClick={onClick} title={hint}>
      <span className="tile-icon">{icon}</span>
      <span className="tile-label">{label}</span>
    </button>
  );
}

function Chip({ on, icon, label, onClick }: { on: boolean; icon: React.ReactNode; label: string; onClick: () => void }) {
  return (
    <button className="chip" data-on={on} onClick={onClick} role="switch" aria-checked={on} title={`${label}: ${on ? "on" : "off"}`}>
      {icon}
      <span>{label}</span>
    </button>
  );
}

function RoundButton({ label, onClick, children, strong }: { label: string; onClick: () => void; children: React.ReactNode; strong?: boolean }) {
  return (
    <button className={`round${strong ? " round-strong" : ""}`} onClick={onClick} title={label} aria-label={label}>
      {children}
    </button>
  );
}

function Countdown({ value }: { value: number }) {
  return (
    <div className="countdown">
      <span key={value} className="countdown-digit num">
        {value}
      </span>
      <button className="countdown-cancel" onClick={() => invoke("rec_cancel")}>
        Cancel
      </button>
    </div>
  );
}

function RecPill({ elapsed, paused }: { elapsed: number; paused: boolean }) {
  return (
    <div className="pill">
      <span className={`rec-dot${paused ? " is-paused" : ""}`} />
      <span className="pill-time num">{formatTime(elapsed)}</span>
    </div>
  );
}

function SavingPill() {
  return (
    <div className="pill">
      <span className="spinner" />
      <span className="pill-time">Saving</span>
    </div>
  );
}

function RecMenu({ rec, elapsed }: { rec: RecState; elapsed: number }) {
  const paused = rec.phase === "paused";
  return (
    <div className="rec-menu">
      <div className="rec-readout">
        <span className={`rec-dot${paused ? " is-paused" : ""}`} />
        <div>
          <div className="rec-time num">{formatTime(elapsed)}</div>
          <div className="rec-target">{paused ? "Paused" : (rec.target ?? "Recording")}</div>
        </div>
      </div>
      <div className="rec-actions">
        <RoundButton label="Discard recording" onClick={() => invoke("rec_discard")}>
          <IconTrash size={17} />
        </RoundButton>
        {rec.micOn && (
          <RoundButton label={rec.micMuted ? "Unmute microphone" : "Mute microphone"} onClick={() => invoke("rec_mute", { muted: !rec.micMuted })}>
            {rec.micMuted ? <IconMicOff size={17} /> : <IconMic size={17} />}
          </RoundButton>
        )}
        <RoundButton label={paused ? "Resume" : "Pause"} onClick={() => invoke(paused ? "rec_resume" : "rec_pause")}>
          {paused ? <IconPlay size={16} /> : <IconPause size={16} />}
        </RoundButton>
        <RoundButton label="Stop and save" onClick={() => invoke("rec_stop")} strong>
          <IconStop size={16} />
        </RoundButton>
      </div>
    </div>
  );
}

function Saved({ item, onClose }: { item: SavedItem; onClose: () => void }) {
  const video = item.kind === "video";
  return (
    <div className="saved">
      <button className="saved-thumb" onClick={() => invoke("open_path", { path: item.path })} title="Open">
        {item.thumb ? <img src={inApp ? convertFileSrc(item.thumb) : item.thumb} alt="" /> : <span className="saved-thumb-empty" />}
        {video && item.durationMs !== undefined && <span className="saved-duration num">{formatTime(item.durationMs)}</span>}
      </button>
      <div className="saved-main">
        <div className="saved-title">{video ? "Recording saved" : "Screenshot saved"}</div>
        <div className="saved-meta" title={item.path}>
          {fileName(item.path)}
        </div>
        <div className="saved-meta">
          {item.width} × {item.height} · {formatBytes(item.bytes)}
        </div>
        <div className="saved-actions">
          <button className="text-button primary" onClick={() => invoke("open_window", { name: video ? "editor" : "markup", path: item.path })}>
            <IconPen size={15} />
            {video ? "Edit" : "Mark up"}
          </button>
          <button className="text-button" onClick={() => invoke("copy_file", { path: item.path })}>
            <IconCopy size={15} />
            Copy
          </button>
          {!video && (
            <button className="text-button" onClick={() => invoke("open_window", { name: "pin", path: item.path })}>
              <IconPin size={15} />
              Pin
            </button>
          )}
          <button className="text-button" onClick={() => invoke("reveal_path", { path: item.path })}>
            <IconFolder size={15} />
            Show
          </button>
        </div>
      </div>
      <button className="saved-close" onClick={onClose} aria-label="Dismiss">
        <IconClose size={14} />
      </button>
    </div>
  );
}
