# background chord and beat analysis

## two analyzers

the app ships with one and can borrow a better one:

- **built in** — `src/app/services/harmony/`, plain typescript, run by
  `src/app/workers/analysis.worker.ts` over audio decoded packet by packet. a
  chroma per frame, tuned to the recording, folded onto a tracked beat grid and
  decoded into chords by viterbi. it needs nothing installed and works in the
  browser build too.
- **external** — the resolver from `../audio-processing-tools/analyzer`, through
  `resources/resolve-harmony.py`. used instead whenever that checkout and its
  essentia/musicpy virtual environment exist on the machine (falling back to
  `~/Documents/Projects/audio-processing-tools`).

## runtime flow

1. `NowPlayingProvider` calls `useTrackAnalysis(currentTrack, urgent)`, once for
   both player mounts. a track has to stay current for three seconds before it is
   analysed unasked; the analysis view or the beat markers being open skips the wait.
2. `data.analyzeTrack` asks the `analysis-worker`, which compares the file's current
   `mtime` with `track_analysis.source_mtime_ms` and returns a matching result from
   sqlite.
3. on a miss, and with the external analyzer installed, the worker runs it and
   commits the compact result before replying.
4. otherwise it answers `null`, the page runs the built-in one in a web worker, and
   the result is stored through `data.saveAnalysis` the same way.

## priority and preemption (external)

the renderer only ever asks about the track it is showing, so the newest request
*is* the current track. `drain()` therefore takes from the **end** of the
backlog, and a newly arrived request `kill()`s the resolver still running for a
track the listener has already left — one file can hold the single-threaded
resolver for minutes, so priority has to mean preemption. preempted requests are
not requeued; the renderer asks again if it still needs one. the backlog is
trimmed to `QUEUE_LIMIT` (8), and anything past that is answered with
`superseded by newer tracks`.

## failures (external)

the resolver prints its refusal as `{"error": …}` on **stdout** and *still*
exits non-zero. a promisified `execFile` rejects on the exit code and discards
that output, which is why failures used to surface as `Command failed:` followed
by the whole command line. `spawnResolver` reads stdout on failure too and
prefers it whenever it is there; `humanize()` puts a readable sentence in front
of the decoder's own words.

the common refusal is a file whose audio no decoder here can open. ableton's
`.aif` samples are the usual source: an `able` codec inside an aiff-c wrapper
that neither ffmpeg (essentia's loader) nor macos coreaudio decodes — `afinfo`
fails on them too. nothing in this repo can make those analysable.

refusals are cached in `result_json` as `{"error": …}` and read back as a
discriminated `CachedOutcome`, because the same file will refuse identically
until it changes. transient failures — a missing interpreter, a timeout, a
preemption — are never written down.

## storage

`src/workers/analysis-schema.ts` owns the versioned `track_analysis` table. results are
separate from `tracks`, so library hydration never streams every beat and chord
for every song. the cache key is the track id plus source mtime and analyzer
version. a sqlite delete trigger removes analysis when its track is deleted. a
row holds either a result or the reason there will never be one.

## renderer behavior

- the **analysis view** — one of the two now-playing views — is laid out as a
  chord chart for someone playing along. the chord lane leads at the largest
  type in the app; `Key`, `Tempo`, `Meter` and `Chord` share one label gutter
  (`--readout-label-w`) so all four values start on one column, the meter read
  off the beat grid's own numbering by `meterOf`; the frequency mesh runs behind
  all of it as a waterfall wallpaper — newest slice at the bottom in front, older
  ones receding upward — at `--matrix-wallpaper`, with the newest deliberately left
  at full strength. naming the dominant partials over the mesh is `showSpectrumNotes`,
  **off by default** — with it off the `findPeaks` pass does not run at all. see
  `AnalysisReadout` and the Now Playing section of AGENTS.md.
- the full now-playing waveform gets ordinary beat and accented downbeat paths.
  the footer player receives no marker data or marker nodes.
- while an analysis runs, a native `<progress>` shows how far the built-in analyzer
  has got. the external one emits nothing until it is finished, so there the bar runs
  against an estimate learned from `engine.analysisSeconds / duration`, or the
  platform's indeterminate sweep when there is nothing to estimate from yet.
- failures are shown, never swallowed: the readout states the reason in place of
  the result. the worker client logs a refusal at `info` and everything else at `warn`,
  so a library full of undecodable samples does not fill the log with stack
  traces.
- artwork-backed player backgrounds fade in on each track-keyed mount; the
  page-wide ambient palette continues to interpolate registered color properties.
- reduced-motion preferences disable the background animation, and the chord lane
  steps instead of sliding.

## verification

`tests/services/harmony` analyses synthesised progressions with known answers.
`tests/e2e` plays a file, opens the analysis view and waits for a key. for the
external analyzer's failure path, play any `.aif` from an ableton factory pack and
confirm the readout names the reason instead of spinning.
