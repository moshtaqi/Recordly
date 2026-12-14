import { StrictMode, lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { inApp } from "./ui/bridge";
import "./ui/theme.css";

const Notch = lazy(() => import("./windows/Notch"));
const Selector = lazy(() => import("./windows/Selector"));
const Markup = lazy(() => import("./windows/Markup"));
const Pin = lazy(() => import("./windows/Pin"));
const Editor = lazy(() => import("./windows/Editor"));
const Settings = lazy(() => import("./windows/Settings"));
const Library = lazy(() => import("./windows/Library"));

/** Each window loads the same page and picks its screen from its label (or `?window=` in a browser). */
const name = inApp ? getCurrentWindow().label.split("-")[0] : (new URLSearchParams(location.search).get("window") ?? "notch");

const screens: Record<string, React.LazyExoticComponent<() => React.JSX.Element>> = {
  notch: Notch,
  selector: Selector,
  markup: Markup,
  pin: Pin,
  editor: Editor,
  settings: Settings,
  library: Library,
};

const Screen = screens[name] ?? Notch;
document.documentElement.dataset.window = name;
// In a plain browser, stand in for a desktop so the black notch has something to sit on.
// A stand-in desktop behind the bar in the browser preview, unless it is layered over another page.
if (!inApp && name === "notch" && window.top === window) document.body.style.background = "linear-gradient(160deg, #8a8f99, #c9ccd2)";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Suspense fallback={null}>
      <Screen />
    </Suspense>
  </StrictMode>,
);
