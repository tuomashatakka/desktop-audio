# desktop-audio — Agent Guide

Electron + React + TypeScript music player. Bun only — never npm, yarn, or pnpm.

---

## Commands

```bash
bun install              # install deps
bun run start            # dev (electron-forge start)
bun run dev:web          # the browser build, in a tab
bun run lint             # eslint src tests config scripts
bun run typecheck        # tsc, for src and then for tests
bun run test             # vitest, in two projects: `node` and `dom`
bun run test:coverage    # with thresholds: 35% stmts/funcs, 30% branches
bun run package          # out/<name>-<platform>-<arch>
bun run test:e2e         # playwright, against what `package` made
bun run make             # installers
```

Always run `bun run lint && bun run typecheck && bun run test` before committing.
Lint is at **zero warnings**, and CI holds it there. Run `test:e2e` as well when a
change touches playback, menus, focus, window sizes or anything under `src/main`
or `src/workers` — on a machine without a display, under `xvfb-run`.

---

## Where Things Live

```
src/
├── main.ts, main/           # Main process: lifecycle, window, media://, worker clients
├── preload.ts, global.d.ts  # The bridge, and the one description of it
├── workers/                 # Node threads: scanner, db-reader, db-writer, analysis, wav
├── shared/                  # Pure code both sides use: file types, tags → fields, as-wav
├── keybindings/             # Standalone package: matching, formatting, storage
└── app/
    ├── components/atomic/       # Button, Input, Rating, WaveformProgress, etc.
    ├── components/composite/    # Player, TrackTable, LibraryGrid, ContextMenu, etc.
    ├── contexts/                # Settings, UI, Library, Audio, NowPlaying
    ├── data/                    # DataSource + HostBridge, for Electron and for a browser
    ├── hooks/                   # Everything that wires a module below to React
    ├── layout/                  # App shell, titlebar, sidebar, overlay host
    ├── services/                # No React: playback engine, library store, playlists,
    │                            #   settings, harmony analyzer, waterfall, DSP chain
    ├── workers/                 # Web Workers: waveform, analysis; tags, wav (browser build)
    ├── styles/                  # CSS entry point + all stylesheets
    ├── utils/                   # Pure: paths, order, search, grouping, layouts, lyrics, …
    └── views/                   # LibraryView, SettingsView, TagEditorView, DspView
```

```
tests/                       # Mirrors src/. `main/` and `workers/` run in Node, the rest in jsdom
tests/helpers/               # Fakes and fixtures — use these before writing another mock
tests/fixtures/audio/        # The same tone in every format the app lists
tests/e2e/                   # The real app, in Electron
config/                      # Forge, Vite, Vitest, ESLint, Playwright configs
docs/                        # STYLE_GUIDE.md, DESIGN_GUIDE.md, plans/
```

---

## Nothing Blocks

The app must never make anyone wait for it, and most of its shape follows from
that. Two threads can freeze it: the page's, and the **main process**, which also
routes input to the window — so a slow IPC handler is a frozen app however idle
the page is.

### Invariant: The Main Process Only Forwards

Nothing under `src/main` reads a file, queries the database or parses anything on
its own thread. Every request goes to a worker through `createWorkerClient`, and
the workers answer through `serve` (`src/workers/rpc.ts`). There are five, because
each does something the others must not wait for:

| Worker | Owns |
|---|---|
| `scanner-worker` | walking folders, reading tags, watching for changes |
| `db-reader` | hydrating the list, covers, single rows, waveforms |
| `db-writer` | tag edits (and writing them into files), forgetting |
| `analysis-worker` | the optional external analyzer, and stored results |
| `wav-worker` | decoding what Chromium cannot, for `media://` |

Quitting closes the windows at once and then waits, unseen, for `db-writer` to finish
(`src/main/quit.ts`): an edit saved a moment before must not be lost. It waits for as long
as the worker is heard from, so a handler that takes long has to `emit` on its way. Until
that is `settled` nothing has been ended, and whoever starts the app again simply has it back.

A drive on the network that stops answering keeps whoever reads from it for good. So there are
many more threads for files than Node has by itself (`main/file-threads`), or it would keep
everybody else as well, and quitting leaves without what does not end. The page can hang too:
its window closes without it after a moment, and it can be started over (`main/frozen-page`).
Every worker that touches the library's files asks by way of `answering`, which gives up on a
drive after half a minute without a sign and does not ask it again before it has said something:
it is left out, and the rest is scanned. Slow is not silent: every portion that is read from an
open file or written to one is a sign (`file-signs`), whoever does it. Which drive something is
on has to be known without asking the drive, or finding out is what hangs: `createDriveFinder`
follows the links on the way there itself, and stops where a drive begins that is not in this
computer. Everybody goes by what it says, or one drive is waited for under several names. Nothing
may go through the library's folders synchronously, `fs.watch(…, { recursive: true })` on Linux
included: `folder-watch` watches each folder as the scan goes into it.

One edit is one request, however many tracks it is of: `updateTracks` and `setArtwork`
take ids. A message per track froze the page for a large selection, and sent a cover
across as many times as there were tracks to put it on. Only past some thousands is it
split (`inPortions`), and then all of them are sent at once: what has not been sent when the
window closes is lost, so never put an `await` between a click and its message.

Bytes never cross the bridge. Audio and covers are `media://track/<path>` and
`media://artwork/<hash>` (`src/main/media-protocol.ts`), so `<audio>` and `<img>`
stream them, and Chromium decodes images off-thread.

### Invariant: Work That Grows With the Library Is Windowed, Sliced or Elsewhere

- **Windowed** — `utils/trackLayout` and `utils/gridLayout` compute where every row
  and card *would* be; `useScrollWindow` says which are near the viewport, and only
  those exist. That holds for grouped lists too, and for folders, whose rows are all
  one height (`useWindowedRows`). To focus a row that may not exist yet: `focusSoon`.
  After a jump only what can be seen is put on the page, and the margin around it a moment
  later. How a list was arranged is remembered for as long as there is that very list.
  The one row with `tabIndex={0}` has to be one that exists, or Tab goes past the list.
  Do not read a size or an offset in every render: that has the page laid out twice.
  `ResizeObserver` says the same for nothing.
  A list laid out anew stays where it was being read (`useScrollAnchor`). Place a
  section with an inset, never a transform: sticky headings go by layout.
- **Deferred** — `LibraryView` hands the list to `useDeferredValue` as a whole, so the
  button that was pressed answers first and the list is built while the page listens.
  That holds as long as the list is given what decides its shape (`grouping`, `density`,
  the tracks): what it looks up in a context changes at once, and builds it at once.
- **Sliced** — a pass over the whole library is written once, as a generator that
  yields every so often (`Steps` in `utils/schedule`), and the caller decides:
  `runNow` up to `SMALL` items, `runInSlices` beyond. In a component that is `useSteps`
  (`useArranged` for the lists, the tag editor for a selection), with the last result
  on screen meanwhile. Never write a second, unbroken version, nor hand a whole group to
  `sort`: without tags, everything is one group. `LibraryStore` publishes at most every 250 ms, in a transition.
- **Elsewhere** — decoding, waveforms and analysis run in Web Workers called through
  `createTaskClient`.

### Invariant: Time Has Its Own Subscription

`useAudio()` changes when *something happens*. The position changes several times a
second, and only `usePlaybackTime()` follows it — call it in the smallest component
that draws the time, with `false` while it is not showing. Anything drawn per frame
goes through `useFrameLoop` and a ref, and rests when there is nothing left to move.

### Writes Are Requested, Not Made

`store`/`storeJson` (`utils/storage`) queue a write for the next idle moment;
`pagehide` flushes. What grows with the library goes through `storeLong`, which keeps it out
of `localStorage` once it is long. Never call `localStorage.setItem` directly. In a test, call
`flushStorage()` before looking.

---

## CSS Architecture

Vite targets `chrome146` — native `@layer`, `@property`, `color-mix()`,
container queries, and CSS nesting are used directly. No Tailwind, no PostCSS,
no CSS-in-JS.

### Layer Order

```
@layer fonts, tokens, reset, base, components, layout, views, utilities;
```

Declared in `src/app/styles/main.css`. Every stylesheet belongs to exactly
one layer. The `fonts` layer is imported first so `@font-face` rules can never
be caught by a token override.

### Invariant: A File Per Layer, And Nothing Else In It

| File | What belongs in it |
|---|---|
| `base.css` | reset, then element-level defaults — `button`, `input`, headings, `<kbd>`. No class ever, bar `.app-root`. |
| `components.css` | every **named component**: buttons, inputs, the overlay, the player's own parts (`.chord-strip`, `.frequency-matrix`, `.eq-*`, `.dsp-*`, `.waveform-*`, sidebar rows). |
| `layout.css` | **structure only** — the app shell, the titlebar, the sidebar box, `.player-view` / `.player-content`, and every `@container player` / `data-height-tier` block. |
| `views.css` | one screen's rules: library, settings, tag editor, DSP. |

`base.css`'s `button` reset uses `--radius`, **not** `--control-radius`. Many
elements here are `<button>` because they are *activatable* — a folder row, a
group heading — and the 999px control radius turned every one of them into a
lozenge as soon as it took a background. `.button` sets the pill for things that
actually look like buttons.

The order is load-bearing, not cosmetic. Component defaults sit one layer
*below* layout, so a tier or container-query override in `layout.css` wins
without having to out-specify anything. Put a component's base rules in
`layout.css` and that stops being true.

### What Opens Over the Window Looks Like It

Whether a dialog is open is for its owner to say, `Escape` included: one that closed by itself
would be news to them, and what is asked for until they have heard of it lost.

A dialog is `Overlay` with a `title`, which gives it the window's own title bar; what is below
that is `.overlay-body`, and the only thing to scroll. Its background is the window's, with the
same ambient mesh painted into it (`layout.css`), for it is in the top layer and above the real
one. Labels are set like the sidebar's headings, one out of a few is a `SegmentedControl`, and
checkboxes, selects and what they drop down (`appearance: base-select`) are styled as elements:
there is no control here the platform draws.

### Conventions

Simple class names plus **native nesting**, never BEM: `.button { &.primary {} }`,
not `.button--primary`. Style state with attributes the component already sets
(`[data-open]`, `[aria-pressed]`, `[data-mode]`) rather than toggled classes.
Logical properties and units throughout (`inline-size`, `inset-block-start`, `vi`).
`@container` blocks stay at the top level: the linter's parser cannot read a rule
inside a nested one.

### Invariant: One Token Contract

All CSS custom properties and all theme-dependent selectors (`:root`,
`[data-theme=…]`, `[data-ui-density]`, `[data-corners]`) live in
`src/app/styles/tokens.css` and nowhere else. A test in `tests/` enforces
this, and that no `var()` names a property nothing defines. When adding a new token, add it to `tokens.css` — never to a component
or layout file.

### Invariant: What Is Blended Over the Whole Window Can Be Left Out

Without a graphics card, blending or blurring at the size of the window is most of what a frame
costs: nine tenths of it, on the audio page. `usePlainEffects` asks the main process, and
`[data-effects='plain']` in `tokens.css` turns it off. A new effect of that kind goes by one of
those tokens (`--ambient-display`, `--overlay-blur`). And big gradients are painted small, on a
layer of their own, and stretched, or the page waits for the painter: see `body::before`.

### Invariant: One Writer for `--accent`

`useAppearance` is the sole writer of `--accent` on `document.documentElement`.
`useAmbientPalette` *returns* a palette; it does not write the property. Two
hooks writing one custom property on one element is a race decided by effect
ordering.

### Invariant: A Cover Gives a Hue, Not a Colour

`utils/palette` reads off a cover which hue it is about and how colourful it is, and nothing
else. How light and how strong that hue is shown is decided there, by hand, in OKLCH: `LIGHTS`
for an accent on a dark page, `INKS` on a light one, `WASH` for the tint behind it all. A
cover without colour gives no accent, and the page keeps its own. The blurred cover behind it
all is the one thing that is a picture still, and `calm` takes the neon out of that. If a cover looks bad, it is
one of those tables that is to change; the tests hold them to it for every hue there is.

The `--art-*` palette goes on `body` and **does not inherit**. An inherited
property in transition restyles every element on the page, every frame; the two
pseudo-elements that read these ask for them with `inherit`. That goes for
`--art-image` too, which nothing animates: a property that is not registered inherits.

---

## Now Playing

`Player.tsx` is the whole thing, rendered twice from one component: the footer
bar's copy lives inside `.app-shell`, the overlay's is portaled to `body` by
`Overlay` and so escapes every descendant tier rule. There is no route state —
Now Playing is an overlay, like Settings and the Tag Editor.

### Invariant: One DOM

**`Player` renders exactly one markup, always.** Nothing in it is conditionally
rendered — not the mode panels, not the lyrics layer, not the bar's promote
button. Every state change is a `data-*` attribute that CSS animates.

Two reasons, both load-bearing:

1. An element that unmounts has nothing left to animate, so a `display`
   transition (`allow-discrete` + `@starting-style`) only works when the element
   is always there.
2. The player is rendered **twice** — once in the footer bar inside
   `.app-shell`, once portaled to `body` by the overlay. If either copy could
   branch, the two would drift into two components with one name. A test in
   `tests/components/composite/Player.test.tsx` compares their `innerHTML`
   byte-for-byte.

`expanded` is a prop, but it only ever selects **values** — which copy draws the
spectrum, and whether the lyrics layer may open. It must never gate an element.

Two copies also means two of every `id`. Use `useId`: an SVG `<use href='#mesh'>`
in the overlay once resolved to the footer bar's hidden, never-updated path, and
the mesh simply was not there.

Where the two copies look different, **the place is what selects it**: the
overlay's copy is outside `.app-shell`, so height-tier rules cannot reach it,
and the analysis layout is scoped `.player-overlay &[data-mode='analysis']`.

#### Small windows go by shape

What names the music gets one line each and an ellipsis: an artist can be thirty people, and
wrapped they push the transport out. The full player is not opened over a window that is but a
strip (`useFullPlayer`), and comes back with the room for it.

Below the `normal` tier the player is the window: one thing under the other where it is tall,
and with the cover to one side where it is wider than 3∶2 (`min-aspect-ratio`), as in
`assets/screenshots/mini-player-*.png`. Height alone cannot tell: 700×440 and 350×440 are the
same tier. Shuffle and repeat are for the big one, and the window-size button is in the corner.

#### Three traps this invariant sets

**Collapsed is not hidden.** `.player-content` is a `display: grid` with named
areas in every height tier. Anything always-mounted that has *no* grid area
there must be `display: none` — a merely collapsed element (`height: 0`) is
still a grid item, auto-places into an implicit row and adds the grid's `gap`,
which is what once pushed the transport out of a 72px bar. See
`.app-shell :is(.frequency-matrix, .analysis-readout, .player-lyrics)` in
`layout.css`.

**A container never matches a query about itself.** `.player-view` *is* the `player`
container, so inside `@container player` it can only be named as an ancestor of what is
being styled. A custom property set on it there silently does nothing — which once left
the analysis view reserving half the window for a cover that was not showing.

**Hiding a control can strand a whole layout.** `useWindowScale` is the only
thing that resizes the window, and `.player-promote` exists only at the `normal`
tier — so the window-size button in `.player-actions` is the sole way in and out
of the compact and mini players. `.player-actions` is hidden outside the
overlay, so the shell shows exactly that one item (`> li:not(.size)`). jsdom
does not load the cascade, so **no component test can catch this class of bug**;
`tests/e2e` shrinks the window through every tier and looks for the button.

### Invariant: Two Views, One Layer

**Two views**, mutually exclusive, `PlayerMode` in `UIContext`:

| | |
|---|---|
| `default` | the album art |
| `analysis` | chords, key, tempo and the spectrum; the cover fades upward out of frame |

**One layer**, composable with either view:

| | |
|---|---|
| `lyricsOpen` | hangs off the trailing edge; `.player-content` translates to meet it, as far as there is air beside it. It ends where the seek bar or the transport begins (`anchor()`), for its lines are clicked |

Audio processing is **not** here. It is its own overlay (`openOverlay('dsp')` →
`DspView`), because sixteen faders, six knobs and a transport that has to stay
on screen never fitted one window: the panel either clipped its own low bands or
shrank until they were unusable.

**The title, the seek bar and the transport are always mounted and always
visible**, in every view, under the layer, at every tier. A change that hides
any of them behind a mode is the thing this section exists to stop.

The album art is a `<figure>`, not a control. It used to be a button that
resized the window, which made the now-playing view rearrange itself when you
clicked the cover. The window-size toggle is its own labelled button in
`.player-actions`.

### Invariant: The Class Hooks Are a Contract

`.player-view`, `.player-content`, `.player-art`, `.player-info`,
`.progress-section`, `.playback-controls` are addressed by the height-tier
system (`data-height-tier` on `.app-shell`, written from JS) and by the
`@container player` blocks in `layout.css`. Renaming one means rewriting that
system.

#### Whatever shows can be clicked

`tests/e2e/shapes` asks every control of every view, in several sizes of window, whether a
click on it would arrive (`outOfReach`). A new view goes into its list. Where there is no room
for the sidebar beside the library it is a drawer (`useDrawer`): over it, and gone again with
the first choice made in it or the first click beside it. `data-sidebar-drawer` says so to CSS.

### The analysis view looks like its picture

`assets/screenshots/now-playing-harmony.png` is what it is meant to be: the title, the
sounding chord with the ghosts of the next two, key and tempo down the start; the mesh
standing free on the other side, its newest line at the back and at full strength, older
ones coming forward, wider and fainter; names over the ridges (`showNoteNames`); the
transport centred under both. The seek bar is at the foot of the page. As the window gets
smaller it gives things up in turn, by thresholds in `rem`: it is type that has to fit, and
that comes in sizes.

The mesh is a canvas painted by `useFrameLoop`; its maths is `services/waterfall`,
its labels `services/peakLabels`.

---

## Playback

`services/playback/engine.ts` owns two `Deck`s — a media element and a fader each —
and alternates between them, so the next track is open and buffered before the
current one ends. That is what makes playback gapless, and crossfading is the same
handover with an overlap. The queue is a value (`queue.ts`): every operation
returns a new one, and shuffle is a permutation drawn once and walked, so nothing
repeats and "previous" goes back to what was heard.

What the media elements report is the truth. `isPlaying` flips optimistically and
their own events correct it; a load that resolves after a newer one was asked for
discards itself. A track that will not play is reported and skipped; after five in a row
the engine stops, because by then it is the drive that is gone and not the tracks. One that
was only restored from the last session fails without a word: nobody has asked for it yet.

The first `AudioContext` blocks the page while the system opens its sound device, so
`prepare` has an `<audio>` element wake that up first, once the app is idle.

Speed and the A–B loop (`setRate`, `markLoop`) are the engine's too, because both change
when a track ends. Everything it times is in seconds of clock: divide by `rate`.

Each deck has a **trim** ahead of its fader, for `evenVolume`. The gain comes from
`services/loudness` by way of the waveform worker, which decodes every file anyway, and is
stored beside the bars. `useWaveform` looks at the next track too, so that it starts at the
right level instead of finding it.

Whatever happens in the middle of a wave — a pause, a jump, a track that is left — goes through
the deck's `Gate`, which is shut for as long as it takes, or it is heard as a click. So the
element does what it was told some 30 ms later: `Deck.position` and the state say where things
are *going*, and an A–B loop asks that much ahead (`lead`). Never call `audio.pause()` or set
`currentTime` from outside `Deck`. A track is left on one deck while the next opens on the other.

The device to play through is a setting, and `useOutput` only hands it to the engine while
it is there. When it goes, playback pauses rather than carrying on through the speakers.

Chromium says nothing on Linux when a Bluetooth headset or a sound server's device goes, so
there `useOutputDevices` looks every two seconds, but only while something is playing.

What is twenty minutes or longer goes on where it was left (`playback/bookmarks`), whatever
was played in between. The engine asks for the place as it enters a track and notes it as it
leaves one: `underway` is what the time is of, which for a moment is not the current track.

The sleep timer (`playback/sleep`) belongs to the engine as well: it is the one that knows
when a track ends. It fades with a gain of its own (`Dimmer`), after the volume's. Taking a
ramp away with `cancelScheduledValues` puts a gain back to where the ramp began, at once:
always say with `setValueAtTime` where it is to be instead, or silence ends with a bang.

### The Equaliser

Filters in series add up: sixteen overlapping bands that were all set to +12 dB played +26. So
`filterGainsFor` (`services/eqResponse`) solves for the gains that make their *sum* go where it
was drawn, `dspChain` gives the filters those, and `EqCurve` draws what comes of them. Nothing
may show or set a filter's gain as if it were the fader's. The bands are `services/eqBands`, the
sheet they are drawn on `services/eqGraph` and `EqGrid`.

### Formats

`shared/audio-files` says what is listed, and `tests/e2e` plays one of each: adding an
extension means adding a file to `tests/fixtures/audio`. Chromium plays most of them.
AIFF and Apple Lossless it does not, and `shared/as-wav` presents those as the WAV they
would be — a `RandomAccess` over another one, decoded where it is read, so that starting
and seeking cost nothing. Which `.m4a` is Apple Lossless only its contents say. WMA nothing
here can decode: `workers/external-decoder` has ffmpeg do it where that is installed.

Never go by an extension when *writing*. A file merely called `.aiff` once had everything
in it but its tags thrown away. `music-metadata` writes most of them; AIFF (`aiff-tags`) and
WebM (`ebml`, `matroska-file`, `matroska-tags`) are ours, both by way of `rewrite`, which only
puts what is complete in the place of a file. What WebM calls things is `shared/matroska-names`.

The workers that listen to a whole file (`createAudioTask`) decode with WebCodecs, which
knows less than `<audio>` does; what it refuses is decoded by `decodeAudioData` on the
page and handed over.

### Files From Outside

A file opened with the app (`main/opened-files`: file manager, dock, command line) or
dropped on the window plays without joining the library. `openPaths` describes it and
stores nothing: its id is its path like any other's, its `artId` starts with `LOOSE_ART`,
and the track menu offers only what does not need a row. A dropped *folder* does join.

Which files the app is offered for is declared to Linux and macOS in `forge.config.ts`.
Squirrel has no place for that, but starts the app once when it is installed:
`main/windows-install` writes it to the registry then.

### Media Keys

There is **no media-key or MPRIS code**. `useMediaSession` drives
`navigator.mediaSession`, and Chromium publishes that to Now Playing, SMTC and
MPRIS and routes the keys back — only while this app holds the audio.

---

## Context Menus

Every menu is drawn in the page: `ContextMenu` (a `MenuList` inside `Popover`) for
tracks, cards and playlists (`useTrackMenuHost` has the one for tracks, with the prompt it can
end in), a `<fieldset>` inside `Popover` for columns. A nested
`items` list replaces its parent rather than flying out beside it. A `Popover` goes into the
dialog it is opened from (`SurfaceContext`), for everything outside of a modal one is inert. `useTrackMenu`
is the one place that says what can be done with a set of tracks.

### Invariant: A Pointer-Opened Popover Waits for `pointerup`

**Never call `showPopover()` straight out of a `contextmenu` handler.** Route it
through `afterPointerRelease` (`src/app/utils/events.ts`).

Light dismiss records the clicked-popover target at `pointerdown` — when
nothing is open yet, so it records `null` — and at the `pointerup` ending the
same right-click the target outside the popover resolves to `null` too. The two
match, and everything open is hidden. The menu opens and closes before it ever
paints.

**jsdom implements no light dismiss**, so a component test passes against a
menu that is dead in the app — which is how two of them once shipped that way.
`tests/e2e` is what covers this.

The keyboard path (Shift+F10, the Menu key) reports `buttons === 0` and has no
gesture to wait for; `afterPointerRelease` shows it immediately.

---

## Where One Is

Which part of the library is showing — a folder, a playlist, an own list, a group within
one — is the end of a `Trail` (`services/trail`) that `UIProvider` keeps. `selectFolder` and
its like go somewhere new, and each is one step: what changes two things at once has an action
of its own (`goToGroup`). The carets in the title bar, `Alt` with the arrow keys and the side
buttons of a mouse go back and forward by way of `useHistory`, which passes by what has been
deleted since. An overlay is not a place on it: going back closes it, and
so does going anywhere. A widget that has a use
for the arrow keys leaves them alone when `Alt` is held.

Every stay has a number, `visitId`, and the list on screen is keyed by it: a new stay is a new
list, from the top, or from what is playing where that is in it. Whatever should still be so when one comes back is remembered under that
number — `useScrollAnchor` does it for the scroll position, by what was there and not by
pixels, and `useTableLayout` for the groups that were closed. Both keep it in a `byVisit`.

---

## Track Table Columns

`useColumnConfig` owns order, width and visibility, persisted to
`desktop-audio-column-config` and reconciled against `DEFAULT_COLUMNS` on load
so a newly added column still appears for anyone who ever touched their layout.

**`UIProvider` is the only caller of the hook.** The API reaches the table and
Settings → Library through `useUI()`, because both offer the same toggles and
two owners of one persisted list is two lists. `UIProvider`'s `value` prop is a
`Partial`, spread last, so a test can override one slice without building all
of it.

---

## Drag and Drop

### Invariant: One Drag Vocabulary

Everything draggable (but the sidebar's sections and the column headers, which only ever
change places among themselves) — track rows, folder rows, sidebar folders, album/artist
group headings, grid cards, playlists — describes itself as a `DragPayload` on
the `application/x-desktop-audio` MIME type (`src/app/utils/dnd.ts`), and every
drop target resolves it with `tracksForPayload`. Add a drag source by adding a
payload kind there, never by inventing a second MIME type. Payloads carry ids
and paths only, so a drop resolves against the library as it stands at drop
time rather than against a snapshot taken when the drag started.

---

## Playlists

Persisted to `localStorage` under `desktop-audio-playlists` as
`{ playlists: StoredPlaylist[], folders: PlaylistFolder[] }` — **ids only**. A
track's id is its path, so membership survives a rescan and can never hold a
stale copy of an edited tag; `LibraryContext` resolves the ids against the
in-memory library on read. Playlists carry an icon from `PLAYLIST_ICONS` and
may be filed into arbitrarily nested `PlaylistFolder`s.

Every change is a function from one store to the next (`services/playlists.ts`).
Deleting offers an undo, which puts back only what was deleted.

They leave and arrive as `.m3u8` (`services/m3u.ts`). An imported entry is matched by
how much of the end of its path agrees with a track's, so a list survives the music
having moved, or having come from another machine.

---

## Lists of Their Own

`services/ownLists` has what is neither a folder nor a playlist: the queue and the
history, which playback makes, and the *collections* (recently added, most played, top
rated), which are worked out from the library while one is showing (`useSmartList`).
Adding a collection is a label in `SMART_LISTS` and a rule in `RULES`.

A saved search (`services/savedSearches`) is one of them too. What is stored is what was typed;
its id is a list's name as it is (`search:…`), and `listLabel` knows what any list is called.

A play counts once half of a track, or four minutes of it, was actually heard
(`playback/listening`): seeking to the end of one is not listening to it.

---

## The Library Database

`library.db` in the app's own data folder, `node:sqlite` in WAL mode, opened by
each worker for itself. `src/workers/track-schema.ts` is the one description of it:
adding a tag field is one line in `TRACK_COLUMNS` and one in `TrackFields`. Bump
`SCHEMA_VERSION` whenever `migrate` has something new to do.

- **Covers are stored once**, keyed by a hash of the image; a track holds an
  `artId`, and `art_from` says whose it is: its file's, its folder's (`cover.jpg` and the like,
  see `folder-art.ts`), or somebody's choice, which nothing replaces. Lyrics are left out of list rows (`LAZY_COLUMNS`) and read per track.
- **What no file knows survives a rescan.** When a track was added, how often it was
  played and when are `LIBRARY_FIELDS` (`shared/library-fields`): reading its file again
  leaves them alone, and tag writing never sees them.
- **A scan reports differences.** The page has the library from the hydrate, so an
  unchanged folder says nothing at all.
- **Missing is not the same as unreadable.** A file is only forgotten when the folder
  it was in was actually read. An unplugged drive looks just like an empty folder, so `mounts`
  remembers where drives begin, those included that took the folder they were at along, and a
  link that leads nowhere counts as unreadable. A file the system would not open keeps the
  tags it had. Whatever lies in the folder of a drive that is `away` says nothing about what is on
  it. They are remembered before the first track that is on one, for a scan may be cut short. Any
  may go and come back at any moment, and most have several names (`presence`): so each is looked
  for before anything is read, right after a folder on it was, and at the end, by all of them. Only
  what was gone every time is taken to be. Otherwise all of it is kept, and nothing is concluded:
  **what one look says is never enough to forget anything.** What had been on a drive is what came
  into the library while it was there (`missing-drives`, `seen_at`, which never goes back, whatever
  the clock does); what lies in its folder and came
  later is like any other. Only a look at the whole library can tell that a drive has been replaced:
  if all of that is where it had been, that is where it is from now on, and if only some of it is
  somebody is asked (`drive-replaced`). Nothing is forgotten without one or the other.
- **An edit is never taken for somebody else's.** The writer marks all rows of a request before it
  writes the first file (`beingWritten`), and a scan leaves alone what is marked, and what has been
  touched since it began. The mark of an earlier session is an edit that was cut short: the library
  has it, the scan says so, and clears away what was left half written (`unfinished`).
- **No file of somebody's is ever incomplete, and nothing is deleted that may be the only copy.**
  What is written takes the place of a file by being renamed. `music-metadata` does not do that to
  a file with several names (hard links) but writes into it, so `separate` makes it one of its own
  before: backups and downloads that share it keep what they had. A file stays the same people's, or
  it is not written (`keepAccess`). Of what is left lying around only that is removed which this app
  has left, and only if it can be shown that the file itself is whole (`tidyUp`).
- **A database that cannot be read is set aside** and made anew, and it says where the old one
  is. Threads open it one at a time (`lock.ts`) for that. Damage that only shows once it is in
  use leaves a note for the next start (`noticeDamage`): every worker that uses it passes that to `serve`.
- **What a folder's cover is, only the scanner forgets** (`pruneFolders`), at the end of a scan:
  while one is under way there are covers that no track has yet.
- **An absent key in a patch means "leave alone"; `undefined` means "clear".**
- **Files are written one request after another** (`inLine`), on each drive. An edit reads the
  file's tags and writes them back, so of two at once the first would undo the second. Nothing may
  be waited for between a request and its place in line.
- **Removing a folder is undoable** for a few seconds, and only then forgotten —
  edits that live nowhere else go with it.

---

## Fonts

Bundled families: Montserrat (OFL), Space Grotesk (OFL), Geist (OFL),
Geist Mono (OFL), Departure Mono (OFL). Files live in `src/app/styles/fonts/`.

Adding a font: drop the file in `fonts/`, add an `@font-face` in `fonts.css`,
add the family to the stack record in `SettingsContext.tsx`. **No build config
change required** — Vite's CSS asset pipeline handles it.

---

## Linting

The project uses a custom `react-strict/prefer-no-use-effect` ESLint rule.
`useEffect` is disallowed by default. Existing hooks carry a justification
comment where an effect is unavoidable — follow the same pattern:

```ts
// eslint-disable-next-line react-strict/prefer-no-use-effect -- <why this effect is necessary>
```

Common valid justifications: DOM writes outside React's render, event listener
subscriptions, async operations, media query listeners, canvas sampling.

---

## Tag Editor

Saving writes to the app's own database, and — when **Write tag edits into the
audio files** is on — into the file as well (`src/workers/tag-writer.ts`). It is
off by default: a player that rewrites your files unasked is not one you trust with
them. An edit leaves `mtime_ms` alone, or records the one its own write produced,
so the next scan sees an unchanged file and the edit survives.

Several tracks can be edited as one: a field they disagree on shows as *mixed* and
is only written if it is typed in.

`editTracks(ids)` is the only way to open it. It has **three** doors:

| Door | Reaches it via |
|---|---|
| Track rows → *Edit tags* | the context menu, for the whole selection |
| Grid card → *Edit tags* | the context menu, for the track or the whole bucket |
| `mod+i` | `useKeyboardShortcuts`, resolved from `[data-track-id]` under focus, falling back to the playing track |

---

## Settings

What the settings *are* — types, defaults, bounds, labels, and how a stored value
is made safe — is `services/settings.ts`; `SettingsContext` holds the current ones.
Adding one means a field, a default, and a setter. Appearance settings are applied as
custom properties or `data-*` attributes on `document.documentElement`:

| Key | Type | Values | Applied as |
|-----|------|--------|-----------|
| `theme` | `Theme` | `'dark'` `'light'` `'auto'` `'custom'` | `data-theme` (`auto` resolved to `dark`/`light` in JS) |
| `uiFont` | `UiFont` | `'montserrat'` `'space-grotesk'` `'geist'` `'departure'` `'poppins'` `'helvetica'` `'system'` | `--font`, `--font-display` |
| `monoFont` | `MonoFont` | `'geist-mono'` `'departure'` `'system'` | `--font-mono` |
| `accentSource` | `AccentSource` | `'artwork'` `'custom'` | branch in `useAppearance` |
| `ambientStrength` | `number` | `0`–`1` | `--ambient-strength` |
| `uiDensity` | `UiDensity` | `'compact'` `'comfortable'` | `[data-ui-density]` → remaps `--sp-unit` |
| `cornerStyle` | `CornerStyle` | `'sharp'` `'soft'` | `[data-corners]` → remaps radius trio |
| `fontScale` | `number` | `0.8`–`1.4` | root `font-size` (rem-based type scale follows) |
| `showNoteNames` | `boolean` | default `true` | `showNotes` on `FrequencyMatrix`; off skips the `findPeaks` pass entirely |
| `crossfade` | `number` | `0`–`12` seconds | `PlaybackEngine.setCrossfade` |
| `evenVolume` | `boolean` | default `false` | `PlaybackEngine.setEvenVolume` |
| `carryOn` | `boolean` | default `true` | `Bookmarks.isOn` |
| `miniOnTop` | `boolean` | default `false` | `HostBridge.setOnTop`, while the window is small |
| `eqPresets` | `EqPreset[]` | curves saved on the audio page | — |
| `output` | `OutputDevice \| null` | default `null`, the system's own | `PlaybackEngine.setOutput`, while it is connected |
| `writeTagsToFiles` | `boolean` | default `false` | `toFile` on `updateTracks` / `setArtwork` |

---

## Releases

A push to `main` runs `.github/workflows/release.yml`: the reusable `checks.yml`
(lint, types, unit, and end to end on Linux, macOS and Windows, each with the tests of the
workers and the main process), then all four platforms, each of which **starts its
own packaged app, scans a folder and plays from it** before anything is published to
the rolling `latest` release. A `v*` tag does the same and publishes a version. The tag
*is* the version: it is written into `package.json` before anything is built. On `main`
that file names the version being worked towards.
Pull requests get `ci.yml`, which is the same checks and the Linux installers.

Nothing in the dependency tree is native, on purpose. Keep it that way: SQLite is
Node's own, and a package that needs compiling brings back a toolchain per platform
and a rebuild per Electron version.
