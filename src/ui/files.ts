import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import { inApp } from "./bridge";

/** File bytes from disk. In a plain browser preview the path is treated as a URL. */
export async function readBytes(path: string): Promise<ArrayBuffer> {
  if (!inApp) return (await fetch(path)).arrayBuffer();
  return tauriInvoke<ArrayBuffer>("read_file", { path });
}

export async function writeBytes(path: string, data: ArrayBuffer | Uint8Array) {
  if (!inApp) return console.info("[preview] write", path, data.byteLength);
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  await tauriInvoke("write_file", bytes, { headers: { "x-path": encodeURIComponent(path) } });
}

export async function copyPng(data: ArrayBuffer) {
  if (!inApp) return;
  await tauriInvoke("copy_png", new Uint8Array(data));
}

export async function canvasPng(canvas: HTMLCanvasElement): Promise<ArrayBuffer> {
  const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/png"));
  if (!blob) throw new Error("Could not draw the picture");
  return blob.arrayBuffer();
}

export function pathFromQuery() {
  return new URLSearchParams(location.search).get("path") ?? "";
}
