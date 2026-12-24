/**
 * One media element, evened out and faded.
 *
 *     element ─ trim ─ fader ─ …
 *
 * The trim is the track's own and stays put for as long as it plays; the fader
 * belongs to the handover from one track to the next.
 *
 * The engine has two and alternates between them, which is what lets the next
 * track be open and buffered before the current one has finished — the gap
 * between them is then the time it takes to press play, not the time it takes
 * to load a file.
 */
import type { MediaHandle } from '../../data/DataSource'


/** `HTMLMediaElement.HAVE_FUTURE_DATA`: enough to start without stalling. */
const HAVE_FUTURE_DATA = 3

/** Slow enough that a level found out in mid-song settles rather than drops. */
const TRIM_RAMP_S = 0.5

type OpenMedia = (trackId: string) => Promise<MediaHandle>

export class Deck {
  private media: MediaHandle | null = null
  private fader: GainNode | null = null
  private trim:  GainNode | null = null

  /** A jump asked for before the file had opened far enough to make it. */
  private pendingSeek: number | null = null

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
  }

  /** Route this deck through its own fader into `destination`. */
  connect (context: AudioContext, destination: AudioNode): void {
    if (this.fader)
      return

    this.fader = context.createGain()
    this.trim  = context.createGain()
    context.createMediaElementSource(this.audio).connect(this.trim)
    this.trim.connect(this.fader)
    this.fader.connect(destination)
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

  /** Jump, or as soon as there is something to jump within. */
  seek (time: number): void {
    if (this.audio.readyState > 0) {
      this.audio.currentTime = time
      return
    }

    if (this.pendingSeek === null)
      this.audio.addEventListener('loadedmetadata', () => {
        if (this.pendingSeek !== null)
          this.audio.currentTime = this.pendingSeek
        this.pendingSeek = null
      }, { once: true })
    this.pendingSeek = time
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
    if (!this.fader)
      return

    const { gain, context } = this.fader
    const now               = context.currentTime

    gain.cancelScheduledValues(now)
    gain.setValueAtTime(from, now)
    if (seconds > 0)
      gain.linearRampToValueAtTime(to, now + seconds)
  }

  /** Stop, and let go of the file. */
  release (): void {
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
