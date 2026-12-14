/**
 * The front end's only link to the Rust side. Inside a plain browser (Vite preview, design checks)
 * every call falls back to a harmless stand-in, so screens can be looked at without the app.
 */
import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import { listen as tauriListen, type UnlistenFn } from "@tauri-apps/api/event";

export const inApp = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export async function invoke<T = void>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (!inApp) {
    console.info("[preview] invoke", cmd, args);
    return undefined as T;
  }
  return tauriInvoke<T>(cmd, args);
}

export function listen<T>(event: string, handler: (payload: T) => void): () => void {
  if (!inApp) return () => {};
  let off: UnlistenFn | undefined;
  let dead = false;
  tauriListen<T>(event, (e) => handler(e.payload)).then((fn) => {
    if (dead) fn();
    else off = fn;
  });
  return () => {
    dead = true;
    off?.();
  };
}

export type Phase = "idle" | "selecting" | "countdown" | "recording" | "paused" | "saving";

export type CaptureTarget =
  | { kind: "screen"; monitor?: number }
  | { kind: "region"; x: number; y: number; width: number; height: number }
  | { kind: "window"; hwnd: number; title: string };

export interface RecState {
  phase: Phase;
  /** Recorded time in milliseconds, paused time excluded. */
  elapsedMs: number;
  countdown: number;
  micOn: boolean;
  micMuted: boolean;
  target?: string;
}

export interface SavedItem {
  kind: "video" | "image";
  path: string;
  /** Asset URL of a small preview image. */
  thumb: string;
  width: number;
  height: number;
  durationMs?: number;
  bytes: number;
}

export type Edge = "top" | "bottom" | "left" | "right";
export type BarMode = "pill" | "hidden" | "open";

export interface Settings {
  folder: string;
  fps: 30 | 60;
  mic: boolean;
  systemAudio: boolean;
  showInput: boolean;
  countdown: number;
  shortcut: string;
  screenshotShortcut: string;
  /** Print Screen, Win+Shift+S and Win+Shift+R open this app instead of Windows' own tools. */
  systemKeys: boolean;
  barMode: BarMode;
  dockEdge: Edge;
  dockOffset: number;
  launchAtLogin: boolean;
  cursor: boolean;
}

export const defaultSettings: Settings = {
  folder: "",
  fps: 60,
  mic: false,
  systemAudio: true,
  showInput: true,
  countdown: 3,
  shortcut: "Alt+Shift+N",
  screenshotShortcut: "Alt+Shift+S",
  systemKeys: true,
  barMode: "pill",
  dockEdge: "bottom",
  dockOffset: 0.5,
  launchAtLogin: false,
  cursor: true,
};

export function formatTime(ms: number) {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = h ? String(m).padStart(2, "0") : String(m);
  return `${h ? `${h}:` : ""}${mm}:${String(sec).padStart(2, "0")}`;
}

export function formatBytes(n: number) {
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

export function fileName(path: string) {
  return path.split(/[\\/]/).pop() ?? path;
}
