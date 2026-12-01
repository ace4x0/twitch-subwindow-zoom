# Twitch Sub-Window Zoom

Fullscreens one of the small picture-in-picture windows inside a Twitch stream
(built for MurderCrumpet's two-contestant layout, works on any channel).

The windows are part of the streamer's single video, so this zooms + crops the
video rather than opening a separate feed. Set quality to **Source** for the
sharpest result.

| Window 1 zoomed | 1 + 2 side by side | Show boxes |
|---|---|---|
| ![Window 1 zoomed, with the name, streamer, votes and a mini view of Window 2](docs/zoomed-window1.jpg) | ![Both windows side by side with names above](docs/Dual_screen.jpg) | ![Outlines of every area the extension reads](docs/show-boxes.jpg) |

| More options menu | Rounds |
|---|---|
| ![The More options menu with switches for each feature](docs/menu.jpg) | ![The Rounds panel listing each matchup's final votes](docs/rounds.jpg) |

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
The first time the contest is on screen, a welcome screen shows the three ways to
watch, with a picture of each: **Follow the clip** (Auto zooms into whichever window
is playing), **Side by side** (1 + 2, zooming in when only one plays) or **I'll pick**
(the normal stream; you zoom yourself). Pick one and the screen shrinks to a small
strip in the bottom-right corner, so you can watch it work and try the others; press
**Done** when you're happy. You can change it any time in More options, and
**Show welcome** brings the screen back (if the contest isn't on screen then, it asks
you to open it and press play).

Move the mouse over the player — a toolbar appears at the top centre and hides
itself after 2.5 s without movement. It only appears on the channels listed in the
extension's popup (MurderCrumpet to start with; add others there), or on any
stream / VOD while the two-window contest layout is on screen, so other channels
look normal.

On the full stream, click anywhere on Window 1 or Window 2 to zoom it
(hovering also shows a **⛶ Zoom** button in its corner). Hovering over the gap
between them shows a **1 + 2** button. Nothing goes fullscreen unless you want
it to: use the player's own fullscreen button, turn on **Also go fullscreen** in More
options, or Shift-click (which does the opposite of that option).

While zoomed into a window, click anywhere on it to go back to the full stream
(or to 1 + 2, if that's where you zoomed in from).

The toolbar uses small pictures; hover any button for what it does.

| Button | Action |
|---|---|
| **1 / 2 / 3** (Alt+1 / Alt+2 / Alt+3) | Zoom that window. Window 3 = the top-right popup. Shift-click = also go fullscreen. Click again to toggle off. |
| **Two boxes** = 1 + 2 (Alt+4) | Window 1 on the left and Window 2 on the right, each as big as they fit. Click either window to zoom it (click again to go back to 1 + 2); clicking the black space pauses / plays, like a click on the player. A **Full stream** button under the windows (shown when you move the mouse) goes back; so does Esc or the toolbar's Full stream button. |
| **Full stream** (Alt+0) | Back to the normal view. |
| **▶ Auto** | Auto play: zooms whichever of Window 1 / 2 is playing; full stream when both or neither are. Once voting opens (the votes move past 0 - 0) it stops zooming in and stays on the full stream (or 1 + 2, see **Use 1 + 2** below) until the next pair comes up. Picking a view yourself pauses it until that playing/frozen state changes. Hover for what it sees. On by default. |
| **Trophy** = Rounds | A panel listing each matchup: both names, the final votes, the winner outlined. The copy button puts the list on the clipboard as a picture (to paste into Discord etc.). Each stream / VOD keeps its own list, saved through reloads for 12 hours from its first round. The bin button (or **Clear rounds** in More options) wipes it. **Best effort:** the numbers are read from the video picture, so something passing in front of them can cause a misread; a round keeps the reading that stayed on screen longest (its final result, even if votes were taken away). |
| **Gear** = More options | Opens the menu below. |
| **Pause / play** (middle of the player) | In the Window 1 / 2 / 3 and 1 + 2 views, a round button in the middle pauses / plays (there, a click on the picture changes the view instead). Shows when you move the mouse. |

**More options** (the gear menu):

| Option | Action |
|---|---|
| **When you pick a view: Also go fullscreen** | When on, the 1 / 2 / 3 / 1 + 2 buttons and clicking a window also make the player fullscreen (Shift-click then zooms without it). Off by default. |
| **Votes** | The two vote numbers, bottom-right, while zoomed. Read as clean text; if a reading is unsure a picture of the numbers is shown instead. On by default. |
| **Names** | Each contestant's name: top-left when zoomed into Window 1 / 2, and above each window in 1 + 2. On by default. |
| **Streamer** | A live copy of the streamer, bottom-left, while zoomed. On by default. |
| **Other window** | While zoomed on Window 1 or 2, a small live view of the other window, top-right. Click it to switch. On by default. |
| **Name flash** | The contestant's name shows big in the middle for a moment when a new one is zoomed. On by default. |
| **Popups: Copy while zoomed** | While zoomed on Window 1 or 2, a live copy of the popup (Window 3) top-right when one appears. Separate from switching to Window 3. On by default. |
| **Popups: Switch to Window 3 from** | Full stream / Window 1 / Window 2 / 1 + 2: switch to Window 3 when a popup appears and back when it leaves. The dot by **Popups** turns green while a popup is seen. All on by default (from the full stream: on while Auto play is on). Turning these off still leaves the copy above. |
| **Use 1 + 2** | Auto play: when to show 1 + 2 instead of the full stream. **Off** (default): never. **Both play**: when both clips are playing, which includes voting (if the streamer forgets to pause one clip while the other plays, both count as playing, so it shows 1 + 2 then too). **Always**: 1 + 2 whenever a single window isn't playing on its own, so it never goes back to the full stream (while the contest layout is on screen). |
| **Keep zoom on pause** | Auto play: when both clips are paused, stay on the current view until a clip plays again. Off by default. |
| **Switch delay** | Auto play: how long it waits before switching to the window that started playing (or away from one that stopped): **Short** (default, switches right away), **Medium** or **Long** (ignores brief movement). |
| **Transition** (Animation) | How the picture moves whenever the view changes, picked by you or by Auto play: **Zoom** (default) glides in and out and slides between windows, **Fade** cross-fades, **Off** cuts. |
| **Set 1 / 2 / 3, Set votes, Set streamer** | Drag a box over the video to define that area (saved per channel). |
| **Show boxes** | Outline every saved area on the full stream so you can check they line up. |
| **Reset areas** | Put the areas back to the built-in ones (other settings stay). |
| **Clear rounds** | Wipe the Rounds list for this stream / VOD (click twice). |
| **Restore defaults** | Put every setting for this channel back to how it came, the areas too (click twice). |
| **Show welcome** | Show the welcome screen again. |

Leaving fullscreen (Esc) returns to the normal view.

**Turning it off:** click the extension's icon in the browser toolbar (pin it from the puzzle-piece menu) and flip the switch. Twitch goes straight back to normal on every open tab, and the icon shows **OFF**. Your settings are kept for when you switch it back on.

**Alt+D** shows a small debug panel with what the automatic features see (layout found, how much each window is changing, playing/frozen, popup, vote reading). Handy for screenshots when something behaves oddly.

The automatic features (Auto play, the popup switch, click/hover-to-zoom on the
full stream) only run while the two-window contest layout is on screen. When the
streamer switches to a normal scene they stand down and any automatic zoom goes
back to the full stream; the toolbar buttons still work if you want them.

A clip that's wider than widescreen (cinematic, with black bars above and below
it) or narrower (a phone video, with black bars down the sides) is spotted, and
zooming fits the picture itself rather than the bars.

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
