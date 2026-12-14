import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  defaultSettings,
  inApp,
  fileName,
  formatBytes,
  formatTime,
  invoke,
  listen,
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
import { notchPath } from "../ui/notchPath";
import { prefersReducedMotion, Spring } from "../ui/spring";
import "./notch.css";

/** Width of the window the notch is drawn in, in CSS pixels. Must match tauri.conf.json. */
const CANVAS = 620;
const SHOULDER = 9;

type Mode = "rest" | "menu" | "countdown" | "rec" | "recMenu" | "saving" | "saved";

const SHAPES: Record<Mode, { w: number; h: number; r: number }> = {
  rest: { w: 176, h: 30, r: 11 },
  menu: { w: 468, h: 192, r: 30 },
  countdown: { w: 196, h: 108, r: 30 },
  rec: { w: 232, h: 32, r: 12 },
  recMenu: { w: 404, h: 108, r: 30 },
  saving: { w: 232, h: 32, r: 12 },
  saved: { w: 460, h: 140, r: 30 },
};

const idle: RecState = { phase: "idle", elapsedMs: 0, countdown: 0, micOn: false, micMuted: false };

export default function Notch() {
  const [rec, setRec] = useState<RecState>(idle);
  const [saved, setSaved] = useState<SavedItem | null>(null);
  const [settings, setSettings] = useState<Settings>(defaultSettings);
  const [hovered, setHovered] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [opened, setOpened] = useState(false);
  const [elapsed, setElapsed] = useState(0);

  // --- Wiring to the Rust side -------------------------------------------------------------
  useEffect(() => {
    invoke<Settings>("settings_get").then((s) => s && setSettings(s));
    const offs = [
      listen<boolean>("notch://hover", setHovered),
      listen<null>("notch://toggle", () => setOpened((o) => !o)),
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
    // Preview mode: `?demo=menu|rec|saved` shows a state without the app.
    const demo = new URLSearchParams(location.search).get("demo");
    if (demo === "menu") setHovered(true);
    if (demo === "rec" || demo === "recMenu") {
      setRec({ ...idle, phase: "recording", elapsedMs: 83_000, micOn: true });
      if (demo === "recMenu") setHovered(true);
    }
    if (demo === "saved")
      setSaved({ kind: "video", path: "C:\\Videos\\Notch Recorder\\Recording 2026-12-14 at 10.42.08.mp4", thumb: "", width: 1920, height: 1080, durationMs: 47_000, bytes: 38_400_000 });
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

  // Opening on hover waits a moment so passing the mouse across the top of the screen does not
  // flash it open; closing waits a little longer so a small overshoot does not close it.
  const [engaged, setEngaged] = useState(false);
  useEffect(() => {
    const id = setTimeout(() => setEngaged(hovered), hovered ? 70 : 380);
    return () => clearTimeout(id);
  }, [hovered]);

  const busy = rec.phase === "recording" || rec.phase === "paused";
  const mode: Mode = useMemo(() => {
    if (rec.phase === "countdown") return "countdown";
    if (rec.phase === "saving") return "saving";
    if (busy) return engaged || opened ? "recMenu" : "rec";
    if (saved) return "saved";
    if (rec.phase === "selecting") return "rest";
    return engaged || opened ? "menu" : "rest";
  }, [rec.phase, busy, engaged, opened, saved]);

  // Escape closes whatever is open.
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

  // --- Shape and motion --------------------------------------------------------------------
  const pathRef = useRef<SVGPathElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const springs = useRef({ w: new Spring(SHAPES.rest.w), h: new Spring(SHAPES.rest.h), r: new Spring(SHAPES.rest.r) });

  const draw = useCallback(() => {
    const { w, h, r } = springs.current;
    const d = notchPath(CANVAS, w.value, h.value, SHOULDER, r.value);
    pathRef.current?.setAttribute("d", d);
    if (bodyRef.current) bodyRef.current.style.clipPath = `path("${d}")`;
  }, []);

  // Screenshots have one more action (Pin) than recordings, so their card is wider.
  const wide = mode === "saved" && saved?.kind === "image";
  const shapeOf = (m: Mode) => (m === "saved" && wide ? { ...SHAPES.saved, w: 548 } : SHAPES[m]);

  useLayoutEffect(() => {
    const target = shapeOf(mode);
    const { w, h, r } = springs.current;
    const closing = target.h < h.target;
    for (const s of [w, h, r]) {
      // Opening has a little bounce; closing settles without one, like the Dynamic Island.
      s.response = closing ? 0.32 : 0.44;
      s.damping = closing ? 1 : 0.76;
    }
    w.target = target.w;
    h.target = target.h;
    r.target = target.r;

    // Take clicks over the larger of the current and the target shape while it moves.
    const hitW = Math.max(w.value, target.w) + SHOULDER * 2;
    const hitH = Math.max(h.value, target.h);
    invoke("notch_set_hit", { rect: { x: (CANVAS - hitW) / 2, y: 0, width: hitW, height: hitH } });

    if (prefersReducedMotion()) {
      for (const s of [w, h, r]) s.snap();
      draw();
      return;
    }

    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      for (const s of [w, h, r]) s.step(dt);
      draw();
      if (w.settled && h.settled && r.settled) {
        for (const s of [w, h, r]) s.snap();
        draw();
        invoke("notch_set_hit", {
          rect: { x: (CANVAS - target.w - SHOULDER * 2) / 2, y: 0, width: target.w + SHOULDER * 2, height: target.h },
        });
        return;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, draw, wide]);

  const shape = shapeOf(mode);
  const hidden = mode === "rest" && settings.hideNotchWhenIdle && !hovered;

  return (
    <div className={`notch-canvas${hidden ? " is-hidden" : ""}`} style={{ width: CANVAS }}>
      <svg className="notch-shape" width={CANVAS} height={340} aria-hidden="true">
        <path ref={pathRef} />
      </svg>
      <div ref={bodyRef} className="notch-body" style={{ width: CANVAS }}>
        <div key={mode} className={`notch-content mode-${mode}`} style={{ width: shape.w, height: shape.h }}>
          {mode === "menu" && <Menu settings={settings} onSettings={setSettings} />}
          {mode === "countdown" && <Countdown value={rec.countdown} />}
          {mode === "rec" && <RecPill elapsed={elapsed} paused={false} />}
          {mode === "saving" && <SavingPill />}
          {mode === "recMenu" && <RecMenu rec={rec} elapsed={elapsed} />}
          {mode === "saved" && saved && <Saved item={saved} onClose={() => setSaved(null)} />}
        </div>
      </div>
      {message && <Message text={message} top={shape.h + 10} onDone={() => setMessage(null)} />}
    </div>
  );
}

/** A problem worth telling, such as a missing microphone, shown under the notch for a few seconds. */
function Message({ text, top, onDone }: { text: string; top: number; onDone: () => void }) {
  useEffect(() => {
    const id = setTimeout(onDone, 5200);
    return () => clearTimeout(id);
  }, [text, onDone]);
  return (
    <div className="notch-message" style={{ top }} role="status">
      {text}
    </div>
  );
}

// --- Panels -------------------------------------------------------------------------------

function Menu({ settings, onSettings }: { settings: Settings; onSettings: (s: Settings) => void }) {
  const toggle = (key: "mic" | "systemAudio" | "showInput") => {
    const next = { ...settings, [key]: !settings[key] };
    onSettings(next);
    invoke("settings_set", { settings: next });
  };

  return (
    <div className="menu">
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
