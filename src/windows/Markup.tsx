import { useCallback, useEffect, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { History, render, type Ann, type Tool } from "../ui/annotate";
import { fileName, inApp, invoke, listen } from "../ui/bridge";
import { TitleBar, useToast } from "../ui/chrome";
import { canvasPng, copyPng, pathFromQuery, readBytes, writeBytes } from "../ui/files";
import { IconCopy, IconDownload, IconPin } from "../ui/icons";
import { Stage } from "../ui/Stage";
import { Toolbar, toolForKey } from "../ui/Toolbar";
import "./markup.css";

/** Marks up a screenshot: arrows, boxes, text, steps, blur and spotlight, then copy or save. */
export default function Markup() {
  const [path, setPath] = useState(pathFromQuery() || (inApp ? "" : "/sample-shot.png"));
  const [image, setImage] = useState<ImageBitmap | null>(null);
  const [error, setError] = useState("");
  const [anns, setAnns] = useState<Ann[]>([]);
  const [tool, setTool] = useState<Tool>("arrow");
  const [color, setColor] = useState("#ff3b30");
  const [size, setSize] = useState<1 | 2 | 3>(2);
  const [selected, setSelected] = useState<string | null>(null);
  const [savedTo, setSavedTo] = useState<string | null>(null);
  const [, bump] = useState(0);
  const history = useRef(new History());
  const [toast, showToast] = useToast();

  // A new screenshot can be sent to an open markup window.
  useEffect(() => listen<string>("file://open", (p) => setPath(p)), []);

  useEffect(() => {
    if (!path) return;
    let alive = true;
    setImage(null);
    setAnns([]);
    setSavedTo(null);
    history.current = new History();
    readBytes(path)
      .then((buf) => createImageBitmap(new Blob([buf])))
      .then((bmp) => alive && setImage(bmp))
      .catch((e) => alive && setError(String(e)));
    return () => {
      alive = false;
    };
  }, [path]);

  const commit = useCallback((before: Ann[]) => {
    history.current.push(before);
    setSavedTo(null);
    bump((n) => n + 1);
  }, []);

  const undo = useCallback(() => {
    const prev = history.current.undo(anns);
    if (prev) {
      setAnns(prev);
      setSelected(null);
      bump((n) => n + 1);
    }
  }, [anns]);

  const redo = useCallback(() => {
    const next = history.current.redo(anns);
    if (next) {
      setAnns(next);
      bump((n) => n + 1);
    }
  }, [anns]);

  /** The finished picture, at full resolution. */
  const flatten = useCallback(async () => {
    if (!image) throw new Error("Nothing to save yet");
    const c = document.createElement("canvas");
    c.width = image.width;
    c.height = image.height;
    render(c.getContext("2d")!, image, image.width, image.height, anns);
    return canvasPng(c);
  }, [image, anns]);

  const copy = useCallback(async () => {
    try {
      await copyPng(await flatten());
      showToast("Copied to the clipboard");
    } catch (e) {
      showToast(String(e));
    }
  }, [flatten, showToast]);

  const save = useCallback(async () => {
    try {
      const target = savedTo ?? (await invoke<string>("sibling_name", { path, suffix: "marked up", ext: "png" })) ?? path;
      await writeBytes(target, await flatten());
      setSavedTo(target);
      showToast(`Saved as ${fileName(target)}`);
      return target;
    } catch (e) {
      showToast(String(e));
      return null;
    }
  }, [flatten, path, savedTo, showToast]);

  const pin = useCallback(async () => {
    const target = await save();
    if (target) invoke("open_window", { name: "pin", path: target });
  }, [save]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if (mod && e.key.toLowerCase() === "y") {
        e.preventDefault();
        redo();
      } else if (mod && e.key.toLowerCase() === "c" && !window.getSelection()?.toString()) {
        e.preventDefault();
        copy();
      } else if (mod && e.key.toLowerCase() === "s") {
        e.preventDefault();
        save();
      } else if (mod && e.key.toLowerCase() === "w") {
        e.preventDefault();
        if (inApp) getCurrentWindow().close();
      } else {
        const t = toolForKey(e);
        if (t) setTool(t);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undo, redo, copy, save]);

  return (
    <div className="app markup">
      <TitleBar
        title={
          <>
            {path ? fileName(path) : "Mark up"}
            {image && (
              <small className="num">
                {image.width} × {image.height}
              </small>
            )}
          </>
        }
      />
      <div className="markup-bar">
        <Toolbar
          tool={tool}
          onTool={(t) => {
            setTool(t);
            if (t !== "select") setSelected(null);
          }}
          color={color}
          onColor={(c) => {
            setColor(c);
            if (selected) {
              commit(anns);
              setAnns(anns.map((a) => (a.id === selected ? { ...a, color: c } : a)));
            }
          }}
          size={size}
          onSize={(s) => {
            setSize(s);
            if (selected) {
              commit(anns);
              setAnns(anns.map((a) => (a.id === selected ? { ...a, size: s } : a)));
            }
          }}
          canUndo={history.current.canUndo}
          canRedo={history.current.canRedo}
          onUndo={undo}
          onRedo={redo}
        />
        <div className="markup-actions">
          <button className="btn btn--ghost" onClick={pin} disabled={!image} data-tip="Keep it on top of other windows" >
            <IconPin size={16} /> Pin
          </button>
          <button className="btn" onClick={copy} disabled={!image}>
            <IconCopy size={16} /> Copy
          </button>
          <button className="btn btn--primary" onClick={save} disabled={!image}>
            <IconDownload size={16} /> {savedTo ? "Saved" : "Save"}
          </button>
        </div>
      </div>
      {error ? (
        <div className="markup-empty">{error}</div>
      ) : image ? (
        <Stage
          width={image.width}
          height={image.height}
          source={image}
          anns={anns}
          onChange={(next) => {
            setAnns(next);
            setSavedTo(null);
          }}
          onCommit={commit}
          tool={tool}
          color={color}
          size={size}
          selected={selected}
          onSelect={setSelected}
        />
      ) : (
        <div className="markup-empty" />
      )}
      {toast}
    </div>
  );
}
