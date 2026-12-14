import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { ALL_FORMATS, BufferSource, CanvasSink, Input } from "mediabunny";
import { History, TOOLS, type Ann, type Tool } from "../ui/annotate";
import { fileName, formatBytes, inApp, invoke, listen } from "../ui/bridge";
import { TitleBar, useToast } from "../ui/chrome";
import { exportVideo } from "../ui/exporter";
import { pathFromQuery, readBytes, writeBytes } from "../ui/files";
import { IconCopy, IconDownload, IconFolder, IconKeyboard, IconPause, IconPlay, IconScissors } from "../ui/icons";
import { markers, renderInput, type InputLog } from "../ui/inputOverlay";
import { Stage } from "../ui/Stage";
import { Toolbar, toolForKey } from "../ui/Toolbar";
import "./editor.css";

const NEW_LENGTH = 3000;
const MIN_TRIM = 300;

function clock(ms: number, tenths = true) {
  const s = Math.max(0, ms) / 1000;
  const m = Math.floor(s / 60);
  const sec = s - m * 60;
  return tenths ? `${m}:${sec.toFixed(1).padStart(4, "0")}` : `${m}:${String(Math.floor(sec)).padStart(2, "0")}`;
}

/** Where the edits for `clip.mp4` are kept, so reopening it brings them back. */
const editPath = (p: string) => p.replace(/\.[^./\\]+$/, "") + ".edit.json";

export default function Editor() {
  const [path, setPath] = useState(pathFromQuery() || (inApp ? "" : "/sample-clip.mp4"));
  const [bytes, setBytes] = useState<ArrayBuffer | null>(null);
  const [url, setUrl] = useState("");
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [duration, setDuration] = useState(0);
  const [t, setT] = useState(0);
  const [frame, setFrame] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [trim, setTrim] = useState({ start: 0, end: 0 });
  const [anns, setAnns] = useState<Ann[]>([]);
  const [tool, setTool] = useState<Tool>("select");
  const [color, setColor] = useState("#ff3b30");
  const [stroke, setStroke] = useState<1 | 2 | 3>(2);
  const [selected, setSelected] = useState<string | null>(null);
  const [input, setInput] = useState<InputLog | null>(null);
  const [showInput, setShowInput] = useState(true);
  const [thumbs, setThumbs] = useState<string[]>([]);
  const [sheet, setSheet] = useState(false);
  const [error, setError] = useState("");
  const [, bump] = useState(0);
  const video = useRef<HTMLVideoElement>(null);
  const history = useRef(new History());
  const loaded = useRef(false);
  const [toast, showToast] = useToast();

  useEffect(() => listen<string>("file://open", (p) => setPath(p)), []);

  // Load the file, its clicks and keys, and any earlier edits.
  useEffect(() => {
    if (!path) return;
    let alive = true;
    loaded.current = false;
    setError("");
    setAnns([]);
    setThumbs([]);
    history.current = new History();
    (async () => {
      try {
        const buf = await readBytes(path);
        if (!alive) return;
        setBytes(buf);
        setUrl((old) => {
          if (old) URL.revokeObjectURL(old);
          return URL.createObjectURL(new Blob([buf], { type: "video/mp4" }));
        });
        // Outside the app, `?log=` and `?edit=` load demo files for previews and case-study shots.
        const demo = new URLSearchParams(location.search);
        const log = inApp
          ? await invoke<InputLog | null>("read_sidecar", { path })
          : demo.get("log")
            ? ((await (await fetch(demo.get("log")!)).json()) as InputLog)
            : null;
        if (alive) setInput(log);
        if (!inApp && demo.get("edit")) {
          const saved = await (await fetch(demo.get("edit")!)).json();
          if (alive) {
            setAnns(saved.anns ?? []);
            if (saved.trim) setTrim(saved.trim);
          }
        }
        if (inApp && (await invoke<boolean>("file_exists", { path: editPath(path) }))) {
          const saved = JSON.parse(new TextDecoder().decode(await readBytes(editPath(path))));
          if (alive && saved?.version === 1) {
            setAnns(saved.anns ?? []);
            if (saved.trim) setTrim(saved.trim);
            if (typeof saved.showInput === "boolean") setShowInput(saved.showInput);
            loaded.current = true;
          }
        }
      } catch (e) {
        if (alive) setError(String(e));
      }
    })();
    return () => {
      alive = false;
    };
  }, [path]);

  // A strip of frames for the timeline.
  useEffect(() => {
    if (!bytes || !duration) return;
    let alive = true;
    (async () => {
      const input = new Input({ source: new BufferSource(bytes), formats: ALL_FORMATS });
      const track = await input.getPrimaryVideoTrack();
      if (!track) return;
      const sink = new CanvasSink(track, { height: 72, fit: "contain" });
      const count = 14;
      const times = Array.from({ length: count }, (_, i) => ((i + 0.5) / count) * (duration / 1000));
      const out: string[] = [];
      for await (const w of sink.canvasesAtTimestamps(times)) {
        if (!alive) return;
        const c = w?.canvas as HTMLCanvasElement | OffscreenCanvas | undefined;
        if (!c) continue;
        if (c instanceof HTMLCanvasElement) out.push(c.toDataURL("image/jpeg", 0.7));
        else out.push(URL.createObjectURL(await c.convertToBlob({ type: "image/jpeg", quality: 0.7 })));
        setThumbs([...out]);
      }
    })().catch(() => {});
    return () => {
      alive = false;
    };
  }, [bytes, duration]);

  // Keep the edits beside the video so they survive closing the window.
  useEffect(() => {
    if (!inApp || !path || !duration) return;
    const id = setTimeout(() => {
      if (!anns.length && trim.start === 0 && trim.end === duration && !loaded.current) return;
      const data = JSON.stringify({ version: 1, anns, trim, showInput });
      writeBytes(editPath(path), new TextEncoder().encode(data)).catch(() => {});
    }, 600);
    return () => clearTimeout(id);
  }, [anns, trim, showInput, path, duration]);

  const onMeta = () => {
    const v = video.current!;
    const d = v.duration * 1000;
    setDuration(d);
    setSize({ w: v.videoWidth, h: v.videoHeight });
    setTrim((old) => (loaded.current && old.end > 0 ? { start: Math.min(old.start, d), end: Math.min(old.end, d) } : { start: 0, end: d }));
  };

  // Follow every decoded frame while playing.
  useEffect(() => {
    const v = video.current;
    if (!v || !playing) return;
    let handle = 0;
    const onFrame = () => {
      const now = v.currentTime * 1000;
      if (now >= trim.end - 1) {
        v.pause();
        v.currentTime = trim.end / 1000;
        setT(trim.end);
        setPlaying(false);
        return;
      }
      setT(now);
      setFrame((f) => f + 1);
      handle = v.requestVideoFrameCallback(onFrame);
    };
    handle = v.requestVideoFrameCallback(onFrame);
    return () => v.cancelVideoFrameCallback(handle);
  }, [playing, trim.end]);

  const seek = useCallback(
    (ms: number) => {
      const v = video.current;
      if (!v || !duration) return;
      const clamped = Math.max(0, Math.min(duration, ms));
      v.currentTime = clamped / 1000;
      setT(clamped);
    },
    [duration],
  );

  const toggle = useCallback(() => {
    const v = video.current;
    if (!v) return;
    if (playing) {
      v.pause();
      setPlaying(false);
    } else {
      if (t >= trim.end - 30 || t < trim.start) seek(trim.start);
      v.play();
      setPlaying(true);
    }
  }, [playing, t, trim, seek]);

  const commit = useCallback((before: Ann[]) => {
    history.current.push(before);
    bump((n) => n + 1);
  }, []);

  const undo = useCallback(() => {
    const prev = history.current.undo(anns);
    if (prev) {
      setAnns(prev);
      setSelected(null);
    }
  }, [anns]);

  const redo = useCallback(() => {
    const next = history.current.redo(anns);
    if (next) setAnns(next);
  }, [anns]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || sheet) return;
      const mod = e.ctrlKey || e.metaKey;
      if (e.key === " ") {
        e.preventDefault();
        toggle();
      } else if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if (mod && e.key.toLowerCase() === "e") {
        e.preventDefault();
        setSheet(true);
      } else if (e.key === "," || e.key === ".") {
        seek(t + (e.key === "," ? -1 : 1) * (1000 / 60));
      } else if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && !selected) {
        e.preventDefault();
        seek(t + (e.key === "ArrowLeft" ? -1 : 1) * (e.shiftKey ? 5000 : 1000));
      } else if (e.key.toLowerCase() === "i" && !mod) {
        setTrim((tr) => ({ ...tr, start: Math.min(t, tr.end - MIN_TRIM) }));
      } else if (e.key.toLowerCase() === "o" && !mod) {
        setTrim((tr) => ({ ...tr, end: Math.max(t, tr.start + MIN_TRIM) }));
      } else {
        const tt = toolForKey(e);
        if (tt) setTool(tt);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggle, undo, redo, seek, t, selected, sheet]);

  const overlay = useCallback(
    (ctx: CanvasRenderingContext2D) => {
      if (showInput && input && size) renderInput(ctx, input, t, size.w, size.h);
    },
    [showInput, input, size, t],
  );

    // Marks fade in over 160 ms, so a new one starts just before this frame and is fully visible on it.
  const timing = useMemo(() => {
    const start = Math.max(0, t - 170);
    return { start, end: Math.min(duration || start + NEW_LENGTH, start + NEW_LENGTH) };
  }, [t, duration]);
  const marks = useMemo(() => markers(input), [input]);

  const setAnn = (id: string, f: (a: Ann) => Ann) => setAnns((list) => list.map((a) => (a.id === id ? f(a) : a)));

  return (
    <div className="app editor">
      <TitleBar
        title={
          <>
            {path ? fileName(path) : "Editor"}
            {size && (
              <small className="num">
                {size.w} × {size.h} · {clock(duration, false)}
              </small>
            )}
          </>
        }
      />
      <div className="markup-bar editor-bar">
        <Toolbar
          tool={tool}
          onTool={(tt) => {
            setTool(tt);
            if (tt !== "select") setSelected(null);
            if (playing) toggle();
          }}
          color={color}
          onColor={(c) => {
            setColor(c);
            if (selected) {
              commit(anns);
              setAnn(selected, (a) => ({ ...a, color: c }));
            }
          }}
          size={stroke}
          onSize={(s) => {
            setStroke(s);
            if (selected) {
              commit(anns);
              setAnn(selected, (a) => ({ ...a, size: s }));
            }
          }}
          canUndo={history.current.canUndo}
          canRedo={history.current.canRedo}
          onUndo={undo}
          onRedo={redo}
        />
        <div className="markup-actions">
          {input && (
            <button
              className={`btn btn--ghost${showInput ? " is-active" : ""}`}
              aria-pressed={showInput}
              onClick={() => setShowInput((v) => !v)}
              data-tip="Show recorded clicks and shortcuts on the video"
            >
              <IconKeyboard size={16} /> Clicks & keys
            </button>
          )}
          <button className="btn btn--primary" disabled={!bytes} onClick={() => setSheet(true)}>
            <IconDownload size={16} /> Export
          </button>
        </div>
      </div>

      {error ? (
        <div className="markup-empty">{error}</div>
      ) : (
        <>
          <video
            ref={video}
            src={url || undefined}
            className="editor-video"
            preload="auto"
            playsInline
            onLoadedMetadata={onMeta}
            onSeeked={() => setFrame((f) => f + 1)}
            onLoadedData={() => setFrame((f) => f + 1)}
            onEnded={() => setPlaying(false)}
          />
          {size && video.current ? (
            <Stage
              width={size.w}
              height={size.h}
              source={video.current}
              frame={frame}
              t={t}
              timing={timing}
              anns={anns}
              onChange={setAnns}
              onCommit={commit}
              tool={tool}
              color={color}
              size={stroke}
              selected={selected}
              onSelect={setSelected}
              overlay={overlay}
            />
          ) : (
            <div className="markup-empty" />
          )}
        </>
      )}

      <div className="transport">
        <button className="play" aria-label={playing ? "Pause" : "Play"} onClick={toggle} disabled={!duration}>
          {playing ? <IconPause size={18} /> : <IconPlay size={18} />}
        </button>
        <div className="transport-time num">
          {clock(t)}
          <span> / {clock(duration)}</span>
        </div>
        <div className="transport-trim num" data-tip="Press I and O to set the start and end">
          <IconScissors size={15} />
          {clock(trim.start)} – {clock(trim.end)}
          <span>{clock(trim.end - trim.start)}</span>
        </div>
        {(trim.start > 0 || trim.end < duration) && (
          <button className="btn btn--ghost btn--small" onClick={() => setTrim({ start: 0, end: duration })}>
            Reset trim
          </button>
        )}
      </div>

      <Timeline
        duration={duration}
        t={t}
        onSeek={(ms) => {
          if (playing) toggle();
          seek(ms);
        }}
        trim={trim}
        onTrim={setTrim}
        thumbs={thumbs}
        anns={anns}
        selected={selected}
        onSelect={(id) => {
          setSelected(id);
          setTool("select");
          const a = anns.find((x) => x.id === id);
          if (a?.start !== undefined && (t < a.start + 170 || t >= (a.end ?? 0))) seek(Math.min(a.start + 200, (a.end ?? a.start) - 1));
        }}
        onAnnTime={(id, start, end) => setAnn(id, (a) => ({ ...a, start, end }))}
        onAnnCommit={() => commit(anns)}
        marks={marks}
      />

      {sheet && bytes && size && (
        <ExportSheet
          path={path}
          bytes={bytes}
          width={size.w}
          height={size.h}
          trim={trim}
          anns={anns}
          input={input}
          showInput={showInput}
          onClose={() => setSheet(false)}
          onDone={(msg) => showToast(msg)}
        />
      )}
      {toast}
    </div>
  );
}

// --- Timeline -----------------------------------------------------------------------------------

interface TimelineProps {
  duration: number;
  t: number;
  onSeek: (ms: number) => void;
  trim: { start: number; end: number };
  onTrim: (tr: { start: number; end: number }) => void;
  thumbs: string[];
  anns: Ann[];
  selected: string | null;
  onSelect: (id: string) => void;
  onAnnTime: (id: string, start: number, end: number) => void;
  onAnnCommit: () => void;
  marks: { t: number; kind: string }[];
}

const KIND_LABEL = Object.fromEntries(TOOLS.map((x) => [x.tool, x.label]));

/** Packs annotation bars into as few rows as possible. */
function lanes(anns: Ann[]) {
  const rows: number[] = [];
  const out = new Map<string, number>();
  for (const a of [...anns].sort((x, y) => (x.start ?? 0) - (y.start ?? 0))) {
    const s = a.start ?? 0;
    let row = rows.findIndex((end) => end <= s);
    if (row < 0) {
      row = rows.length;
      rows.push(0);
    }
    rows[row] = a.end ?? 0;
    out.set(a.id, row);
  }
  return { rows: Math.max(1, rows.length), lane: out };
}

function Timeline(p: TimelineProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<null | { kind: string; id?: string; x0: number; s0: number; e0: number }>(null);
  const pct = (ms: number) => (p.duration ? (ms / p.duration) * 100 : 0);
  const msAt = (clientX: number) => {
    const r = ref.current!.getBoundingClientRect();
    return Math.max(0, Math.min(p.duration, ((clientX - r.left) / r.width) * p.duration));
  };
  const msPerPx = () => p.duration / (ref.current?.getBoundingClientRect().width || 1);
  const { rows, lane } = lanes(p.anns);

  const start = (e: React.PointerEvent, kind: string, id?: string, s0 = 0, e0 = 0) => {
    e.stopPropagation();
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    setDrag({ kind, id, x0: e.clientX, s0, e0 });
    if (kind === "seek") p.onSeek(msAt(e.clientX));
  };

  const move = (e: React.PointerEvent) => {
    if (!drag) return;
    const d = (e.clientX - drag.x0) * msPerPx();
    if (drag.kind === "seek") p.onSeek(msAt(e.clientX));
    else if (drag.kind === "in") p.onTrim({ ...p.trim, start: Math.max(0, Math.min(p.trim.end - MIN_TRIM, drag.s0 + d)) });
    else if (drag.kind === "out") p.onTrim({ ...p.trim, end: Math.min(p.duration, Math.max(p.trim.start + MIN_TRIM, drag.e0 + d)) });
    else if (drag.id) {
      const len = drag.e0 - drag.s0;
      if (drag.kind === "body") {
        const s = Math.max(0, Math.min(p.duration - len, drag.s0 + d));
        p.onAnnTime(drag.id, s, s + len);
      } else if (drag.kind === "left") p.onAnnTime(drag.id, Math.max(0, Math.min(drag.e0 - 200, drag.s0 + d)), drag.e0);
      else if (drag.kind === "right") p.onAnnTime(drag.id, drag.s0, Math.min(p.duration, Math.max(drag.s0 + 200, drag.e0 + d)));
    }
  };

  const end = () => {
    if (drag?.id) p.onAnnCommit();
    setDrag(null);
  };

  const ticks = useMemo(() => {
    if (!p.duration) return [];
    const s = p.duration / 1000;
    const stepS = [1, 2, 5, 10, 15, 30, 60, 120, 300].find((x) => s / x <= 12) ?? 600;
    return Array.from({ length: Math.floor(s / stepS) + 1 }, (_, i) => i * stepS * 1000);
  }, [p.duration]);

  return (
    <div className="timeline" onPointerMove={move} onPointerUp={end}>
      <div className="timeline-inner" ref={ref}>
        <div className="ruler" onPointerDown={(e) => start(e, "seek")}>
          {ticks.map((ms) => (
            <span key={ms} className="tick num" style={{ left: `${pct(ms)}%` }}>
              {clock(ms, false)}
            </span>
          ))}
        </div>

        <div className="strip" onPointerDown={(e) => start(e, "seek")}>
          <div className="strip-frames">
            {p.thumbs.map((src, i) => (
              <img key={i} src={src} alt="" draggable={false} />
            ))}
          </div>
          <div className="strip-dim" style={{ left: 0, width: `${pct(p.trim.start)}%` }} />
          <div className="strip-dim" style={{ left: `${pct(p.trim.end)}%`, right: 0 }} />
          <div className="trim" style={{ left: `${pct(p.trim.start)}%`, width: `${pct(p.trim.end - p.trim.start)}%` }}>
            <span className="trim-handle trim-handle--in" onPointerDown={(e) => start(e, "in", undefined, p.trim.start, p.trim.end)} aria-label="Trim start" />
            <span className="trim-handle trim-handle--out" onPointerDown={(e) => start(e, "out", undefined, p.trim.start, p.trim.end)} aria-label="Trim end" />
          </div>
        </div>

        <div className="lanes" style={{ height: rows * 26 + 8 }}>
          {p.anns.length === 0 && <div className="lanes-empty">Pick a tool and draw on the video. Each mark shows for 3 seconds from where you are.</div>}
          {p.anns.map((a) => (
            <div
              key={a.id}
              className={`bar${p.selected === a.id ? " is-selected" : ""}`}
              style={{ left: `${pct(a.start ?? 0)}%`, width: `${pct((a.end ?? 0) - (a.start ?? 0))}%`, top: 4 + (lane.get(a.id) ?? 0) * 26, "--bar": a.color } as React.CSSProperties}
              onPointerDown={(e) => {
                p.onSelect(a.id);
                start(e, "body", a.id, a.start ?? 0, a.end ?? 0);
              }}
            >
              <span className="bar-edge bar-edge--l" onPointerDown={(e) => start(e, "left", a.id, a.start ?? 0, a.end ?? 0)} />
              <span className="bar-label">{a.kind === "text" && a.text ? a.text : a.kind === "step" ? `Step ${a.n}` : KIND_LABEL[a.kind]}</span>
              <span className="bar-edge bar-edge--r" onPointerDown={(e) => start(e, "right", a.id, a.start ?? 0, a.end ?? 0)} />
            </div>
          ))}
        </div>

        {p.marks.length > 0 && (
          <div className="marks">
            {p.marks.map((m, i) => (
              <span key={i} className={`mark mark--${m.kind}`} style={{ left: `${pct(m.t)}%` }} />
            ))}
          </div>
        )}

        <div className="playhead" style={{ left: `${pct(p.t)}%` }} onPointerDown={(e) => start(e, "seek")}>
          <span className="playhead-knob" />
        </div>
      </div>
    </div>
  );
}

// --- Export ---------------------------------------------------------------------------------------

function ExportSheet(p: {
  path: string;
  bytes: ArrayBuffer;
  width: number;
  height: number;
  trim: { start: number; end: number };
  anns: Ann[];
  input: InputLog | null;
  showInput: boolean;
  onClose: () => void;
  onDone: (msg: string) => void;
}) {
  const [format, setFormat] = useState<"mp4" | "gif">("mp4");
  const [quality, setQuality] = useState(0);
  const [gifWidth, setGifWidth] = useState(720);
  const [gifFps, setGifFps] = useState(15);
  const [progress, setProgress] = useState<number | null>(null);
  const [result, setResult] = useState<{ path: string; bytes: number } | null>(null);
  const [error, setError] = useState("");
  const abort = useRef<AbortController | null>(null);

  const seconds = (p.trim.end - p.trim.start) / 1000;
  const heights = [0, 1080, 720].filter((h) => h === 0 || h < p.height);
  const gifHeight = Math.round((p.height * Math.min(gifWidth, p.width)) / p.width);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && progress === null) p.onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [progress, p]);

  const run = async () => {
    setError("");
    setProgress(0);
    abort.current = new AbortController();
    try {
      const data = await exportVideo({
        bytes: p.bytes,
        width: p.width,
        height: p.height,
        start: p.trim.start / 1000,
        end: p.trim.end / 1000,
        anns: p.anns,
        input: p.input,
        showInput: p.showInput,
        format,
        outHeight: format === "gif" ? gifHeight : quality,
        gifFps,
        onProgress: setProgress,
        signal: abort.current.signal,
      });
      const target = inApp ? await invoke<string>("sibling_name", { path: p.path, suffix: "edited", ext: format }) : `edited.${format}`;
      await writeBytes(target, data);
      setResult({ path: target, bytes: data.byteLength });
      setProgress(null);
    } catch (e) {
      setProgress(null);
      if ((e as Error).name !== "AbortError") setError(String((e as Error).message ?? e));
    }
  };

  return (
    <div className="sheet-backdrop" onPointerDown={(e) => e.target === e.currentTarget && progress === null && p.onClose()}>
      <div className="sheet" role="dialog" aria-label="Export">
        {result ? (
          <>
            <div className="sheet-done-mark">
              <svg width="22" height="22" viewBox="0 0 22 22">
                <path d="M5 11.5l4 4 8-9" />
              </svg>
            </div>
            <h2>Exported</h2>
            <p className="sheet-sub">
              {fileName(result.path)} · {formatBytes(result.bytes)}
            </p>
            <div className="sheet-actions">
              <button className="btn" onClick={() => invoke("reveal_path", { path: result.path })}>
                <IconFolder size={16} /> Show in folder
              </button>
              <button
                className="btn"
                onClick={async () => {
                  await invoke("copy_file", { path: result.path });
                  p.onDone("File copied. Paste it into a chat or email.");
                }}
              >
                <IconCopy size={16} /> Copy file
              </button>
              <button className="btn btn--primary" onClick={p.onClose}>
                Done
              </button>
            </div>
          </>
        ) : (
          <>
            <h2>Export</h2>
            <p className="sheet-sub num">
              {seconds.toFixed(1)} seconds{p.anns.length ? ` · ${p.anns.length} annotation${p.anns.length > 1 ? "s" : ""}` : ""}
              {p.input && p.showInput ? " · clicks and keys shown" : ""}
            </p>

            <div className="segmented" role="radiogroup" aria-label="Format">
              {(["mp4", "gif"] as const).map((f) => (
                <button key={f} role="radio" aria-checked={format === f} className={format === f ? "is-on" : ""} onClick={() => setFormat(f)} disabled={progress !== null}>
                  {f === "mp4" ? "Video (MP4)" : "GIF"}
                </button>
              ))}
            </div>

            {format === "mp4" ? (
              <div className="field">
                <span>Size</span>
                <div className="chips">
                  {heights.map((h) => (
                    <button key={h} className={`chip${quality === h ? " is-on" : ""}`} onClick={() => setQuality(h)} disabled={progress !== null}>
                      {h === 0 ? `Original · ${p.height}p` : `${h}p`}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <>
                <div className="field">
                  <span>Width</span>
                  <div className="chips">
                    {[480, 720, 960].filter((w) => w <= p.width).map((w) => (
                      <button key={w} className={`chip${gifWidth === w ? " is-on" : ""}`} onClick={() => setGifWidth(w)} disabled={progress !== null}>
                        {w}px
                      </button>
                    ))}
                  </div>
                </div>
                <div className="field">
                  <span>Frame rate</span>
                  <div className="chips">
                    {[10, 15, 24].map((f) => (
                      <button key={f} className={`chip${gifFps === f ? " is-on" : ""}`} onClick={() => setGifFps(f)} disabled={progress !== null}>
                        {f} fps
                      </button>
                    ))}
                  </div>
                </div>
                {seconds > 20 && <p className="sheet-note">GIFs over 20 seconds get large. A short trim keeps them easy to send.</p>}
              </>
            )}

            {error && <p className="sheet-error">{error}</p>}

            {progress !== null ? (
              <div className="progress">
                <div className="progress-track">
                  <div className="progress-fill" style={{ width: `${Math.round(progress * 100)}%` }} />
                </div>
                <span className="num">{Math.round(progress * 100)}%</span>
                <button className="btn btn--ghost" onClick={() => abort.current?.abort()}>
                  Cancel
                </button>
              </div>
            ) : (
              <div className="sheet-actions">
                <button className="btn btn--ghost" onClick={p.onClose}>
                  Cancel
                </button>
                <button className="btn btn--primary" onClick={run}>
                  Export {format === "gif" ? "GIF" : "video"}
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

export function closeWindow() {
  if (inApp) getCurrentWindow().close();
}
