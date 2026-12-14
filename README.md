# Recordly

A screen recorder for Windows that waits at the edge of the screen as a small black pill. Point at it and it opens: record the screen, a window or an area, take a screenshot, mark up what went wrong, and send it.

![Recordly open at the bottom of the screen](docs/media/hero.jpg)

Recordly is made for showing someone a problem: an animation that jumps, a panel that lands in the wrong place, a form that fails. It records at 60 fps, can show your clicks and shortcuts, and lets you point at the exact moment something breaks.

## The bar

| Opens when you rest on it | Docks on any edge |
|---|---|
| ![The pill opening](docs/media/open.gif) | ![Dragging the pill to the left edge](docs/media/drag.gif) |

- At rest it's a 58 × 10 px pill. It opens only if the pointer stays on it for a quarter of a second, so passing over it does nothing.
- Drag it to the top, bottom, left or right edge. On the sides the menu becomes a column.
- It hides during full-screen video, games and slides, and it never appears in its own recordings or screenshots.
- The round button in the corner puts it away to the tray. Click the tray icon or press **Alt + Shift + N** to bring it back.
- Clicking the bar never takes focus from the app you're recording.

## Recording

- Full screen, one window, or an area you drag out and adjust before starting.
- System sound and microphone on one track.
- A three-second countdown, then a small timer with pause, mute, discard and stop.
- Clicks and shortcuts are recorded next to the video, so the editor can show them. Typed text is never stored: only shortcuts and keys like Enter or Esc.

## Screenshots and markup

![The markup window](docs/media/markup.jpg)

Every screenshot is copied to the clipboard the moment it's taken, like Windows does. **Mark up** opens it with arrows, boxes, circles, lines, pen, text, highlighter, blur, numbered steps and a spotlight. Copy, save, or pin it on top of other windows.

Press **Ctrl + T** to find the text in a screenshot. Drag across words and press **Ctrl + C**, or copy it all. It uses the text recognition built into Windows, so it works offline and reads the languages installed on your PC.

![Selecting text in a screenshot](docs/media/text.jpg)

## Editor

![The editor](docs/media/editor.jpg)

- Each mark is a bar on the timeline. Move or stretch it so it shows exactly while the problem happens.
- Trim the start and end.
- Recorded clicks show as rings and shortcuts as small key labels.
- Export as MP4 (original size, 1080p or 720p) or GIF. Your edits are kept, so reopening a recording brings them back.

## Windows' capture keys

While Recordly runs it handles Windows' own screenshot keys, so there's one tool and one folder:

| Key | What it does |
|---|---|
| Print Screen | Pick an area, a window or the whole screen |
| Win + Shift + S | The same picker (the Snipping Tool stays closed) |
| Win + Print Screen | The whole screen at once |
| Alt + Print Screen | The window in front |
| Win + Shift + R | Record an area; press again to stop |

Nothing in Windows is changed: quit Recordly and the keys go back to Windows. Game Bar's keys are left alone. You can turn this off in **Settings › Shortcuts**.

## Install

Download `Recordly_2.0.0_x64-setup.exe` from [Releases](https://github.com/moshtaqi/Recordly/releases) and run it. It installs for your user only, with no admin rights needed.

Needs Windows 10 (version 2004 or later) or Windows 11, 64-bit. WebView2 is installed with Windows 11 and is downloaded by the installer if it's missing.

## Build from source

You need [Rust](https://rustup.rs), [Node.js](https://nodejs.org) 20 or later, and the [Tauri prerequisites](https://tauri.app/start/prerequisites/) for Windows.

```
npm install
npx tauri dev      # run with hot reload
npx tauri build    # installer in src-tauri/target/release/bundle/nsis
```

Set `NOTCH_RECORDER_HOME` to a folder to keep settings somewhere other than `%APPDATA%\Recordly`, for example while testing.

## How it's built

- **Tauri 2 and Rust** for the app, with **React** and TypeScript for the windows.
- **Windows Graphics Capture** and **Media Foundation** for capture and H.264 encoding, through a vendored copy of [windows-capture](https://github.com/NiiightmareXD/windows-capture) with cropping and pause added.
- **WASAPI** for system sound and the microphone.
- **Windows.Media.Ocr** for text recognition.
- [Mediabunny](https://mediabunny.dev) and gifenc for exporting edited videos and GIFs in the editor.

Recordly began as Notch Recorder, a small C# and WPF app with a notch at the top of the screen. The notch got in the way, so this version replaces it with the edge pill.

## Licence

MIT. See [LICENSE](LICENSE) and [THIRD_PARTY.md](THIRD_PARTY.md).
