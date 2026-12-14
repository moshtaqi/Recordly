import { useEffect, useState, type ReactNode } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { inApp } from "./bridge";
import "./chrome.css";

/**
 * The black title bar every ordinary window draws for itself. The middle drags the window; the
 * window buttons sit on the right where Windows people expect them, drawn as thin glyphs.
 */
export function TitleBar({ title, left, right }: { title?: ReactNode; left?: ReactNode; right?: ReactNode }) {
  const win = inApp ? getCurrentWindow() : null;
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    if (!win) return;
    let off: (() => void) | undefined;
    win.isMaximized().then(setMaximized);
    win.onResized(() => win.isMaximized().then(setMaximized)).then((f) => (off = f));
    return () => off?.();
  }, [win]);

  return (
    <header className="titlebar" data-tauri-drag-region onDoubleClick={() => win?.toggleMaximize()}>
      <div className="titlebar-side">{left}</div>
      <div className="titlebar-title" data-tauri-drag-region>
        {title}
      </div>
      <div className="titlebar-side titlebar-side--right">
        {right}
        <div className="winbuttons">
          <button className="winbutton" aria-label="Minimize" onClick={() => win?.minimize()}>
            <svg width="10" height="10" viewBox="0 0 10 10">
              <path d="M1 5h8" />
            </svg>
          </button>
          <button className="winbutton" aria-label={maximized ? "Restore" : "Maximize"} onClick={() => win?.toggleMaximize()}>
            <svg width="10" height="10" viewBox="0 0 10 10">
              {maximized ? <path d="M3 1.5h5.5V7M1.5 3h5.5v5.5H1.5z" /> : <rect x="1.5" y="1.5" width="7" height="7" rx="1" />}
            </svg>
          </button>
          <button className="winbutton winbutton--close" aria-label="Close" onClick={() => win?.close()}>
            <svg width="10" height="10" viewBox="0 0 10 10">
              <path d="M1.5 1.5l7 7M8.5 1.5l-7 7" />
            </svg>
          </button>
        </div>
      </div>
    </header>
  );
}

/** A short message that slides up from the bottom and leaves on its own. */
export function useToast() {
  const [toast, setToast] = useState<{ text: string; id: number } | null>(null);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2200);
    return () => clearTimeout(t);
  }, [toast]);
  const show = (text: string) => setToast({ text, id: Date.now() });
  const node = toast ? (
    <div key={toast.id} className="toast" role="status">
      {toast.text}
    </div>
  ) : null;
  return [node, show] as const;
}
