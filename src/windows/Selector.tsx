import { useEffect, useMemo, useRef, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { inApp, invoke } from "../ui/bridge";
import "./selector.css";

/** One overlay per monitor. Everything here is in this overlay's CSS pixels until it is sent. */

interface Monitor {
  index: number;
  x: number;
  y: number;
  width: number;
  height: number;
  scale: number;
  name: string;
  primary: boolean;
}

interface Win {
  hwnd: number;
  title: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

interface Info {
  kind: "screen" | "region" | "window" | "shot";
  monitor: Monitor;
  windows: Win[];
  still?: string | null;
}

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

type Drag =
  | { type: "draw"; x0: number; y0: number }
  | { type: "move"; dx: number; dy: number }
  | { type: "resize"; edge: string; start: Box; x0: number; y0: number };

const MIN = 16;

/** A stand-in for the browser preview, so the overlay can be looked at without the app. */
const previewInfo: Info = {
  kind: (new URLSearchParams(location.search).get("kind") as Info["kind"]) ?? "region",
  monitor: { index: 0, x: 0, y: 0, width: 1920, height: 1080, scale: 1, name: "DISPLAY1", primary: true },
  windows: [{ hwnd: 1, title: "Untitled — Notepad", x: 380, y: 160, width: 820, height: 560 }],
};

function norm(a: { x: number; y: number }, b: { x: number; y: number }): Box {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) };
}

export default function Selector() {
  const [info, setInfo] = useState<Info | null>(inApp ? null : previewInfo);
  // Outside the app, `?info=` loads a demo screen: its windows and its still.
  useEffect(() => {
    const demo = new URLSearchParams(location.search).get("info");
    if (!inApp && demo) fetch(demo).then((r) => r.json()).then(setInfo);
  }, []);
  const [box, setBox] = useState<Box | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [pointer, setPointer] = useState<{ x: number; y: number } | null>(null);
  const [stillReady, setStillReady] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!inApp) return;
    invoke<Info>("selector_info").then(setInfo);
  }, []);

  const kind = info?.kind;
  const scale = info?.monitor.scale ?? 1;
  const viewW = info ? info.monitor.width / scale : 0;
  const viewH = info ? info.monitor.height / scale : 0;

  // Front-most window under the pointer, for window picking and click-to-capture screenshots.
  const hoverWin = useMemo(() => {
    if (!info || !pointer || box || drag) return null;
    if (kind !== "window" && kind !== "shot") return null;
    return info.windows.find((w) => pointer.x >= w.x && pointer.y >= w.y && pointer.x < w.x + w.width && pointer.y < w.y + w.height) ?? null;
  }, [info, pointer, box, drag, kind]);

  const cancel = () => invoke("selector_cancel");

  const send = (b: Box) => {
    if (!info) return;
    const px = (v: number) => Math.round(v * scale);
    invoke("selector_done", {
      choice: { type: "region", index: info.monitor.index, x: px(b.x), y: px(b.y), width: px(b.w), height: px(b.h) },
    });
  };

  const sendWindow = (w: Win) => invoke("selector_done", { choice: { type: "window", hwnd: w.hwnd, title: w.title } });
  const sendScreen = () => info && invoke("selector_done", { choice: { type: "monitor", index: info.monitor.index } });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        if (box && kind !== "shot") setBox(null);
        else cancel();
      } else if (e.key === "Enter") {
        if (box) send(box);
        else if (kind === "screen" || kind === "shot") sendScreen();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const at = (e: React.PointerEvent) => {
    const r = root.current!.getBoundingClientRect();
    return { x: Math.max(0, Math.min(viewW, e.clientX - r.left)), y: Math.max(0, Math.min(viewH, e.clientY - r.top)) };
  };

  const onDown = (e: React.PointerEvent) => {
    if (e.button !== 0 || !info) return;
    if (kind === "screen") return;
    const p = at(e);
    (e.target as Element).setPointerCapture?.(e.pointerId);
    const edge = (e.target as HTMLElement).dataset.edge;
    if (edge && box) {
      setDrag({ type: "resize", edge, start: box, x0: p.x, y0: p.y });
      return;
    }
    if (box && p.x >= box.x && p.y >= box.y && p.x <= box.x + box.w && p.y <= box.y + box.h) {
      setDrag({ type: "move", dx: p.x - box.x, dy: p.y - box.y });
      return;
    }
    setBox(null);
    setDrag({ type: "draw", x0: p.x, y0: p.y });
  };

  const onMove = (e: React.PointerEvent) => {
    const p = at(e);
    setPointer(p);
    if (!drag) return;
    if (drag.type === "draw") {
      setBox(norm({ x: drag.x0, y: drag.y0 }, p));
    } else if (drag.type === "move" && box) {
      setBox({ ...box, x: Math.max(0, Math.min(viewW - box.w, p.x - drag.dx)), y: Math.max(0, Math.min(viewH - box.h, p.y - drag.dy)) });
    } else if (drag.type === "resize") {
      const s = drag.start;
      let { x, y } = s;
      let r = s.x + s.w;
      let b = s.y + s.h;
      const dx = p.x - drag.x0;
      const dy = p.y - drag.y0;
      if (drag.edge.includes("w")) x = Math.min(r - MIN, s.x + dx);
      if (drag.edge.includes("e")) r = Math.max(x + MIN, s.x + s.w + dx);
      if (drag.edge.includes("n")) y = Math.min(b - MIN, s.y + dy);
      if (drag.edge.includes("s")) b = Math.max(y + MIN, s.y + s.h + dy);
      setBox({ x, y, w: r - x, h: b - y });
    }
  };

  const onUp = (e: React.PointerEvent) => {
    if (!drag) {
      if (kind === "screen") sendScreen();
      return;
    }
    const wasDraw = drag.type === "draw";
    setDrag(null);
    const small = !box || box.w < MIN || box.h < MIN;
    if (wasDraw && small) {
      setBox(null);
      // A click without a drag picks the window under the pointer.
      const p = at(e);
      const w = info?.windows.find((w) => p.x >= w.x && p.y >= w.y && p.x < w.x + w.width && p.y < w.y + w.height);
      if (w && (kind === "window" || kind === "shot")) sendWindow(w);
      else if (kind === "shot") sendScreen();
      return;
    }
    // Screenshots are taken the moment the mouse is let go, as on a Mac.
    if (kind === "shot" && box && wasDraw) send(box);
  };

  if (!info) return <div className="sel" />;

  const showBox = box && kind !== "window";
  const cut = showBox ? box : hoverWin ? { x: hoverWin.x, y: hoverWin.y, w: hoverWin.width, h: hoverWin.height } : null;
  const physical = (v: number) => Math.round(v * scale);
  const hint =
    kind === "screen"
      ? "Click to record this display"
      : kind === "window"
        ? "Click a window to record it"
        : kind === "shot"
          ? "Drag to capture an area, click a window, or press Enter for the whole screen"
          : "Drag to choose an area";

  const still = info.still ? (inApp ? `${convertFileSrc(info.still)}?t=${Date.now()}` : info.still) : null;

  return (
    <div
      ref={root}
      className={`sel sel--${kind}${drag ? " is-dragging" : ""}${kind === "screen" ? " is-screen" : ""}`}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onContextMenu={(e) => {
        e.preventDefault();
        cancel();
      }}
    >
      {still && <img className={`sel-still${stillReady ? " is-ready" : ""}`} src={still} alt="" draggable={false} onLoad={() => setStillReady(true)} />}

      {cut && (
        <>
          <div className="sel-dim" style={{ left: 0, top: 0, right: 0, height: cut.y }} />
          <div className="sel-dim" style={{ left: 0, top: cut.y + cut.h, right: 0, bottom: 0 }} />
          <div className="sel-dim" style={{ left: 0, top: cut.y, width: cut.x, height: cut.h }} />
          <div className="sel-dim" style={{ left: cut.x + cut.w, top: cut.y, right: 0, height: cut.h }} />
        </>
      )}
      {cut ? (
        <div className={`sel-cut${hoverWin && !showBox ? " is-window" : ""}`} style={{ left: cut.x, top: cut.y, width: cut.w, height: cut.h }}>
          {showBox && !drag && kind !== "shot" &&
            ["n", "s", "e", "w", "nw", "ne", "sw", "se"].map((edge) => <i key={edge} className={`sel-handle sel-handle--${edge}`} data-edge={edge} />)}
          <span className={`sel-size num${cut.y < 40 ? " is-inside" : ""}`}>
            {hoverWin && !showBox ? hoverWin.title : `${physical(cut.w)} × ${physical(cut.h)}`}
          </span>
        </div>
      ) : (
        <div className={`sel-shade${kind === "screen" ? " is-screen" : ""}`} />
      )}

      {kind !== "screen" && kind !== "window" && pointer && !box && !drag && (
        <>
          <div className="sel-cross sel-cross--h" style={{ top: pointer.y }} />
          <div className="sel-cross sel-cross--v" style={{ left: pointer.x }} />
        </>
      )}

      {kind === "screen" && (
        <div className="sel-display">
          <div className="sel-display-name">{info.monitor.primary ? "Main display" : `Display ${info.monitor.index + 1}`}</div>
          <div className="sel-display-size num">
            {info.monitor.width} × {info.monitor.height}
          </div>
        </div>
      )}

      {box && kind === "region" && !drag && (
        <div
          className="sel-bar"
          style={{
            left: Math.max(12, Math.min(viewW - 252, box.x + box.w / 2 - 120)),
            top: box.y + box.h + 64 < viewH ? box.y + box.h + 14 : Math.max(12, box.y - 50),
          }}
          onPointerDown={(e) => e.stopPropagation()}
          onPointerUp={(e) => e.stopPropagation()}
        >
          <button className="sel-btn" onClick={() => setBox(null)}>
            Redraw
          </button>
          <button className="sel-btn sel-btn--primary" onClick={() => send(box)} autoFocus>
            <span className="sel-dot" /> Record
          </button>
        </div>
      )}

      {!box && !drag && (
        <div className="sel-hint">
          <span>{hint}</span>
          <kbd>Esc</kbd>
          <span className="sel-hint-dim">to cancel</span>
        </div>
      )}
    </div>
  );
}
