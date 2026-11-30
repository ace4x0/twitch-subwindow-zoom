# Twitch Sub-Window Zoom

Fullscreens one of the small picture-in-picture windows inside a Twitch stream
(built for MurderCrumpet's two-contestant layout, works on any channel).

The windows are part of the streamer's single video, so this zooms + crops the
video rather than opening a separate feed. Set quality to **Source** for the
sharpest result.

| Window 1 zoomed | 1 + 2 side by side | Show boxes |
|---|---|---|
| ![Window 1 zoomed, with the name, streamer and votes](docs/zoomed-window1.jpg) | ![Both windows side by side with names above](docs/Dual_screen.jpg) | ![Outlines of every area the extension reads](docs/show-boxes.jpg) |

Also works on MurderCrumpet's VOD archive, [crump.gg/vods](https://crump.gg/vods).

Works in Chrome, Edge, Brave and Opera (not Firefox). It only runs on
twitch.tv and crump.gg, only stores its own settings, and sends nothing anywhere. About once a
day it asks GitHub for the newest version number, and if there's a newer release
the toolbar icon shows **NEW** and its popup links to the download.

## Install
1. Download the latest `twitch-subwindow-zoom-vX.Y.Z.zip` from
   [Releases](../../releases/latest) and unzip it somewhere you'll keep it
   (the browser loads the extension from that folder).
2. Open `chrome://extensions` (Edge: `edge://extensions`) and turn on
   **Developer mode**.
3. Click **Load unpacked** and pick the unzipped `twitch-subwindow-zoom` folder
   (the one containing `manifest.json`).
4. Reload your Twitch tab.

Chrome may warn about developer-mode extensions at startup — that's normal for
extensions installed this way.

### Updating
When there's a new version the extension's toolbar icon shows **NEW**; click it
for the download link. Unzip the new zip over the old folder, click the reload ↻
icon on the extension in your browser's extensions page (the popup has a button
that opens it), then reload the Twitch tab.

## Use
Move the mouse over the player — a toolbar appears at the top centre and hides
itself after 2.5 s without movement. It only appears on the channels listed in the
extension's popup (MurderCrumpet to start with; add others there), or on any
stream / VOD while the two-window contest layout is on screen, so other channels
look normal.

On the full stream, click anywhere on Window 1 or Window 2 to zoom it and go
fullscreen (hovering also shows a **⛶ Fullscreen** button in its corner).
Hovering over the gap between them shows a **1 + 2** button. Shift-click any of
these to zoom without going fullscreen.

While zoomed into a window, click anywhere on it to go back to the full stream
(or to 1 + 2, if that's where you zoomed in from).

| Control | Action |
|---|---|
| **Window 1 / 2 / 3** (Alt+1 / Alt+2 / Alt+3) | Zoom that window and go fullscreen. Window 3 = top-right video. Shift-click = zoom without fullscreen. Click again to toggle off. |
| **1 + 2** (Alt+4) | Window 1 on the left and Window 2 on the right, each as big as they fit. Vote numbers / streamer / popup overlays still show. Click either window to zoom it (click again to go back to 1 + 2); click the black space or press Esc for the full stream. |
| **Full stream** (Alt+0) | Back to normal view |
| **Set 1 / 2 / 3** | Drag a box over the video to define that window's area (saved per channel) |
| **Votes** | Show the two vote numbers in the bottom-right corner while zoomed. The extension reads the numbers and shows them as clean text; if it isn't sure of a reading it shows a picture of them instead. Hover for what it's reading. On by default. |
| **Names** | Show each contestant's name: top-left when zoomed into Window 1 / 2, and above each window in 1 + 2. On by default. |
| **Set votes** | Drag a box around the left vote number, then the right one, if the copy shows the wrong spot |
| **Streamer** | Toggle a live copy of the streamer (bottom-left of the stream) in the bottom-left corner while zoomed. On by default. |
| **Set streamer** | Drag a box around the streamer if the copy is off |
| **Popup** | While zoomed on Window 1 or 2, show a live copy of the top-right popup (Window 3) in the top-right corner when it appears — same share of the screen as on stream. Only shows on a view that isn't set to auto-switch. On by default. |
| **Auto 2→3** | When zoomed on Window 2, switch to (zoom into) Window 3 when it appears and back when it leaves. The dot turns green when Window 3 is detected; hover the button for what it sees. On by default. |
| **Auto 1→3** | Same, but from Window 1. On by default. |
| **Both** | Turns Auto 1→3 and Auto 2→3 on or off together. |
| **Auto play** | Watches Windows 1 and 2: zooms whichever one is playing while the other is frozen; full stream when both or neither are playing. Picking a view yourself pauses it until that playing/frozen state changes. Hover for what it sees. On by default. |
| **1+2 when both play** | Auto play option: when both clips are playing, show **1 + 2** side by side instead of the full stream. Off by default. |
| **Keep zoom on pause** | Auto play option: when both clips are paused, stay on the current view instead of going to the full stream, until a clip plays again. Off by default. |
| **Transition** | How the picture moves when the view changes. **Zoom** (default): it glides into a window and back out, slides between windows, and splits into 1 + 2. **Fade**: a quick cross-fade. **Off**: an instant cut. Click to cycle. |
| **Speed** | How quickly Auto play switches: **Quick** (good for fast back-and-forth), **Normal** (default) or **Steady** (ignores short blips). Click to cycle. |
| **Auto stream→3** | Same, but from the full (unzoomed) stream. Off by default. In **1 + 2** mode, and on the full stream while **Auto play** is on, the button controls separate remembered settings for those (both on by default). |
| **Show boxes** | Outline + label every saved area on the full stream so you can check they line up. Click again to hide. |
| **Defaults** | Restore built-in areas |

Leaving fullscreen (Esc) returns to the normal view.

**Turning it off:** click the extension's icon in the browser toolbar (pin it from the puzzle-piece menu) and flip the switch. Twitch goes straight back to normal on every open tab, and the icon shows **OFF**. Your settings are kept for when you switch it back on.

**Alt+D** shows a small debug panel with what the automatic features see (layout found, how much each window is changing, playing/frozen, popup, vote reading). Handy for screenshots when something behaves oddly.

The automatic features (Auto play, the popup switch, click/hover-to-zoom on the
full stream) only run while the two-window contest layout is on screen. When the
streamer switches to a normal scene they stand down and any automatic zoom goes
back to the full stream; the toolbar buttons still work if you want them.

The extension finds the two contestant frames itself (they're black boxes with
the picture centred in them), so if the streamer moves or resizes them it follows
along: the windows, names and vote numbers are all placed relative to the frames.
Boxes you draw with a **Set** button always win over what it finds.

Window 3 (the top-right popup) comes in several sizes; its box is detected
automatically by finding where it covers the black bar along the top of
Window 2's frame. If you pick a view yourself while the popup is up, the
auto-switches stand down until it goes away.


If the streamer changes their layout, or the default boxes are a bit off, use
**Set 1 / Set 2** once — it's remembered.

Window 3's box reaches a little below the popup so the "X just gifted N subs!"
line is included, and is widened for narrow popups so that line isn't cut off.

## Feedback
Bugs, ideas and questions: please open an
[issue](../../issues) (or a pull request) here on GitHub.

## License
MIT — free to use, change and share. Improvements welcome via issues or pull requests.
