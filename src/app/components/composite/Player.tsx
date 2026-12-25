import { useCallback, useMemo } from 'react'
import type { MouseEvent } from 'react'
import { useAudio, useNowPlaying, usePlaybackTime, useSettings, useUI } from '../../contexts'
import type { PlayerMode, RepeatMode, Track } from '../../contexts'
import { useHeightTier, useLyricsScroll, useWindowScale } from '../../hooks'
import { useArtwork } from '../../hooks/useArtwork'
import { useFullPlayer } from '../../hooks/useFullPlayer'
import type { Loop } from '../../services/playback/state'
import { nextSleep } from '../../services/playback/sleep'
import type { Sleep } from '../../services/playback/sleep'
import { REPEAT_LABELS } from '../../services/settings'
import type { BeatMarker } from '../../services/types'
import { lineAt } from '../../utils/lyrics'
import type { Lyrics } from '../../utils/lyrics'
import { formatClock, formatTime, isoDuration } from '../../utils/time'
import { Button, Icon, IconButton } from '../atomic'
import { WaveformProgress } from '../atomic/WaveformProgress'
import { AnalysisReadout } from './AnalysisReadout'
import { FrequencyMatrix } from './FrequencyMatrix'
import { PlayerPractice } from './PlayerPractice'


/** Cycle order for the repeat button: off → whole queue → single track. */
/** How far a wheel has to turn for the whole of the volume: twenty notches. */
const WHEEL_PER_VOLUME = 2400

const REPEAT_CYCLE: Record<RepeatMode, RepeatMode> = {
  none: 'all',
  all:  'one',
  one:  'none',
}

type PlayerArtworkProps = { readonly art: string | undefined }

type PlayerTransportProps = {
  readonly hasTrack:   boolean
  readonly isPlaying:  boolean
  readonly onPrevious: () => void
  readonly onToggle:   () => void
  readonly onNext:     () => void

  readonly shuffle:    boolean
  readonly onShuffle:  () => void
  readonly repeatMode: RepeatMode
  readonly onRepeat:   () => void
}

/**
 * The lyrics layer of the full-window player.
 *
 * It is a *layer*, not a mode: it sits down the trailing edge of whatever the
 * mode put in the middle and nudges that content aside, rather than replacing
 * it. Reading along used to cost you the spectrum, the EQ and the transport,
 * all at once, because it was the panel that took their place.
 *
 * Always mounted once the overlay is open, and shown by `data-open`, because
 * the enter and exit transitions are CSS (`allow-discrete` + `@starting-style`,
 * as everywhere else in this app). Unmounting on close would animate one
 * direction only.
 */
type PlayerLyricsProps = {
  readonly lyrics:   Lyrics | null | undefined
  readonly trackId:  string | undefined
  readonly open:     boolean
  readonly duration: number
  readonly onSeek:   (time: number) => void
}

type PlayerProgressProps = {
  readonly trackId:  string | undefined
  readonly duration: number
  readonly waveform: Float32Array | null
  readonly markers:  readonly BeatMarker[] | undefined
  readonly loop:     Loop | null
  readonly onSeek:   (time: number) => void
}

type PlayerInfoProps = { readonly track: Track | null }

type PlayerActionsProps = {
  readonly mode:       PlayerMode
  readonly lyricsOpen: boolean
  readonly hasTrack:   boolean
  readonly compact:    boolean
  readonly onMode:     () => void
  readonly onLyrics:   () => void
  readonly onQueue:    () => void
  readonly onDsp:      () => void
  readonly onResize:   () => void
  readonly onClose:    () => void
}

export interface PlayerProps {

  /**
   * True for the now-playing overlay's copy; false for the footer bar's.
   *
   * It selects *values*, never markup — see the component docstring. The two
   * copies render byte-identical DOM.
   */
  readonly expanded?:      boolean
  readonly onContextMenu?: (event: MouseEvent) => void
}

/**
 * The cover. A picture, and only a picture — the window-size toggle that used
 * to live on it is its own labelled control in `.player-actions`.
 *
 * The icon is always there, under the picture: a cover can turn out to be missing
 * after all, when the track is from a folder that has since been removed.
 */
function PlayerArtwork ({ art }: PlayerArtworkProps) {
  return <figure className='player-art'>
    <span className='album-art-card'>
      <Icon className='art-fallback' name='music' />
      {art && <img src={ art } alt='' decoding='async' />}
    </span>
  </figure>
}

function PlayerTransport ({
  hasTrack, isPlaying, onPrevious, onToggle, onNext,
  shuffle, onShuffle, repeatMode, onRepeat,
}: PlayerTransportProps) {
  return <menu className='playback-controls' aria-label='Playback'>
    {/* Shuffle and repeat sit inside the transport rather than beside it:
          they're modes of the same control group, and the tier rules only
          have to shed one element to drop both. */}
    <li className='mode shuffle'>
      <IconButton
        aria-pressed={ shuffle }
        data-active={ shuffle || undefined }
        label={ shuffle ? 'Shuffle on' : 'Shuffle off' }
        type='button'
        onClick={ onShuffle }>
        <Icon name='shuffle' />
      </IconButton>
    </li>

    <li className='prev'>
      <IconButton label='Previous' type='button' disabled={ !hasTrack } onClick={ onPrevious }>
        <Icon name='previous' />
      </IconButton>
    </li>

    <li className='play'>
      <Button
        className='play-pause-btn'
        data-autofocus
        aria-label={ isPlaying ? 'Pause' : 'Play' }
        aria-pressed={ isPlaying }
        variant='primary'
        icon
        type='button'
        disabled={ !hasTrack }
        onClick={ onToggle }>
        <Icon name={ isPlaying ? 'pause' : 'play' } />
      </Button>
    </li>

    <li className='next'>
      <IconButton label='Next' type='button' disabled={ !hasTrack } onClick={ onNext }>
        <Icon name='next' />
      </IconButton>
    </li>

    <li className='mode repeat'>
      <IconButton
        data-repeat={ repeatMode }
        data-active={ repeatMode === 'none' ? undefined : true }
        label={ REPEAT_LABELS[repeatMode] }
        type='button'
        onClick={ onRepeat }>
        <Icon name='repeat' />
        {repeatMode === 'one' && <span className='mode-badge' aria-hidden='true'>1</span>}
      </IconButton>
    </li>
  </menu>
}

/**
 * The words. Timed ones follow the song line by line, and each line is a way
 * to jump to where it is sung; untimed ones are a block of text.
 */
function LyricsText ({ lyrics, current, onSeek }: { readonly current: number } & Pick<PlayerLyricsProps, 'lyrics' | 'onSeek'>) {
  if (lyrics === undefined)
    return null

  if (lyrics === null)
    return <p className='status-message'>No lyrics in this file&apos;s tags, and no .lrc beside it</p>

  if (!lyrics.timed)
    return <pre>{lyrics.lines.map(line =>
      line.text).join('\n')}
    </pre>

  return <ol className='lyrics-lines'>
    {lyrics.lines.map((line, i) =>
      <li key={ i }>
        <button
          aria-current={ i === current || undefined }
          type='button'
          onClick={ () =>
            onSeek(line.time ?? 0) }>
          {line.text || '♪'}
        </button>
      </li>
    )}
  </ol>
}

function PlayerLyrics ({ lyrics, trackId, open, duration, onSeek }: PlayerLyricsProps) {
  const time    = usePlaybackTime(open)
  const current = open && lyrics ? lineAt(lyrics, time) : -1

  // Reopening restarts the follow, so taking the panel over is never sticky
  // beyond the reading it was meant for.
  const ref = useLyricsScroll<HTMLElement>({
    enabled:  open,
    line:     lyrics?.timed ? current : null,
    progress: duration > 0 ? time / duration : 0,
    resetKey: `${trackId ?? ''}:${open}`,
  })

  return <section
    ref={ ref }
    className='player-lyrics'
    data-open={ open || undefined }
    aria-label='Lyrics'
    aria-hidden={ open ? undefined : true }
    inert={ !open }>
    <LyricsText lyrics={ lyrics } current={ current } onSeek={ onSeek } />
  </section>
}

/**
 * The seek bar and its clock: the only part of the player that has to change
 * while nothing but time is passing, and so the only part that does.
 */
function PlayerProgress ({ trackId, duration, waveform, markers, loop, onSeek }: PlayerProgressProps) {
  const time = usePlaybackTime()

  return <section className='progress-section' aria-label='Playback position'>
    <WaveformProgress
      trackId={ trackId }
      currentTime={ time }
      duration={ duration }
      bars={ waveform }
      markers={ markers }
      loop={ loop }
      onSeek={ onSeek } />

    <div className='time-row'>
      <time className='time-label' dateTime={ isoDuration(time) }>{formatTime(time)}</time>
      <time className='time-label' dateTime={ isoDuration(duration) }>{formatTime(duration)}</time>
    </div>
  </section>
}

/** Volume, and a mute that remembers where it was. */
function PlayerVolume () {
  const { volume, muted, setVolume, setMuted } = useSettings()

  return <fieldset
    className='player-volume'
    onWheel={ event =>
      setVolume(volume - event.deltaY / WHEEL_PER_VOLUME) }>
    <legend className='sr-only'>Volume</legend>

    <IconButton
      aria-pressed={ muted }
      label={ muted ? 'Unmute' : 'Mute' }
      type='button'
      onClick={ () =>
        setMuted(!muted) }>
      <Icon name={ muted || volume === 0 ? 'volume-off' : 'volume' } />
    </IconButton>

    <input
      className='slider'
      aria-label='Volume'
      aria-valuetext={ muted ? 'Muted' : `${Math.round(volume * 100)}%` }
      type='range'
      min={ 0 }
      max={ 1 }
      step={ 0.01 }
      value={ muted ? 0 : volume }
      onChange={ event =>
        setVolume(event.currentTarget.valueAsNumber) } />
  </fieldset>
}

/**
 * Title, artist, album.
 *
 * The inner span on the title is the marquee track: it sizes to the text so
 * CSS can compare it against the title box and scroll only the overflow. See
 * `.track-title` in layout.css.
 */
function PlayerInfo ({ track }: PlayerInfoProps) {
  return <hgroup className='player-info'>
    <h2 className='track-title' title={ track?.title }>
      <span>{track?.title ?? 'Nothing playing'}</span>
    </h2>

    <p className='track-artist' title={ track?.artist }>{track?.artist}</p>
    <p className='track-album' title={ track?.album }>{track?.album}</p>
  </hgroup>
}

/** Each press goes on to the next choice, and in the end back to none. */
function SleepButton () {
  const { sleep, setSleep } = useAudio()

  return <IconButton
    className='sleep-toggle'
    data-active={ sleep ? true : undefined }
    label={ sleepText(sleep) }
    type='button'
    onClick={ () =>
      setSleep(nextSleep(sleep)) }>
    <Icon name='moon' />
    {sleep && <span className='mode-badge' aria-hidden='true'>{sleep.after === 'track' ? '1' : sleep.after}</span>}
  </IconButton>
}

/**
 * Switch the view, add the lyrics layer to it, resize the window, or leave.
 *
 * A menu of controls, like `.playback-controls` — same shape, so the two read
 * alike and neither is a bare `<div>`. The first two are `aria-pressed`
 * toggles because each has an on state you can see; the last two act once and
 * are plain buttons.
 *
 * **Every item carries a class**, the way `PlayerTransport`'s do, because the
 * footer bar and the mini window show *one* of them — the window-size toggle —
 * and hide the rest. That is not cosmetic: `useWindowScale` is the only thing
 * that can resize the window, and below the `normal` height tier there is no
 * other control on screen at all (`.player-promote` is `normal`-only), so
 * without this button in the bar the small player is a room with no door.
 *
 * Audio processing is no longer here. It is its own overlay, reached from the
 * sidebar, because it never fitted above a transport that also had to stay on
 * screen.
 */
function PlayerActions ({
  mode, lyricsOpen, hasTrack, compact, onMode, onLyrics, onQueue, onDsp, onResize, onClose,
}: PlayerActionsProps) {
  const analysing = mode === 'analysis'

  return <menu className='player-actions' aria-label='Player'>
    <li className='view'>
      <IconButton
        className='analysis-toggle'
        aria-pressed={ analysing }
        label={ analysing ? 'Show album art' : 'Show audio analysis' }
        type='button'
        disabled={ !hasTrack }
        onClick={ onMode }>
        <Icon name='spectrum' />
      </IconButton>
    </li>

    <li className='lyrics'>
      <IconButton
        className='lyrics-toggle'
        aria-pressed={ lyricsOpen }
        label={ lyricsOpen ? 'Hide lyrics' : 'Show lyrics' }
        type='button'
        disabled={ !hasTrack }
        onClick={ onLyrics }>
        <Icon name='lyrics' />
      </IconButton>
    </li>

    <li className='dsp'>
      <IconButton className='dsp-toggle' label='Audio processing' type='button' onClick={ onDsp }>
        <Icon name='dsp' />
      </IconButton>
    </li>

    <li className='queue'>
      <IconButton className='queue-toggle' label='Show queue' type='button' onClick={ onQueue }>
        <Icon name='queue' />
      </IconButton>
    </li>

    <li className='sleep'>
      <SleepButton />
    </li>

    {/* No `disabled`, unlike the first two: the analysis and the lyrics need a
        track to have anything to show, and a window is resizable regardless —
        which is exactly why this is the one that survives into the bar. */}
    <li className='size'>
      <IconButton
        className='window-size-toggle'
        label={ compact ? 'Restore window size' : 'Shrink to compact player' }
        type='button'
        onClick={ onResize }>
        <Icon name={ compact ? 'maximize' : 'minimize' } />
      </IconButton>
    </li>

    <li className='close'>
      <IconButton className='player-close' label='Close player' type='button' onClick={ onClose }>
        <Icon name='close' />
      </IconButton>
    </li>
  </menu>
}

function sleepText (sleep: Sleep | null): string {
  if (!sleep)
    return 'Sleep timer'
  return sleep.at === null ? 'Stops after this track' : `Fades out and stops at ${formatClock(sleep.at)}`
}

function playerAriaLabel (track: Track | null): string {
  return track ? `Now playing: ${track.title}` : 'Player'
}

/**
 * The one and only player — one component, one DOM, rendered twice.
 *
 * **Nothing here is conditionally rendered.** Every element is always in the
 * tree, in both copies, and every state change is a `data-*` attribute that CSS
 * animates: `data-mode`, `data-lyrics`, `data-empty`. That is not a style
 * preference — it is the only way the enter *and* the exit of a panel can both
 * be animated, because an element that unmounts has nothing left to animate
 * with, and it is what stops the two copies from drifting into two different
 * components with one name.
 *
 * The two copies differ only in where they sit. The footer bar's is inside
 * `.app-shell`, so the height-tier and footer-bar rules in `layout.css` reach
 * it. The overlay's is portaled to `document.body` by {@link Overlay},
 * *outside* the shell, so none of those descendant selectors match and it falls
 * through to the full-window layout by default. There is no bar/full switch in
 * CSS beyond where the element happens to be.
 *
 * `expanded` therefore never branches the markup. It feeds *values* — which
 * copy owns the analyser's animation frame, and whether the lyrics layer is
 * open — so that two mounted copies do not both run a `requestAnimationFrame`
 * loop over the same `AnalyserNode`.
 *
 * The class hooks here (`.player-view`, `.player-content`, `.album-art-card`,
 * `.player-info`, `.progress-section`, `.playback-controls`) are a deliberate
 * contract with the tier/container-query system; renaming them means rewriting
 * that system.
 */
export function Player ({ expanded = false, onContextMenu }: PlayerProps) {
  const {
    openOverlay, closeOverlay, selectList, playerMode, setPlayerMode, lyricsOpen, toggleLyrics,
  }                                                                                                = useUI()
  const { currentTrack, queue, isPlaying, duration, loop, analyzer, toggle, seek, next, previous } = useAudio()
  const { scene, waveform, analysis, lyrics }                                                      = useNowPlaying()
  const {
    shuffle, setShuffle, repeatMode, setRepeatMode,
    showBeatMarkers, showChordAnalysis, showKeyAnalysis, showNoteNames,
  }                       = useSettings()
  const toggleWindowScale = useWindowScale()

  // With something queued there is something to press play for.
  const isIdle = !currentTrack && queue.length === 0
  const art    = useArtwork(currentTrack?.artId)

  // Which way the size button points. The tier is already measured for the
  // shell's `data-height-tier`, so this reuses that rather than re-reading
  // `window.innerHeight` for the same answer.
  const compactWindow = useHeightTier() !== 'normal'

  // Only the overlay's copy runs the analysis view. Both are mounted and both
  // render the mesh and the readout, but two rAF loops reading one
  // `AnalyserNode` is twice the work for one picture, and the bar has nowhere
  // to put either of them. `data-mode` still reports the honest mode on both —
  // the CSS that rearranges the page for it is scoped to `.player-overlay`.
  const analysing    = playerMode === 'analysis'
  const showAnalysis = expanded && analysing
  const showLyrics   = expanded && lyricsOpen
  // The overlay's copy stays mounted, and in whatever mode it was left, while
  // the overlay is closed. Nothing about it may keep drawing then.
  const isFullPlayer = useFullPlayer()
  const onScreen     = expanded && isFullPlayer

  const markers = useMemo(() =>
    showBeatMarkers ? analysis.analysis?.beats : undefined, [ showBeatMarkers, analysis.analysis ])

  const showQueue = useCallback(() =>
    selectList('queue'), [ selectList ])

  return <article
    className='player-view'
    data-empty={ isIdle ? '' : undefined }
    data-mode={ analysing ? 'analysis' : 'default' }
    data-lyrics={ showLyrics || undefined }
    aria-label={ playerAriaLabel(currentTrack) }
    onContextMenu={ onContextMenu }>
    {/* Keyed by what it shows, so the fade-in keyframe re-runs on a change. */}
    <div key={ scene.backdrop } className='album-art-bg' aria-hidden='true'>
      {scene.backdrop && <img src={ scene.backdrop } alt='' decoding='async' />}
    </div>

    {/* The bar's whole surface is the "open now playing" affordance. The
        overlay hides it in CSS rather than dropping it from the tree — this is
        the same DOM in both copies. */}
    <button
      className='player-promote'
      aria-label='Open now playing'
      type='button'
      disabled={ !currentTrack }
      onClick={ () =>
        openOverlay('player') } />

    <div className='player-content'>
      <PlayerArtwork art={ art } />
      <PlayerInfo track={ currentTrack } />

      {/* The mesh is the page's backdrop rather than a block in this column,
          but it is absolutely positioned against `.player-content`, so it has
          to live inside it. `open` and `live` drive its frame loop — the loop
          stops the moment the view changes, while the element stays behind for
          its fade-out. */}
      <FrequencyMatrix
        analyzer={ analyzer }
        open={ showAnalysis }
        live={ onScreen }
        isPlaying={ isPlaying }
        showNotes={ showNoteNames } />

      <AnalysisReadout
        open={ showAnalysis }
        state={ analysis }
        showChord={ showChordAnalysis }
        showKey={ showKeyAnalysis } />

      {/* A menu of controls, like `.playback-controls` below — same shape so
          the two read alike and neither is a bare <div>. */}
      <PlayerActions
        mode={ playerMode }
        lyricsOpen={ lyricsOpen }
        hasTrack={ Boolean(currentTrack) }
        compact={ compactWindow }
        onMode={ () =>
          setPlayerMode(analysing ? 'default' : 'analysis') }
        onLyrics={ toggleLyrics }
        onQueue={ showQueue }
        onDsp={ () =>
          openOverlay('dsp') }
        onResize={ toggleWindowScale }
        onClose={ closeOverlay } />

      <PlayerProgress trackId={ currentTrack?.id } duration={ duration } waveform={ waveform } markers={ markers } loop={ loop } onSeek={ seek } />

      <PlayerTransport
        hasTrack={ !isIdle }
        isPlaying={ isPlaying }
        shuffle={ shuffle }
        repeatMode={ repeatMode }
        onPrevious={ previous }
        onToggle={ toggle }
        onNext={ next }
        onShuffle={ () =>
          setShuffle(!shuffle) }
        onRepeat={ () =>
          setRepeatMode(REPEAT_CYCLE[repeatMode]) } />

      <PlayerPractice />
      <PlayerVolume />
    </div>

    {/* Outside `.player-content`, because it is a layer over the whole view
        rather than another block in its column — and because the nudge that
        makes room for it is applied to `.player-content` itself. */}
    <PlayerLyrics
      lyrics={ lyrics }
      trackId={ currentTrack?.id }
      open={ showLyrics }
      duration={ duration }
      onSeek={ seek } />
  </article>
}
