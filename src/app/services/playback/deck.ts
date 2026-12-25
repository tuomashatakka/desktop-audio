/**
 * One media element, evened out and faded.
 *
 *     element ─ trim ─ fader ─ gate ─ …
 *
 * The trim is the track's own and stays put for as long as it plays; the fader belongs to
 * the handover from one track to the next; the gate is shut for a moment around whatever
 * would otherwise end with a click: a pause, a jump, a track that is left in the middle.
 *
 * The engine has two and alternates between them, which is what lets the next
 * track be open and buffered before the current one has finished — the gap
 * between them is then the time it takes to press play, not the time it takes
 * to load a file.
 */
import type { MediaHandle } from '../../data/DataSource'
import { Gate } from './gate'
import { slide } from './slide'


/** `HTMLMediaElement.HAVE_FUTURE_DATA`: enough to start without stalling. */
const HAVE_FUTURE_DATA = 3

/** Slow enough that a level found out in mid-song settles rather than drops. */
const TRIM_RAMP_S = 0.5

type OpenMedia = (trackId: string) => Promise<MediaHandle>

export class Deck {
  private media: MediaHandle | null = null
  private fader: GainNode | null = null
  private trim:  GainNode | null = null
  private gate:  Gate | null = null

  /** A jump that waits: for the file to have opened far enough, or for silence. */
  private pendingSeek: number | null = null

  /** What is to become of it once it is quiet. */
  private ending: 'pause' | 'release' | null = null

  /** Bumped by every load, so an older one that resolves late can tell. */
  private generation = 0

  readonly audio: HTMLAudioElement

  /** The track this deck holds or is about to; `null` when empty. */
  trackId: string | null = null

  /** @param levelOf How much of a track's own level to let through, 1 being all. */
  constructor (private readonly levelOf: (trackId: string) => number) {
    this.audio         = new Audio()
    this.audio.preload = 'auto'
    // `media://` is another origin, and Web Audio is handed silence instead of
    // samples from one that was not requested with CORS.
    this.audio.crossOrigin = 'anonymous'

    this.audio.addEventListener('loadedmetadata', () =>
      this.jump())
    // Not before there is sound to let through, or it would come in half-way up.
    for (const type of [ 'playing', 'seeked' ])
      this.audio.addEventListener(type, () => {
        if (!this.audio.paused && !this.gate?.isClosing && this.pendingSeek === null)
          this.gate?.open()
      })
  }

  /** Do what there is to be done, by way of silence if there is anything to be heard. */
  private turnQuietly (): void {
    if (this.gate && this.ready && !this.audio.paused)
      this.gate.close(() =>
        this.turn())
    else
      this.turn()
  }

  private turn (): void {
    const { ending } = this
    this.ending      = null

    if (ending === 'release') {
      this.release()
      return
    }

    const hasJumped = this.jump()
    if (ending === 'pause')
      this.audio.pause()
    // Shut for nothing, as it turns out.
    else if (!hasJumped && this.pendingSeek === null)
      this.gate?.open()
  }

  private jump (): boolean {
    if (this.pendingSeek === null || this.audio.readyState === 0)
      return false

    this.audio.currentTime = this.pendingSeek
    this.pendingSeek       = null
    return true
  }

  /** Route this deck through its own fader into `destination`. */
  connect (context: AudioContext, destination: AudioNode): void {
    if (this.fader)
      return

    this.fader = context.createGain()
    this.trim  = context.createGain()
    this.gate  = new Gate(context)
    context.createMediaElementSource(this.audio).connect(this.trim)
    this.trim.connect(this.fader)
    this.fader.connect(this.gate.input)
    this.gate.input.connect(destination)
    this.evenOut(0)
  }

  /**
   * Open a track. Resolves `false` when something else was loaded meanwhile —
   * skipping through a list issues loads faster than they finish, and the last
   * one asked for has to win whatever order they come back in.
   *
   * @param position Where to start — unless one goes somewhere else while it opens.
   */
  async load (trackId: string, open: OpenMedia, position = 0): Promise<boolean> {
    this.release()
    this.trackId     = trackId
    this.evenOut(0)
    if (position > 0)
      this.seek(position)

    const generation = this.generation

    const media = await open(trackId)
    if (generation !== this.generation) {
      media.dispose()
      return false
    }

    this.media     = media
    this.audio.src = media.url
    return true
  }

  /** Take the level of the track it holds, which may have only just become known. */
  evenOut (rampSeconds = TRIM_RAMP_S): void {
    if (!this.trim)
      return

    const { gain, context } = this.trim
    const level             = this.trackId === null ? 1 : this.levelOf(this.trackId)

    gain.cancelScheduledValues(context.currentTime)
    if (rampSeconds > 0)
      gain.setTargetAtTime(level, context.currentTime, rampSeconds)
    else
      gain.setValueAtTime(level, context.currentTime)
  }

  /** Where the file it holds is read from. */
  get url (): string | null {
    return this.media?.url ?? null
  }

  /** Whether enough is buffered to start without a pause. */
  get ready (): boolean {
    return this.media !== null && this.audio.readyState >= HAVE_FUTURE_DATA
  }

  /** Where playback is, or is about to be once the file has opened. */
  get position (): number {
    return this.pendingSeek ?? this.audio.currentTime
  }

  /** How long before a jump it has to be asked for, to be made in time. */
  get lead (): number {
    return this.gate?.lead ?? 0
  }

  /** Whether it has been told to stop, and is about to. */
  get isEnding (): boolean {
    return this.ending !== null
  }

  /** Start, or go on. The beginning of a track is as it was recorded; into the middle of one it slides. */
  play (): Promise<void> {
    this.ending = null

    const isThere = this.pendingSeek === null
    if (isThere && this.position === 0)
      this.gate?.open(1)
    // It was going quiet, and is not to stop any more.
    else if (isThere && !this.audio.paused)
      this.gate?.open()
    // What is paused or still has a jump to make opens once there is something to be heard.
    else if (!this.gate?.isClosing)
      this.gate?.shut()
    return this.audio.play()
  }

  pause (): void {
    this.ending = 'pause'
    this.turnQuietly()
  }

  /** Stop, and let go of the file once that cannot be heard. It is nobody's track from now on. */
  leave (): void {
    this.trackId = null
    this.ending  = 'release'
    this.turnQuietly()
  }

  /** Jump, or as soon as there is something to jump within. */
  seek (time: number): void {
    this.pendingSeek = time
    if (this.audio.readyState > 0)
      this.turnQuietly()
  }

  /** Be at `time`, without the pause a jump takes where it is there already. */
  rewindTo (time: number): void {
    if (this.position !== time)
      this.seek(time)
  }

  /** `load` puts the rate back to the default one, so both are set. */
  setRate (rate: number): void {
    this.audio.defaultPlaybackRate = rate
    this.audio.playbackRate        = rate
  }

  /** Set the fader outright. */
  setLevel (level: number): void {
    this.ramp(level, level, 0)
  }

  /** Slide the fader `from` one level `to` another over `seconds`. */
  ramp (from: number, to: number, seconds: number): void {
    if (this.fader)
      slide(this.fader, from, to, seconds)
  }

  /** Stop, and let go of the file. */
  release (): void {
    this.gate?.shut()
    this.ending = null
    this.generation++
    this.trackId     = null
    this.pendingSeek = null
    this.audio.pause()

    if (this.media) {
      this.media.dispose()
      this.media = null
      this.audio.removeAttribute('src')
      this.audio.load()
    }
  }
}
