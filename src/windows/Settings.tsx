import { useEffect, useState, type ReactNode } from "react";
import { defaultSettings, inApp, invoke, listen, type BarMode, type Edge, type Settings as S } from "../ui/bridge";
import { TitleBar, useToast } from "../ui/chrome";
import "./settings.css";

/** Settings, grouped the way macOS System Settings groups them: one inset list per topic. */
export default function Settings() {
  const [s, setS] = useState<S>(defaultSettings);
  const [version, setVersion] = useState("");
  const [toast, showToast] = useToast();

  useEffect(() => {
    if (!inApp) return setS({ ...defaultSettings, folder: "C:\\Users\\you\\Videos\\Notch Recorder" });
    invoke<S>("settings_get").then(setS);
    invoke<string>("app_version").then(setVersion);
    return listen<S>("settings://changed", setS);
  }, []);

  const set = async (patch: Partial<S>) => {
    const next = { ...s, ...patch };
    setS(next);
    try {
      await invoke("settings_set", { settings: next });
    } catch (e) {
      setS(s);
      showToast(String(e));
    }
  };

  return (
    <div className="app settings">
      <TitleBar title="Settings" />
      <div className="settings-scroll">
        <Group title="Recording">
          <Row label="Frame rate" hint="60 is smoother; 30 makes smaller files.">
            <Segmented value={s.fps} options={[30, 60]} format={(v) => `${v} fps`} onChange={(fps) => set({ fps: fps as 30 | 60 })} />
          </Row>
          <Row label="Countdown before recording">
            <Segmented value={s.countdown} options={[0, 3, 5]} format={(v) => (v ? `${v} s` : "Off")} onChange={(countdown) => set({ countdown })} />
          </Row>
          <Row label="Show the pointer">
            <Toggle on={s.cursor} onChange={(cursor) => set({ cursor })} />
          </Row>
          <Row label="Save recordings to" hint={s.folder} hintMono>
            <button className="btn" onClick={async () => {
              const folder = await invoke<string | null>("pick_folder");
              if (folder) set({ folder });
            }}>
              Change…
            </button>
          </Row>
        </Group>

        <Group title="Sound">
          <Row label="System sound" hint="Whatever your speakers play.">
            <Toggle on={s.systemAudio} onChange={(systemAudio) => set({ systemAudio })} />
          </Row>
          <Row label="Microphone" hint="Your default microphone. Mute it any time from the notch.">
            <Toggle on={s.mic} onChange={(mic) => set({ mic })} />
          </Row>
        </Group>

        <Group title="Clicks and keys">
          <Row label="Record clicks and shortcuts" hint="Shown in the editor and in exports. Typed text is never saved, only that you were typing.">
            <Toggle on={s.showInput} onChange={(showInput) => set({ showInput })} />
          </Row>
        </Group>

        <Group title="Shortcuts">
          <Row label="Open the bar / stop recording">
            <ShortcutField value={s.shortcut} onChange={(shortcut) => set({ shortcut })} />
          </Row>
          <Row label="Take a screenshot">
            <ShortcutField value={s.screenshotShortcut} onChange={(screenshotShortcut) => set({ screenshotShortcut })} />
          </Row>
          <Row
            label="Use instead of Windows' capture keys"
            hint="Print Screen and Win + Shift + S take a screenshot here and copy it. Win + Print Screen takes the whole screen, Alt + Print Screen the window in front, and Win + Shift + R records an area. Quit the app and the keys work as before."
          >
            <Toggle on={s.systemKeys} onChange={(systemKeys) => set({ systemKeys })} />
          </Row>
        </Group>

        <Group title="General">
          <Row label="Open at login" hint="Starts with Windows and waits at the edge of the screen.">
            <Toggle on={s.launchAtLogin} onChange={(launchAtLogin) => set({ launchAtLogin })} />
          </Row>
          <Row label="Show the bar" hint={s.barMode === "hidden" ? `Out of sight until you press ${s.shortcut.replace(/\+/g, " + ")} or use the tray icon.` : s.barMode === "open" ? "The full bar stays out, for long recording sessions." : "A small pill that opens when you rest the pointer on it."}>
            <Segmented value={s.barMode} options={["pill", "hidden", "open"] as BarMode[]} format={(v) => ({ pill: "Pill", hidden: "Hidden", open: "Always open" })[v]} onChange={(barMode) => set({ barMode })} />
          </Row>
          <Row label="Position" hint="You can also drag the pill to any edge.">
            <Segmented value={s.dockEdge} options={["top", "bottom", "left", "right"] as Edge[]} format={(v) => v[0].toUpperCase() + v.slice(1)} onChange={(dockEdge) => set({ dockEdge, dockOffset: 0.5 })} />
          </Row>
        </Group>

        <p className="settings-foot num">Notch Recorder {version}</p>
      </div>
      {toast}
    </div>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="group">
      <h2>{title}</h2>
      <div className="group-list">{children}</div>
    </section>
  );
}

function Row({ label, hint, hintMono, children }: { label: string; hint?: string; hintMono?: boolean; children: ReactNode }) {
  return (
    <div className="row">
      <div className="row-text">
        <div className="row-label">{label}</div>
        {hint && <div className={`row-hint${hintMono ? " is-mono" : ""}`}>{hint}</div>}
      </div>
      <div className="row-control">{children}</div>
    </div>
  );
}

export function Toggle({ on, onChange }: { on: boolean; onChange: (v: boolean) => void }) {
  return (
    <button role="switch" aria-checked={on} className={`toggle${on ? " is-on" : ""}`} onClick={() => onChange(!on)}>
      <span className="toggle-knob" />
    </button>
  );
}

function Segmented<T extends string | number>({ value, options, format, onChange }: { value: T; options: T[]; format: (v: T) => string; onChange: (v: T) => void }) {
  return (
    <div className="seg" role="radiogroup">
      {options.map((o) => (
        <button key={o} role="radio" aria-checked={o === value} className={o === value ? "is-on" : ""} onClick={() => onChange(o)}>
          {format(o)}
        </button>
      ))}
    </div>
  );
}

const KEY_NAMES: Record<string, string> = { Space: "Space", Enter: "Enter", Backspace: "Backspace", Tab: "Tab", Delete: "Delete", Home: "Home", End: "End", PageUp: "PageUp", PageDown: "PageDown", ArrowUp: "Up", ArrowDown: "Down", ArrowLeft: "Left", ArrowRight: "Right", Backquote: "`", Minus: "-", Equal: "=", BracketLeft: "[", BracketRight: "]", Semicolon: ";", Quote: "'", Comma: ",", Period: ".", Slash: "/", Backslash: "\\" };

/** Click, then press the new shortcut. Needs at least one of Ctrl, Alt or Shift, except F keys. */
function ShortcutField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [listening, setListening] = useState(false);

  const onKey = (e: React.KeyboardEvent) => {
    e.preventDefault();
    if (e.key === "Escape") return setListening(false);
    const code = e.code;
    let key = "";
    if (/^Key[A-Z]$/.test(code)) key = code.slice(3);
    else if (/^Digit\d$/.test(code)) key = code.slice(5);
    else if (/^F\d{1,2}$/.test(code)) key = code;
    else key = KEY_NAMES[code] ?? "";
    if (!key) return;
    const mods = [e.ctrlKey && "Ctrl", e.altKey && "Alt", e.shiftKey && "Shift"].filter(Boolean) as string[];
    if (!mods.length && !/^F\d/.test(key)) return;
    onChange([...mods, key].join("+"));
    setListening(false);
  };

  return (
    <button className={`shortcut${listening ? " is-listening" : ""}`} onClick={() => setListening(true)} onKeyDown={listening ? onKey : undefined} onBlur={() => setListening(false)}>
      {listening ? "Press keys…" : value.split("+").map((k) => <kbd key={k}>{k}</kbd>)}
    </button>
  );
}

