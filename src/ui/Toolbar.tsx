import type { ReactNode } from "react";
import { COLORS, TOOLS, type Tool } from "./annotate";
import {
  IconArrow,
  IconBlur,
  IconEllipse,
  IconHighlight,
  IconLine,
  IconPen,
  IconRect,
  IconRedo,
  IconSelect,
  IconSpotlight,
  IconStep,
  IconText,
  IconUndo,
} from "./icons";
import "./toolbar.css";

const ICONS: Record<Tool, ReactNode> = {
  select: <IconSelect />,
  arrow: <IconArrow />,
  rect: <IconRect />,
  ellipse: <IconEllipse />,
  line: <IconLine />,
  pen: <IconPen />,
  text: <IconText />,
  highlight: <IconHighlight />,
  blur: <IconBlur />,
  step: <IconStep />,
  spotlight: <IconSpotlight />,
};

interface Props {
  tool: Tool;
  onTool: (t: Tool) => void;
  color: string;
  onColor: (c: string) => void;
  size: 1 | 2 | 3;
  onSize: (s: 1 | 2 | 3) => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  /** Extra tools, for example the editor's zoom. */
  extra?: ReactNode;
}

export function Toolbar(p: Props) {
  return (
    <div className="toolbar" role="toolbar" aria-label="Markup tools">
      <div className="toolbar-group">
        {TOOLS.map(({ tool, label, key }) => (
          <button
            key={tool}
            className={`tool${p.tool === tool ? " is-on" : ""}`}
            aria-label={label}
            aria-pressed={p.tool === tool}
            data-tip={`${label}  ${key}`}
            onClick={() => p.onTool(tool)}
          >
            {ICONS[tool]}
          </button>
        ))}
        {p.extra}
      </div>

      <span className="toolbar-sep" />

      <div className="toolbar-group" role="radiogroup" aria-label="Colour">
        {COLORS.map((c) => (
          <button
            key={c.value}
            role="radio"
            aria-checked={p.color === c.value}
            aria-label={c.name}
            data-tip={c.name}
            className={`swatch${p.color === c.value ? " is-on" : ""}`}
            style={{ "--swatch": c.value } as React.CSSProperties}
            onClick={() => p.onColor(c.value)}
          />
        ))}
      </div>

      <span className="toolbar-sep" />

      <div className="toolbar-group" role="radiogroup" aria-label="Size">
        {([1, 2, 3] as const).map((s) => (
          <button
            key={s}
            role="radio"
            aria-checked={p.size === s}
            aria-label={["Thin", "Medium", "Thick"][s - 1]}
            data-tip={["Thin", "Medium", "Thick"][s - 1]}
            className={`tool size${p.size === s ? " is-on" : ""}`}
            onClick={() => p.onSize(s)}
          >
            <span className="size-dot" style={{ width: 3 + s * 3, height: 3 + s * 3 }} />
          </button>
        ))}
      </div>

      <span className="toolbar-sep" />

      <div className="toolbar-group">
        <button className="tool" aria-label="Undo" data-tip="Undo  Ctrl Z" disabled={!p.canUndo} onClick={p.onUndo}>
          <IconUndo />
        </button>
        <button className="tool" aria-label="Redo" data-tip="Redo  Ctrl Shift Z" disabled={!p.canRedo} onClick={p.onRedo}>
          <IconRedo />
        </button>
      </div>
    </div>
  );
}

/** Single-key shortcuts for the tools, ignored while typing. */
export function toolForKey(e: KeyboardEvent): Tool | null {
  if (e.ctrlKey || e.metaKey || e.altKey) return null;
  const t = e.target as HTMLElement;
  if (t.isContentEditable || t.tagName === "INPUT" || t.tagName === "TEXTAREA") return null;
  return TOOLS.find((x) => x.key === e.key.toUpperCase())?.tool ?? null;
}
