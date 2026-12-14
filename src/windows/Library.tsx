import { useCallback, useEffect, useMemo, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { formatBytes, inApp, invoke, listen } from "../ui/bridge";
import { TitleBar, useToast } from "../ui/chrome";
import { IconCopy, IconFolder, IconPen, IconSearch, IconTrash } from "../ui/icons";
import "./library.css";

interface Item {
  path: string;
  name: string;
  kind: "video" | "gif" | "image";
  bytes: number;
  modified: number;
  thumb?: string | null;
  edited: boolean;
}

type Filter = "all" | "video" | "image";

const sample: Item[] = inApp
  ? []
  : [
      { path: "/sample-clip.mp4", name: "Recording 2026-12-14 at 09.52.49.mp4", kind: "video", bytes: 8_622_121, modified: Date.now() - 6e5, edited: true },
      { path: "/sample-shot.png", name: "Screenshot 2026-12-14 at 09.55.14.png", kind: "image", bytes: 179_000, modified: Date.now() - 3e5, edited: false },
    ];

/** Outside the app, `?items=` loads a demo list instead of the built-in one. */
const demoItems = !inApp ? new URLSearchParams(location.search).get("items") : null;

function src(path: string) {
  return inApp ? convertFileSrc(path) : path;
}

function dayLabel(ms: number) {
  const d = new Date(ms);
  const today = new Date();
  const yesterday = new Date(Date.now() - 864e5);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === yesterday.toDateString()) return "Yesterday";
  return d.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });
}

/** Every recording and screenshot in the folder, newest first, grouped by day. */
export default function Library() {
  const [items, setItems] = useState<Item[]>(sample);
  useEffect(() => {
    if (demoItems)
      fetch(demoItems)
        .then((r) => r.json())
        .then((list: Item[]) => setItems(list.map((it, i) => ({ ...it, modified: Date.now() - (i + 1) * 47e5 }))));
  }, []);
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [loaded, setLoaded] = useState(!inApp);
  const [toast, showToast] = useToast();

  const refresh = useCallback(() => {
    if (!inApp) return;
    invoke<Item[]>("list_media").then((list) => {
      setItems(list);
      setLoaded(true);
    });
  }, []);

  useEffect(() => {
    refresh();
    const offs = [listen("rec://saved", refresh), listen("settings://changed", refresh)];
    window.addEventListener("focus", refresh);
    return () => {
      offs.forEach((f) => f());
      window.removeEventListener("focus", refresh);
    };
  }, [refresh]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((i) => (filter === "all" || (filter === "video" ? i.kind !== "image" : i.kind === "image")) && (!q || i.name.toLowerCase().includes(q)));
  }, [items, filter, query]);

  const days = useMemo(() => {
    const map = new Map<string, Item[]>();
    for (const i of shown) {
      const k = dayLabel(i.modified);
      map.set(k, [...(map.get(k) ?? []), i]);
    }
    return [...map];
  }, [shown]);

  const remove = async (item: Item) => {
    try {
      await invoke("trash_media", { path: item.path });
      setItems((list) => list.filter((i) => i.path !== item.path));
      showToast("Moved to the Recycle Bin");
    } catch (e) {
      showToast(String(e));
    }
  };

  return (
    <div className="app library">
      <TitleBar
        title="Recordings"
        left={
          <div className="seg lib-filter" role="radiogroup" aria-label="Show">
            {(["all", "video", "image"] as Filter[]).map((f) => (
              <button key={f} role="radio" aria-checked={filter === f} className={filter === f ? "is-on" : ""} onClick={() => setFilter(f)}>
                {f === "all" ? "All" : f === "video" ? "Videos" : "Screenshots"}
              </button>
            ))}
          </div>
        }
        right={
          <label className="lib-search">
            <IconSearch size={15} />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search" spellCheck={false} />
          </label>
        }
      />

      <div className="lib-scroll">
        {loaded && !items.length && (
          <div className="lib-empty">
            <h2>No recordings yet</h2>
            <p>Point at the notch at the top of your screen and choose what to record. Everything you save shows up here.</p>
          </div>
        )}
        {loaded && items.length > 0 && !shown.length && <div className="lib-empty"><p>Nothing matches “{query}”.</p></div>}

        {days.map(([day, list]) => (
          <section key={day} className="lib-day">
            <h2>{day}</h2>
            <div className="lib-grid">
              {list.map((item) => (
                <article key={item.path} className="card">
                  <button
                    className="card-thumb"
                    onClick={() => invoke("open_window", { name: item.kind === "image" ? "markup" : item.kind === "video" ? "editor" : "markup", path: item.path })}
                    onDoubleClick={() => invoke("open_path", { path: item.path })}
                    title={item.kind === "image" ? "Mark up" : "Edit"}
                  >
                    {item.kind === "image" || item.kind === "gif" ? (
                      <img src={src(item.path)} alt="" loading="lazy" draggable={false} />
                    ) : item.thumb ? (
                      <img src={src(item.thumb)} alt="" loading="lazy" draggable={false} />
                    ) : (
                      <video src={`${src(item.path)}#t=0.5`} preload="metadata" muted />
                    )}
                    <span className="card-kind">{item.kind === "video" ? "Video" : item.kind === "gif" ? "GIF" : "Screenshot"}</span>
                    {item.edited && <span className="card-edited">Edited</span>}
                  </button>
                  <div className="card-meta">
                    <div className="card-name" title={item.name}>
                      {new Date(item.modified).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}
                    </div>
                    <div className="card-size num">{formatBytes(item.bytes)}</div>
                  </div>
                  <div className="card-actions">
                    {item.kind !== "gif" && (
                      <button className="icon-btn" aria-label={item.kind === "image" ? "Mark up" : "Edit"} data-tip={item.kind === "image" ? "Mark up" : "Edit"} onClick={() => invoke("open_window", { name: item.kind === "image" ? "markup" : "editor", path: item.path })}>
                        <IconPen size={16} />
                      </button>
                    )}
                    <button
                      className="icon-btn"
                      aria-label="Copy"
                      data-tip="Copy"
                      onClick={async () => {
                        await invoke(item.kind === "image" ? "copy_image_file" : "copy_file", { path: item.path });
                        showToast(item.kind === "image" ? "Picture copied" : "File copied. Paste it into a chat or email.");
                      }}
                    >
                      <IconCopy size={16} />
                    </button>
                    <button className="icon-btn" aria-label="Show in folder" data-tip="Show in folder" onClick={() => invoke("reveal_path", { path: item.path })}>
                      <IconFolder size={16} />
                    </button>
                    <button className="icon-btn" aria-label="Move to Recycle Bin" data-tip="Move to Recycle Bin" onClick={() => remove(item)}>
                      <IconTrash size={16} />
                    </button>
                  </div>
                </article>
              ))}
            </div>
          </section>
        ))}
      </div>
      {toast}
    </div>
  );
}
