import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { baseFor, bounds, fontFor, hitTest, moved, newId, render, textBox, visibleAt, type Ann, type Tool } from "./annotate";
import "./stage.css";

interface Props {
  width: number;
  height: number;
  /** The picture or current video frame. */
  source: CanvasImageSource | null;
  /** Bump to repaint when the source's pixels change (a new video frame). */
  frame?: number;
  /** Video time in ms, for showing only the annotations live at that moment. */
  t?: number;
  /** Timing given to new annotations in the editor. */
  timing?: { start: number; end: number };
  anns: Ann[];
  onChange: (next: Ann[]) => void;
  /** Called once per finished action with the list as it was before, for undo. */
  onCommit: (before: Ann[]) => void;
  tool: Tool;
  color: string;
  size: 1 | 2 | 3;
  selected: string | null;
  onSelect: (id: string | null) => void;
  /** Fit inside the available space, never above 100% unless zoomed. */
  zoom?: number;
  className?: string;
  /** Drawn over everything, for example recorded clicks and keys. */
  overlay?: (ctx: CanvasRenderingContext2D) => void;
  /** Elements laid over the picture, given the current scale from picture pixels to screen. */
  layer?: (scale: number) => React.ReactNode;
}

type Drag =
  | { type: "create"; id: string; before: Ann[]; shift: boolean }
  | { type: "move"; id: string; before: Ann[]; x: number; y: number; orig: Ann }
  | { type: "handle"; id: string; before: Ann[]; handle: string; orig: Ann };

const SMALL = 4;

function constrain(a: Ann, x: number, y: number, shift: boolean): Ann {
  if (!shift) return { ...a, x2: x, y2: y };
  const dx = x - a.x1;
  const dy = y - a.y1;
  if (a.kind === "arrow" || a.kind === "line") {
    // Snap to 45 degree steps.
    const ang = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
    const len = Math.hypot(dx, dy);
    return { ...a, x2: a.x1 + Math.cos(ang) * len, y2: a.y1 + Math.sin(ang) * len };
  }
  const s = Math.max(Math.abs(dx), Math.abs(dy));
  return { ...a, x2: a.x1 + Math.sign(dx || 1) * s, y2: a.y1 + Math.sign(dy || 1) * s };
}

export function Stage(p: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const scratch = useRef<HTMLCanvasElement>(document.createElement("canvas"));
  const [fit, setFit] = useState(1);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [hover, setHover] = useState(false);
  const textRef = useRef<HTMLTextAreaElement>(null);

  const scale = fit * (p.zoom ?? 1);

  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const pad = 48;
      const s = Math.min((el.clientWidth - pad) / p.width, (el.clientHeight - pad) / p.height, 1);
      setFit(Math.max(0.05, s));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [p.width, p.height]);

  // Repaint whenever anything visible changes.
  useEffect(() => {
    const c = canvas.current;
    if (!c || !p.source) return;
    const ctx = c.getContext("2d")!;
    render(ctx, p.source, p.width, p.height, p.anns, { t: p.t, skip: editing ?? undefined }, scratch.current);
    p.overlay?.(ctx);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.source, p.frame, p.anns, p.t, p.width, p.height, editing, p.overlay]);

  const ctx = () => canvas.current!.getContext("2d")!;

  const toPicture = (e: { clientX: number; clientY: number }) => {
    const r = canvas.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * p.width, y: ((e.clientY - r.top) / r.height) * p.height };
  };

  const update = useCallback(
    (id: string, f: (a: Ann) => Ann) => p.onChange(p.anns.map((a) => (a.id === id ? f(a) : a))),
    [p],
  );

  const finishEditing = useCallback(() => {
    if (!editing) return;
    const a = p.anns.find((x) => x.id === editing);
    if (a && !(a.text ?? "").trim()) p.onChange(p.anns.filter((x) => x.id !== editing));
    setEditing(null);
  }, [editing, p]);

  const onDown = (e: React.PointerEvent) => {
    if (e.button !== 0 || !p.source) return;
    if (editing) {
      finishEditing();
      return;
    }
    const pt = toPicture(e);
    const slack = 6 / scale;
    (e.currentTarget as Element).setPointerCapture(e.pointerId);

    if (p.tool === "select") {
      const hit = hitTest(ctx(), p.anns, pt.x, pt.y, p.width, p.height, slack, p.t);
      p.onSelect(hit?.id ?? null);
      if (hit) setDrag({ type: "move", id: hit.id, before: p.anns, x: pt.x, y: pt.y, orig: hit });
      return;
    }

    // Clicking an existing text box with the text tool edits it.
    if (p.tool === "text") {
      const hit = hitTest(ctx(), p.anns.filter((a) => a.kind === "text"), pt.x, pt.y, p.width, p.height, slack, p.t);
      if (hit) {
        p.onSelect(hit.id);
        setEditing(hit.id);
        return;
      }
    }

    const id = newId();
    const steps = p.anns.filter((a) => a.kind === "step" && visibleAt(a, p.t));
    const a: Ann = {
      id,
      kind: p.tool,
      x1: pt.x,
      y1: pt.y,
      x2: pt.x,
      y2: pt.y,
      color: p.color,
      size: p.size,
      ...(p.tool === "pen" ? { points: [[pt.x, pt.y]] as [number, number][] } : {}),
      ...(p.tool === "step" ? { n: steps.length ? Math.max(...steps.map((s) => s.n ?? 0)) + 1 : 1 } : {}),
      ...(p.tool === "text" ? { text: "" } : {}),
      ...(p.timing ? { start: p.timing.start, end: p.timing.end } : {}),
    };
    p.onChange([...p.anns, a]);
    p.onSelect(id);
    if (p.tool === "text") {
      p.onCommit(p.anns);
      setEditing(id);
      return;
    }
    if (p.tool === "step") {
      p.onCommit(p.anns);
      return;
    }
    setDrag({ type: "create", id, before: p.anns, shift: e.shiftKey });
  };

  const onMove = (e: React.PointerEvent) => {
    if (!drag) {
      if (p.tool === "select" && canvas.current) {
        const pt = toPicture(e);
        setHover(!!hitTest(ctx(), p.anns, pt.x, pt.y, p.width, p.height, 6 / scale, p.t));
      }
      return;
    }
    const pt = toPicture(e);
    if (drag.type === "create") {
      update(drag.id, (a) => (a.kind === "pen" ? { ...a, points: [...(a.points ?? []), [pt.x, pt.y]], x2: pt.x, y2: pt.y } : constrain(a, pt.x, pt.y, e.shiftKey)));
    } else if (drag.type === "move") {
      update(drag.id, () => moved(drag.orig, pt.x - drag.x, pt.y - drag.y));
    } else {
      const o = drag.orig;
      update(drag.id, (a) => {
        const h = drag.handle;
        if (h === "start") return { ...a, x1: pt.x, y1: pt.y };
        if (h === "end") return { ...a, x2: pt.x, y2: pt.y };
        // Box handles: move whichever corner coordinates the handle owns.
        const left = Math.min(o.x1, o.x2) === o.x1 ? "x1" : "x2";
        const right = left === "x1" ? "x2" : "x1";
        const top = Math.min(o.y1, o.y2) === o.y1 ? "y1" : "y2";
        const bottom = top === "y1" ? "y2" : "y1";
        const next = { ...a };
        if (h.includes("w")) next[left] = pt.x;
        if (h.includes("e")) next[right] = pt.x;
        if (h.includes("n")) next[top] = pt.y;
        if (h.includes("s")) next[bottom] = pt.y;
        return next;
      });
    }
  };

  const onUp = () => {
    if (!drag) return;
    const a = p.anns.find((x) => x.id === drag.id);
    if (drag.type === "create" && a) {
      const tiny = a.kind === "pen" ? (a.points?.length ?? 0) < 3 : Math.hypot(a.x2 - a.x1, a.y2 - a.y1) < SMALL / scale;
      if (tiny) {
        p.onChange(drag.before);
        p.onSelect(null);
        setDrag(null);
        return;
      }
    }
    const changed = drag.type === "create" || (a && JSON.stringify(a) !== JSON.stringify(drag.orig));
    if (changed) p.onCommit(drag.before);
    setDrag(null);
  };

  const onDouble = (e: React.MouseEvent) => {
    const pt = toPicture(e);
    const hit = hitTest(ctx(), p.anns, pt.x, pt.y, p.width, p.height, 6 / scale, p.t);
    if (hit?.kind === "text") {
      p.onSelect(hit.id);
      setEditing(hit.id);
    }
  };

  // Keyboard: delete, nudge, and leave text editing.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (editing) return;
      const t = e.target as HTMLElement;
      if (t.tagName === "INPUT" || t.tagName === "TEXTAREA") return;
      const sel = p.anns.find((a) => a.id === p.selected);
      if (!sel) return;
      if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        p.onCommit(p.anns);
        p.onChange(p.anns.filter((a) => a.id !== sel.id));
        p.onSelect(null);
      } else if (e.key.startsWith("Arrow")) {
        e.preventDefault();
        const step = (e.shiftKey ? 10 : 1) / scale;
        const dx = e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
        const dy = e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
        p.onCommit(p.anns);
        update(sel.id, (a) => moved(a, dx, dy));
      } else if (e.key === "Escape") {
        p.onSelect(null);
      } else if (e.key === "Enter" && sel.kind === "text") {
        e.preventDefault();
        setEditing(sel.id);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [p, editing, scale, update]);

  useEffect(() => {
    if (editing) requestAnimationFrame(() => textRef.current?.focus());
  }, [editing]);

  const sel = p.anns.find((a) => a.id === p.selected && visibleAt(a, p.t));
  const edited = p.anns.find((a) => a.id === editing);
  const base = baseFor(p.width, p.height);

  let handles: { key: string; x: number; y: number }[] = [];
  let frame: { x: number; y: number; w: number; h: number } | null = null;
  if (sel && !editing && !drag && canvas.current) {
    if (sel.kind === "arrow" || sel.kind === "line") {
      handles = [
        { key: "start", x: sel.x1, y: sel.y1 },
        { key: "end", x: sel.x2, y: sel.y2 },
      ];
    } else {
      const b = bounds(ctx(), sel, p.width, p.height);
      frame = b;
      if (!["text", "step", "pen"].includes(sel.kind)) {
        handles = [
          { key: "nw", x: b.x, y: b.y },
          { key: "ne", x: b.x + b.w, y: b.y },
          { key: "sw", x: b.x, y: b.y + b.h },
          { key: "se", x: b.x + b.w, y: b.y + b.h },
        ];
      }
    }
  }

  const cursor = p.tool === "select" ? (drag?.type === "move" ? "grabbing" : hover ? "grab" : "default") : p.tool === "text" ? "text" : "crosshair";

  return (
    <div ref={wrap} className={`stage ${p.className ?? ""}`}>
      <div className="stage-paper" style={{ width: p.width * scale, height: p.height * scale }}>
        <canvas
          ref={canvas}
          width={p.width}
          height={p.height}
          className="stage-canvas"
          style={{ width: p.width * scale, height: p.height * scale, cursor }}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onDoubleClick={onDouble}
        />
        {frame && (
          <div
            className="stage-frame"
            style={{ left: frame.x * scale - 4, top: frame.y * scale - 4, width: frame.w * scale + 8, height: frame.h * scale + 8 }}
          />
        )}
        {handles.map((h) => (
          <span
            key={h.key}
            className="stage-handle"
            style={{ left: h.x * scale, top: h.y * scale }}
            onPointerDown={(e) => {
              e.stopPropagation();
              (e.currentTarget as Element).setPointerCapture(e.pointerId);
              setDrag({ type: "handle", id: sel!.id, before: p.anns, handle: h.key, orig: sel! });
            }}
            onPointerMove={onMove}
            onPointerUp={onUp}
          />
        ))}
        {edited && (
          <TextEditor
            refEl={textRef}
            ann={edited}
            scale={scale}
            base={base}
            onText={(text) => update(edited.id, (a) => ({ ...a, text }))}
            onDone={finishEditing}
          />
        )}
        {p.layer?.(scale)}
      </div>
    </div>
  );
}

function TextEditor({
  ann,
  scale,
  base,
  refEl,
  onText,
  onDone,
}: {
  ann: Ann;
  scale: number;
  base: number;
  refEl: React.RefObject<HTMLTextAreaElement | null>;
  onText: (t: string) => void;
  onDone: () => void;
}) {
  const size = fontFor(ann, base) * scale;
  const measure = document.createElement("canvas").getContext("2d")!;
  const tb = textBox(measure, { ...ann, text: ann.text || "Type here" }, base);
  const light = ["#ffffff", "#ffcc00", "#34c759"].includes(ann.color);
  return (
    <textarea
      ref={refEl}
      className="stage-text"
      value={ann.text ?? ""}
      placeholder="Type here"
      spellCheck={false}
      rows={Math.max(1, (ann.text ?? "").split("\n").length)}
      style={{
        left: ann.x1 * scale,
        top: ann.y1 * scale,
        width: tb.w * scale + size,
        minHeight: tb.h * scale,
        fontSize: size,
        padding: `${tb.padY * scale}px ${tb.padX * scale}px`,
        borderRadius: size * 0.32,
        background: ann.color,
        color: light ? "#000" : "#fff",
      }}
      onChange={(e) => onText(e.target.value)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if ((e.key === "Enter" && !e.shiftKey) || e.key === "Escape") {
          e.preventDefault();
          onDone();
        }
      }}
      onBlur={onDone}
    />
  );
}
