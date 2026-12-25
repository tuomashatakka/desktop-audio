# desktop-audio

Music player for Linux, macOS and Windows. Built with Electron, React and TypeScript.

![Now playing in the analysis view, with the live spectrum, the current chord, key and tempo](assets/screenshots/now-playing-harmony.png)

## Now playing: two views and a layer

The now-playing screen has **two views** and **one layer**, and the difference
is the whole design.

A **view** replaces what you were looking at, so there is only ever one: the
**album art**, or the **audio analysis**. Switching to the analysis fades the
cover upward and the key, tempo and chords rise into the space it leaves, over a
live spectrum mesh.

A **layer** arrives *beside* what is showing and costs you nothing. **Lyrics**
step the column aside to make room, over either view.

Through all of it the **title, artist, album, seek bar and transport stay on
screen**. They used to be furniture that a mode could take away; four things you
could only have one of meant every button press changed which screen you were
on.

## Playback

Tracks run into each other **without a gap**, the way a live album was cut, or
overlap by up to twelve seconds if you would rather they did. The next track is
opened and buffered on a second deck before the current one ends.

*Play next* and *Add to queue* are on every track, album and playlist. The queue is
a list like any other: drag to reorder it, delete from it, clear it. Shuffle plays
everything once before it plays anything twice, and *previous* goes back to what you
actually heard. Quit in the middle of a song and it is waiting there, paused, when
you come back.

**Even volume**, under *Settings → Playback*, plays a sixties folk record and a modern
master about equally loud. Tracks are judged by how loud they sound (ITU-R BS.1770, as
streaming services do), not by their peaks, and a quiet one is only raised as far as it
goes without distorting. It is measured from the audio, so no tags are needed.

**Audiobooks, mixes and concerts** — anything of twenty minutes or more — go on where you
left them, however much else you played in between.

**Play through** any device from the same page: speakers for everything else, the good
headphones for this. Unplug them and it pauses, instead of telling the whole room.

The **moon** in the full player is a sleep timer: a quarter of an hour, half, a whole one,
or just this track. It fades out over the last twenty seconds.

It plays MP3, AAC, FLAC, Apple Lossless, WAV, AIFF, Ogg Vorbis, Opus and WebM, `.m4b`
audiobooks included — and WMA, if you have [ffmpeg](https://ffmpeg.org) installed. Open a file with it — from the file manager, the dock, the command
line, or by dropping it on the window — and it plays, without having to be in the library.

Media keys and your desktop's own playback controls work on all three platforms.

## Audio processing

A full DSP chain sits between the file and your speakers: a **sixteen-band
equaliser**, a **compressor** and a **limiter**, each switchable on its own.

![The audio processing page with sixteen EQ faders, compressor knobs and a limiter](assets/screenshots/dsp-chain.png)

**The equaliser is one line you draw on, over the sound it is shaping.** The
curve is the filter cascade's real magnitude response, and it goes where you drew
it: the bands overlap on purpose, so what neighbours add to each other is worked
out and taken off again before the filters get it — and the filled shape beneath it is the analyser,
wired **downstream of the chain**. So the spectrum shows what is coming out
rather than what went in, and a band you lift lifts the ground under the bump
you just drew. Both share a logarithmic frequency axis, because on a linear one
thirteen of the sixteen bands would land in the leftmost tenth.

Start from a preset — more bass, less bass, voices, small speakers, listening quietly at
night — or draw a curve and keep it under a name of its own.

Bypassing a module sets neutral parameters instead of unplugging it: splicing a
node in or out of a running graph shifts the sample stream in time and clicks,
while a flat EQ band and a `1:1` compressor are already transparent.

Everything stays a native control underneath. The curve keeps sixteen real range
inputs behind it for keyboard and screen-reader use, and each knob is a range
input under a drawn face — pointer, wheel and keyboard all work, dragging is
vertical and relative so a full sweep takes real travel rather than 52 pixels,
and holding <kbd>Shift</kbd>, <kbd>⌘</kbd> or <kbd>Ctrl</kbd> drops it to fine
mode. The curve is drawn on logarithmic graph paper, ruled in hertz and decibels;
hovering it shows a handle for each of the sixteen bands, and names the one under
your pointer with its current gain.

The page has the window to itself, reached from the sidebar. It used to be a
layer inside Now Playing, where sixteen faders and six knobs had to share the
screen with a transport that could not move — so it clipped its own low bands
behind a scrollbar that was not drawn. Playback carries on behind it either way;
the chain is live.

Pressing on the curve *picks* a band, and the drag then belongs to that band
however far sideways it wanders — pulling one to +12 dB used to smear the gain
across every band the pointer crossed on the way up. A right-click steps the
pick to the next band without touching a gain (<kbd>Shift</kbd> for the
previous one), which is the only reliable way onto the low bands, where four of
them share two per cent of a logarithmic axis. The picked band stays named and
called out with the pointer away.

## Chords, key and tempo

Tracks are analysed **in the background, once**, on a worker thread — chord
regions, main key, tempo and a steady beat grid. The analyzer ships with the app
and needs nothing installed; if the more thorough
[external one](docs/music-analysis.md) is on your machine, that is used instead.
Results are cached in SQLite
against the track id, the source file's mtime and the analyser version, so the
work happens once per file and a re-scan never repeats it. The cache is its own
table, not a column on `tracks`, so hydrating the library never drags every beat
of every song through the renderer.

![Lyrics laid over the spectrum, with the chords, key and tempo](assets/screenshots/now-playing-lyrics.png)

Beside the title are the **chord** that is sounding with the next two behind it, the **key**,
the **tempo** and the **meter**, all of it in time with what you hear. The rest of the page
is a **live FFT wireframe**: the newest line stands at the back, and what was heard before
comes forward, wider and fainter. Its axis is logarithmic, because pitch is, and the
loudest partials are named over the ridges they are — a switch in preferences, on to begin
with. **Beat and downbeat markers** can be drawn into the waveform.

![A custom theme derived from the album artwork, over the analysis view](assets/screenshots/now-playing-harmony-derived.png)

While a track is being analysed you get a progress bar. **If a file cannot be
analysed, it says so** rather than spinning — some formats simply cannot be decoded
(Ableton's `.aif` samples wrap a proprietary codec that nothing else can open).

Beat markers are **off by default** and switch on under **Settings →
Preferences**, alongside the chord and key readouts.

### Playing along

In the corner of the analysis view are the two things practising takes. **Speed**
goes from half to one and a half times, at the same pitch, and the tempo shown
follows it. **A–B** repeats a part: press where it starts, press where it ends, press
again when you have it. <kbd>,</kbd> <kbd>.</kbd> and <kbd>B</kbd> do the same, from
anywhere, with one hand.

## Lyrics

Lyrics come from the file's own tags, or from an `.lrc` file beside it, and lay over
the now-playing view rather than replacing it — the rest of the screen steps aside to
make room. **Timed lyrics follow the song line by line**, and clicking a line jumps to
it. They scroll along with the track until you scroll them yourself, at which point
they are yours.

| | |
|:--:|:--:|
| ![Now playing with album art, waveform and the lyrics layer](assets/screenshots/now-playing-artwork-lyrics.png) | ![The same view under a light theme derived from the album artwork](assets/screenshots/now-playing-lyrics-light.png) |
| **Over the artwork** | **Under a theme derived from the cover** |

![Lyrics in a narrow window, where the cover becomes a full-width banner behind the title](assets/screenshots/now-playing-lyrics-compact.png)

*Narrow the window and the cover stops being a card beside the type — it becomes
the top of the page, dissolving into a gradient that the title sits inside.*

## The mini player

Drag the window smaller and the player rebuilds itself around whatever room is
left. The buttons go before the artwork does — a cover is the fastest way to
tell what is playing, so it shrinks and stays pinned to the left rather than
being dropped. The title and the progress line are the last things standing. At
its smallest it's a strip of chrome that still plays your music. *Settings → Appearance*
has a switch to keep it above your other windows.

| | | |
|:--:|:--:|:--:|
| ![Mini player in a short wide window with art, controls and waveform side by side](assets/screenshots/mini-player-landscape.png) | ![Mini player in a tall narrow window with the full stacked layout](assets/screenshots/mini-player-portrait.png) | ![Mini player with the controls stacked under the title and waveform](assets/screenshots/mini-player-compact.png) |
| **Landscape** — art, controls & waveform | **Portrait** — the full stack, narrowed | **Compact** — controls stack under the title |

| | |
|:--:|:--:|
| ![Mini player as a slim bar with title, next button and a hairline progress line](assets/screenshots/mini-player-wide.png) | ![The mini player under a custom theme](assets/screenshots/mini-player-themed.png) |
| **Slim bar** — progress flattens to a hairline | **Themed** — the same bar under a custom palette |

## Library

Breadcrumbs across the top navigate the folder tree, and every nested folder is
a native disclosure that can be toggled at any depth. The header collapses as
you scroll so the column header can pin to the top of the view.

![Library view with breadcrumb navigation](assets/screenshots/library-breadcrumbs.png)

![Library scrolled down with the column header pinned to the top](assets/screenshots/library-sticky-header.png)

Tracks group by album, artist, genre or folder, in three row densities or as a grid of
covers; press the one that is on to switch it off again, and the caret beside them to put
the lot away. The carets in the title bar — <kbd>Alt</kbd> with the arrow keys, or the side
buttons of a mouse — go **back and forward** between the folders, albums and playlists you
have been to, each scrolled as you left it, and the sections of the sidebar go where you
drag them. The whole library is there the moment the window is, however many thousand
tracks it holds, and folders are watched, so new music simply appears. Drop a folder
on the window to add it. A `cover.jpg`, `folder.jpg` or the like beside the music is its cover
where the files have none in them.

Select as you would in a file manager — <kbd>Shift</kbd>, <kbd>Ctrl</kbd> or
<kbd>⌘</kbd>, <kbd>Ctrl</kbd>+<kbd>A</kbd> — and act on all of it at once: queue it,
file it in a playlist, drag it to the sidebar, or edit the tags of a whole album
together. Edits are kept in the library, and written into the files too if you switch
that on. Deleting a playlist or removing a folder can be undone.

**Collections** put themselves together: what was *added recently*, what is *played most*
and what is *rated* best (right-click to give stars). A song counts as played once you have heard half of it, so
skipping through an album does not. It is counted on your computer and stays there.

**Search** takes words in any order, and more if you want it to: `"an exact phrase"`,
`-without`, `artist:björk`, `genre:jazz`, `format:flac`, `year:1990-1999`, `rating:4+`,
`bpm:<120`. *Save search* keeps one among the collections, as a list of whatever it is
about by then.

<kbd>⌘</kbd>/<kbd>Ctrl</kbd>+<kbd>J</kbd> goes to the song that is playing, wherever you
have got to since, and right-clicking the player has everything that can be done with it.

Playlists come and go as `.m3u8` files: export one from its menu, import one from the
sidebar or by dropping it on the window. Tracks are recognised by the end of their
path, so a list still works when the music is kept somewhere else.

Alt-clicking one group applies its next state to every group. Right-clicking the table header
opens the column picker exactly at the pointer; every field, including year and
rating, can be shown or hidden.

![Library grouped by album with cover art beside each group](assets/screenshots/library-album-groups.png)

## Keyboard control

Playback, views, settings, and the side menu have global shortcuts. Bindings can
be reassigned instantly under **Settings → Hotkeys**. See
[key bindings](docs/keybindings.md) for the defaults and package API.

## Nothing waits

Scanning, tags, the database, decoding, waveforms and analysis each run on a thread
of their own, and audio is streamed rather than loaded, so a two-hour mix starts as
fast as a jingle. Lists of any length only draw the rows you can see. On a library of
six thousand tracks, measured in the app itself:

| | |
|---|---|
| First scan | 3.5 s |
| Launch to a full list | 0.5 s |
| Grouping by album | 60 ms |
| Longest the interface goes without answering while scanning | under 50 ms |

A test in the end-to-end suite holds it to that kind of number on every push.

Dialogs, popovers, disclosures, forms and menus are native HTML throughout, and the
waveform is an SVG backed by a native range input, so pointer, touch, and keyboard
seeking all work.

## Appearance and theming

The ambient backdrop is three decorative pseudo-elements — a blurred cover image,
a drifting colour mesh extracted from the album art, and a grain + vignette
layer — with no extra DOM. The mesh cross-fades between tracks for free because
the colour tokens are `@property`-registered and the browser interpolates them
like any animatable value.

When **accent source** is set to *artwork*, the dominant colour of the playing
track's cover becomes the app accent — the play button, chord ribbon, EQ curve,
and mesh stroke all shift to match. Near-black sleeves are automatically lifted
to maintain contrast. The source can also be set to *custom* (user-picked per
dark/light theme), or the theme itself can be *custom* with full colour control.

Settings include: dark / light / auto / custom theme, UI font, mono font,
accent source and colour, ambient wash strength, spacing density, and corner
radius.

Bundled typefaces: **Montserrat** (body), **Space Grotesk** and **Geist**
(UI/display), **Geist Mono** and **Departure Mono** (monospace). All OFL.
Poppins and Helvetica are resolved from the user's installed fonts.

## Development

```bash
bun install
bun run start        # dev (electron-forge start)
bun run dev:web      # the browser build
bun run typecheck    # tsc, for the app and its tests
bun run lint         # eslint, at zero warnings
bun run test         # vitest
bun run package      # the app, unpacked, in out/
bun run test:e2e     # playwright, driving what `package` made
bun run make         # installers
```

There is nothing native to compile: SQLite is the one built into Node.

Screenshots live in [`assets/screenshots/`](assets/screenshots). The landing page
copies them into its own artifact at build time —
`node scripts/build-screenshots-manifest.mjs` refreshes both the copies and the
gallery manifest, and a new capture dropped into that folder is published by the
next deploy.

See [CLAUDE.md](CLAUDE.md) for architecture notes and
[docs/music-analysis.md](docs/music-analysis.md) for the analysis pipeline.

## macOS release signing

Local macOS packages and CI builds without Apple credentials receive a valid
ad-hoc signature. That is useful for development, but downloaded artifacts will
not pass Gatekeeper automatically.

For trusted public artifacts, configure these GitHub Actions repository secrets:

- `MACOS_CERTIFICATE`: a base64-encoded Developer ID Application `.p12`
- `MACOS_CERTIFICATE_PASSWORD`: the `.p12` export password
- `APPLE_ID`: the Apple developer account email
- `APPLE_APP_SPECIFIC_PASSWORD`: an app-specific password for notarization
- `APPLE_TEAM_ID`: the ten-character Apple developer team ID

The release workflow imports the certificate into a temporary keychain, signs
the app, submits it to Apple for notarization, staples the ticket, and verifies
both the signature and Gatekeeper assessment before uploading the artifact.
