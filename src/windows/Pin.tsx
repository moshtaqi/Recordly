import { useEffect, useState } from "react";
import { getCurrentWindow, LogicalSize } from "@tauri-apps/api/window";
import { inApp } from "../ui/bridge";
import { pathFromQuery, readBytes } from "../ui/files";
import "./pin.css";

/**
 * A screenshot pinned above every window, for copying from or comparing against. Drag it anywhere,
 * scroll to change its size, double-click or press Esc to close.
 */
export default function Pin() {
  const [url, setUrl] = useState("");
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  const [scale, setScale] = useState(1);
  const win = inApp ? getCurrentWindow() : null;

  useEffect(() => {
    const path = pathFromQuery() || "/sample-shot.png";
    readBytes(path).then((buf) => setUrl(URL.createObjectURL(new Blob([buf]))));
  }, []);

  useEffect(() => {
    if (!natural || !win) return;
    // Start at most half the screen wide, at the picture's own size if it fits.
    const first = Math.min(1, (screen.availWidth * 0.5) / natural.w, (screen.availHeight * 0.6) / natural.h);
    setScale(first);
  }, [natural, win]);

  useEffect(() => {
    if (!natural || !win) return;
    win.setSize(new LogicalSize(Math.round(natural.w * scale), Math.round(natural.h * scale)));
  }, [scale, natural, win]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") win?.close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [win]);

  return (
    <div
      className="pin"
      onPointerDown={(e) => e.button === 0 && win?.startDragging()}
      onDoubleClick={() => win?.close()}
      onWheel={(e) => setScale((s) => Math.max(0.1, Math.min(3, s * (e.deltaY < 0 ? 1.08 : 1 / 1.08))))}
    >
      {url && <img src={url} alt="" draggable={false} onLoad={(e) => setNatural({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })} />}
      <button className="pin-close" aria-label="Close" onPointerDown={(e) => e.stopPropagation()} onClick={() => win?.close()}>
        <svg width="10" height="10" viewBox="0 0 10 10">
          <path d="M2 2l6 6M8 2l-6 6" />
        </svg>
      </button>
    </div>
  );
}
