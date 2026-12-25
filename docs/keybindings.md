# Key bindings

Keyboard bindings live in `src/keybindings/`, independently of React and
Electron. The package owns normalization, matching, formatting, persistence,
conflict detection, and subscriptions. `useKeybindings` is the small React
adapter; `useKeyboardShortcuts` maps resolved actions onto app services.

## Defaults

| Shortcut | Action |
| --- | --- |
| `Space` | Play or pause |
| `N` / `Cmd/Ctrl + Right` | Next track |
| `P` / `Cmd/Ctrl + Left` | Previous track |
| `Shift + Right/Left` | Skip ten seconds forward or back |
| `,` / `.` | Slower or faster, at the same pitch |
| `B` | Start a loop, end it, stop looping |
| `S` | Toggle shuffle |
| `M` | Mute |
| `Cmd/Ctrl + Up/Down` | Change volume |
| `L` | Toggle lyrics |
| `Alt + Left/Right`, or a mouse's side buttons | Back or forward |
| `Cmd/Ctrl + J` | Show what is playing in its list |
| `Cmd/Ctrl + F` | Search |
| `Cmd/Ctrl + ,` | Open settings |
| `Cmd/Ctrl + L` | Open library |
| `Cmd/Ctrl + P` | Open now playing |
| `Cmd/Ctrl + E` | Toggle the side menu |
| `Cmd/Ctrl + I` | Edit tags for the focused track |

In the track list, the arrow keys, `Home`, `End` and `Page Up/Down` move, `Shift`
extends the selection, `Enter` plays, `Left` closes the group, `Delete` takes tracks
out of a playlist or the queue, and `Escape` clears the selection.

Hardware media keys are not bindings. They arrive through the system's own media
controls — see `useMediaSession`.

Bindings are customizable under **Settings → Hotkeys** and update immediately.
A shortcut can belong to only one command. `Delete` or `Backspace` clears the
focused binding, and **Reset hotkeys** restores the defaults.

Navigation and layout chords remain global while an input or textarea has
focus. Playback letters, arrows, volume, and Space stay with the editing control
so keyboard entry and native button activation are never stolen.

## Standalone use

Use `createKeybindingStore(storage?, defaults?)` for an isolated store. A
storage adapter only needs `read()` and `write(value)`. Call
`shortcutFromEvent()` to normalize a keyboard event, `actionForEvent()` to
resolve it, and `formatShortcut()` for platform-aware display text. The app's own
store, and where it is kept, is `src/app/services/keybindings.ts`.
