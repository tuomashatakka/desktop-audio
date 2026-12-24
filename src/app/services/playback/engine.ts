/**
 * The playback engine: two decks, a queue, and the audio graph behind them.
 *
 *     deck A ─ trim ─ fader ─┐
 *                            ├─ DSP chain ─ analyser ─ volume ─ speakers
 *     deck B ─ trim ─ fader ─┘
 *
 * No React. The provider subscribes to it, and so could anything else.
 *
 * - **State and time are published separately.** Everything about playback
 *   changes when the user does something; the position changes four times a
 *   second, forever. Folding the two together re-rendered the whole library
 *   four times a second for as long as anything was playing.
 * - **The analyser sits after the DSP chain** so the spectrum shows what is
 *   coming out, and **volume sits after the analyser** so turning it down
 *   neither flattens the picture nor changes what the compressor and limiter
 *   hear.
 * - **What the elements report is the truth.** `isPlaying` flips optimistically
 *   when asked, and is corrected by the element's own events.
 */
import type { MediaHandle } from '../../data/DataSource'
import { createDspChain, DEFAULT_DSP } from '../dspChain'
import type { DspChain, DspSettings, DynamicsModule } from '../dspChain'
import { isNamed } from '../../utils/errors'
import { noop } from '../../utils/noop'
import type { Track } from '../types'
import { Deck } from './deck'
import { reasonFor } from './failure'
import {
  createQueue, currentOf, idsOf, EMPTY_QUEUE, neighbour,
  withAppended, withMoved, withNext, withoutTracks, withShuffle,
} from './queue'
import type { PlayQueue, RepeatMode, Step } from './queue'
import { Listening } from './listening'
import { SleepTimer } from './sleep'
import type { Sleep, SleepAfter } from './sleep'
import { wakeSoundDevice } from './sound-device'


/** How many played tracks {@link PlaybackState.history} keeps. */
const MAX_HISTORY = 200

/** "Previous" restarts the track once it is this far in, as everywhere else. */
const RESTART_AFTER_S = 3

/** How long before the end the next track is opened on the other deck. */
const PRELOAD_AHEAD_S = 20

/**
 * `timeupdate` is too coarse to end a track by. Inside this window the handover
 * is put on a timer instead, so it lands on the last sample.
 */
const HANDOVER_WINDOW_S = 0.6

/** Slower and faster than this stops sounding like the same music. */
export const RATE_BOUNDS = { min: 0.5, max: 1.5 } as const

/** One notch of speed, whatever asks for it. */
export const RATE_STEP = 0.05

/** Two marks closer together than this are a change of mind, not a loop. */
const MIN_LOOP_S = 0.25

/**
 * After this many tracks in a row that will not play, it is not the tracks: the
 * drive they are on is gone, and the rest of the queue is on it as well.
 */
const GIVE_UP_AFTER = 5

/** How long a pause lasts before the audio device is given back. */
const SUSPEND_AFTER_MS = 10_000

/** A crossfade never eats more than this share of the track it starts from. */
const MAX_FADE_SHARE = 1 / 3

/** Ramp for a volume change: too quick to hear, too slow to click. */
const VOLUME_RAMP_S = 0.015

/** Longer than what was sent to the speakers takes to come out of them. */
const HUSH_S = 0.5

/**
 * 4096 puts a bin at ~10.8 Hz (44.1 kHz), which is what lets the spectrum panel
 * name the note under a peak rather than guess at it.
 */
const FFT_SIZE = 4096

const INITIAL_STATE: PlaybackState = {
  currentTrack: null,
  isPlaying:    false,
  isLoading:    false,
  duration:     0,
  queue:        [],
  queueIndex:   -1,
  history:      [],
  analyzer:     null,
  rate:         1,
  loop:         null,
  sleep:        null,
}

/** Everything about playback except where in the track it is. */
export interface PlaybackState {
  readonly currentTrack: Track | null
  readonly isPlaying:    boolean
  readonly isLoading:    boolean
  readonly duration:     number

  /** The list playback is walking, and where in it we are (`-1` = nowhere). */
  readonly queue:      readonly Track[]
  readonly queueIndex: number

  /**
   * Tracks that have started playing, most recent first. A replay moves the
   * track back to the front instead of duplicating it, which makes the list
   * read as "what I have been playing" rather than as a log.
   */
  readonly history:  readonly Track[]
  readonly analyzer: AnalyserNode | null

  /** How fast it plays, at the same pitch. 1 is as recorded. */
  readonly rate: number

  /** The part of the current track that is being gone over. */
  readonly loop: Loop | null

  /** When it is to stop by itself, if it is. */
  readonly sleep: Sleep | null
}

/** A stretch to play over and over; `end` is still to come while it is `null`. */
export interface Loop {
  readonly start: number
  readonly end:   number | null
}

/** Enough of a session to pick it up where it was left. */
export interface PlaybackSession {
  readonly tracks:   readonly Track[]
  readonly index:    number
  readonly position: number
}

interface EngineOptions {
  readonly openMedia: (trackId: string) => Promise<MediaHandle>

  /** Told about a track that would not play, before it is skipped. */
  readonly onFailure?: (track: Track, reason: string) => void

  /** Told when it stops trying, after several of those in a row. */
  readonly onGiveUp?: (failures: number) => void
}

type Listener = () => void

type TrackListener = (track: Track) => void

export class PlaybackEngine {
  private state: PlaybackState = INITIAL_STATE
  private time = 0
  private queue: PlayQueue = EMPTY_QUEUE

  /** Decibels that even each measured track out with the rest. */
  private readonly gains = new Map<string, number>()
  private evenVolume = false

  private active = new Deck(trackId =>
    this.levelOf(trackId))

  private standby = new Deck(trackId =>
    this.levelOf(trackId))

  private context: AudioContext | null = null
  private chain:   DspChain | null = null
  private output:  GainNode | null = null

  private repeat: RepeatMode = 'none'
  private shuffle = false
  private crossfade = 0
  private volume = 1

  /** The device to play through; empty for whichever the system does. */
  private outputId = ''
  private dsp: DspSettings = DEFAULT_DSP

  private handoverTimer: ReturnType<typeof setTimeout> | undefined
  private suspendTimer:  ReturnType<typeof setTimeout> | undefined

  private readonly listening = new Listening()

  private readonly sleepTimer = new SleepTimer({
    onFade: seconds =>
      this.fadeOut(seconds),
    onDue: () =>
      this.fallAsleep(),
  })

  /** Tracks in a row that would not play; stops a dead queue from spinning. */
  private failures = 0

  private readonly stateListeners = new Set<Listener>()
  private readonly timeListeners = new Set<Listener>()
  private readonly seekListeners = new Set<Listener>()
  private readonly heardListeners = new Set<TrackListener>()
  private readonly teardown: Listener[]

  readonly subscribe = (listener: Listener): Listener => {
    this.stateListeners.add(listener)
    return () =>
      this.stateListeners.delete(listener)
  }

  readonly subscribeTime = (listener: Listener): Listener => {
    this.timeListeners.add(listener)
    return () =>
      this.timeListeners.delete(listener)
  }

  /** Only jumps, not the ordinary passage of time. */
  readonly subscribeSeek = (listener: Listener): Listener => {
    this.seekListeners.add(listener)
    return () =>
      this.seekListeners.delete(listener)
  }

  /** Told of a track once enough of it was heard to say that it was listened to. */
  readonly subscribeHeard = (listener: TrackListener): Listener => {
    this.heardListeners.add(listener)
    return () =>
      this.heardListeners.delete(listener)
  }

  readonly getState = (): PlaybackState =>
    this.state

  readonly getTime = (): number =>
    this.time

  /** Replace the queue and start at `startIndex`. */
  readonly playQueue = (tracks: readonly Track[], startIndex = 0): void => {
    if (tracks.length === 0)
      return

    this.failures = 0
    this.setQueue(createQueue(tracks, startIndex, this.shuffle))
    void this.open(this.queue.index)
  }

  /** Play one track on its own — a queue of one, honestly. */
  readonly play = (track: Track): void =>
    this.playQueue([ track ])

  /** Jump to a track that is already queued, leaving the queue as it is. */
  readonly jumpTo = (trackId: string): void => {
    const index = this.queue.tracks.findIndex(track =>
      track.id === trackId)
    this.failures = 0
    if (index >= 0)
      void this.open(index)
  }

  readonly pause = (): void => {
    clearTimeout(this.handoverTimer)
    this.active.audio.pause()
    // Mid-crossfade there are two of them sounding.
    this.standby.audio.pause()

    // Said now rather than with the element's next event, or the position shown
    // hops a moment after everything else has come to a stop.
    if (!this.state.isLoading)
      this.publishTime(this.active.position)
    this.publish({ isPlaying: false })
    this.suspendWhenIdle()
  }

  readonly resume = (): void => {
    if (!this.state.currentTrack)
      return

    // Nothing on the deck means it failed, or was restored from last time.
    if (this.active.trackId === null) {
      void this.open(this.queue.index)
      return
    }

    this.openGraph()
    this.publish({ isPlaying: true })
    void this.start()
  }

  readonly toggle = (): void =>
    this.state.isPlaying ? this.pause() : this.resume()

  readonly stop = (): void => {
    clearTimeout(this.handoverTimer)
    this.active.release()
    this.standby.release()
    this.queue = { ...this.queue, index: -1 }
    this.publishTime(0)
    this.publish({ isPlaying: false, isLoading: false, currentTrack: null, queueIndex: -1, duration: 0, loop: null })
    this.suspendWhenIdle()
  }

  readonly seek = (time: number): void => {
    clearTimeout(this.handoverTimer)

    const target   = Math.max(0, Math.min(time, this.state.duration || time))
    const { loop } = this.state

    // Going somewhere else is how one is done with a loop.
    if (loop && loop.end !== null && (target < loop.start || target > loop.end))
      this.publish({ loop: null })
    this.active.seek(target)
    this.listening.jumpTo(target)
    this.publishTime(target)
    for (const listener of this.seekListeners)
      listener()
  }

  readonly seekBy = (seconds: number): void => {
    if (this.state.currentTrack)
      this.seek(this.time + seconds)
  }

  readonly setRate = (rate: number): void => {
    // Whole notches, or a few steps down and up again end beside normal speed.
    const notched = Math.round(rate / RATE_STEP) / Math.round(1 / RATE_STEP)
    const next    = Math.max(RATE_BOUNDS.min, Math.min(RATE_BOUNDS.max, notched))
    this.active.setRate(next)
    this.standby.setRate(next)
    this.publish({ rate: next })
    // Whatever is on a timer was timed at the old one.
    if (this.state.isPlaying)
      this.tick()
  }

  /**
   * One button's worth of looping: here is where it starts, here is where it
   * ends — and round it goes — and enough of that.
   */
  readonly markLoop = (): void => {
    const { loop, currentTrack } = this.state
    const here                   = this.active.position
    if (!currentTrack)
      return

    if (!loop) {
      this.publish({ loop: { start: here, end: null }})
      return
    }

    const start  = Math.min(loop.start, here)
    const end    = Math.max(loop.start, here)
    const isDone = loop.end !== null || end - start < MIN_LOOP_S

    this.publish({ loop: isDone ? null : { start, end }})
    if (!isDone)
      this.seek(start)
  }

  /** Stop after some minutes, or once this track is over; `null` is not to after all. */
  readonly setSleep = (after: SleepAfter | null): void => {
    this.publish({ sleep: this.sleepTimer.set(after) })
    this.active.audio.loop = this.repeatsTrack
    // It may have been fading already.
    this.settleVolume()
  }

  readonly next = (): void => {
    this.failures = 0
    this.advance(1)
  }

  readonly previous = (): void => {
    this.failures = 0
    if (this.time > RESTART_AFTER_S || !this.advance(-1))
      this.seek(0)
  }

  readonly enqueue = (tracks: readonly Track[]): void =>
    this.requeue(queue =>
      withAppended(queue, tracks), tracks)

  readonly enqueueNext = (tracks: readonly Track[]): void =>
    this.requeue(queue =>
      withNext(queue, tracks), tracks)

  readonly removeFromQueue = (trackIds: readonly string[]): void => {
    const doomed  = new Set(trackIds)
    const current = this.state.currentTrack?.id
    const next    = current && doomed.has(current) ? neighbour(this.queue, 1, 'none') : null
    const heir    = next === null
      ? undefined
      : this.queue.tracks.slice(next).find(track =>
        !doomed.has(track.id))

    this.setQueue(withoutTracks(this.queue, doomed))
    if (!current || !doomed.has(current))
      return

    // The current track went with them: carry on with what came after it.
    if (heir && this.state.isPlaying)
      this.jumpTo(heir.id)
    else
      this.stop()
  }

  readonly moveInQueue = (trackIds: readonly string[], beforeId: string | null): void =>
    this.setQueue(withMoved(this.queue, trackIds, beforeId))

  /** Keep only what is playing. */
  readonly clearQueue = (): void => {
    const { currentTrack } = this.state
    this.setQueue(createQueue(currentTrack ? [ currentTrack ] : [], 0, this.shuffle))
  }

  /**
   * Take in the library's current copies of the tracks this holds, so an edited
   * title or cover shows up in the player and the queue as well.
   */
  readonly refreshTracks = (library: ReadonlyMap<string, Track>): void => {
    const refresh = (tracks: readonly Track[]) => {
      const next = tracks.map(track =>
        library.get(track.id) ?? track)
      return next.some((track, i) =>
        track !== tracks[i])
        ? next
        : tracks
    }

    const queue            = refresh(this.queue.tracks)
    const history          = refresh(this.state.history)
    const { currentTrack } = this.state
    const current          = currentTrack && (library.get(currentTrack.id) ?? currentTrack)

    if (queue === this.queue.tracks && history === this.state.history && current === currentTrack)
      return

    this.queue = { ...this.queue, tracks: queue }
    this.publish({ queue, history, currentTrack: current })
  }

  /** Get the audio graph ready, so that the first track does not have to wait for it. */
  readonly prepare = async (): Promise<void> => {
    if (!this.context && await wakeSoundDevice(this.outputId) && !this.context)
      await this.openGraph().suspend()
  }

  /** What was heard in sessions before this one, behind whatever has been in it so far. */
  readonly recall = (history: readonly Track[]): void => {
    const heard = new Set(idsOf(this.state.history))

    this.publish({ history: [
      ...this.state.history,
      ...history.filter(({ id }) =>
        !heard.has(id)),
    ].slice(0, MAX_HISTORY) })
  }

  /** Put a previous session's queue back, paused where it was. */
  readonly restore = ({ tracks, index, position }: PlaybackSession): void => {
    if (this.state.currentTrack || tracks.length === 0)
      return

    this.queue  = createQueue(tracks, index, this.shuffle)

    const track = currentOf(this.queue)
    if (!track)
      return

    this.listening.begin(position)
    this.publishTime(position)
    this.publish({
      queue:        tracks,
      queueIndex:   this.queue.index,
      currentTrack: track,
      duration:     track.duration,
    })

    this.active.load(track.id, this.options.openMedia)
      .then(loaded => {
        if (loaded)
          this.active.seek(position)
      })
      .catch(() =>
        this.active.release())
  }

  readonly setRepeat = (repeat: RepeatMode): void => {
    this.repeat            = repeat
    this.active.audio.loop = this.repeatsTrack
  }

  readonly setShuffle = (shuffle: boolean): void => {
    this.shuffle = shuffle
    this.queue   = withShuffle(this.queue, shuffle)
  }

  readonly setCrossfade = (seconds: number): void => {
    this.crossfade = seconds
  }

  readonly setEvenVolume = (evenVolume: boolean): void => {
    this.evenVolume = evenVolume
    this.active.evenOut()
    this.standby.evenOut()
  }

  /** Take note of a track's gain, for now or for when it comes up. */
  readonly learnGain = (trackId: string, decibels: number): void => {
    this.gains.set(trackId, decibels)
    for (const deck of [ this.active, this.standby ])
      if (deck.trackId === trackId)
        deck.evenOut()
  }

  readonly setVolume = (volume: number): void => {
    this.volume = Math.max(0, Math.min(1, volume))
    this.settleVolume()
  }

  /** Play through this device. One that is not there leaves it with the system's own. */
  readonly setOutput = (deviceId: string): void => {
    if (this.outputId === deviceId)
      return

    this.outputId = deviceId
    this.context?.setSinkId(deviceId).catch(noop)
  }

  readonly setDsp = (dsp: DspSettings): void => {
    this.dsp = dsp
    this.chain?.apply(dsp)
  }

  /** Gain reduction one dynamics module is applying right now, in dB (≤ 0). */
  readonly reductionOf = (module: DynamicsModule): number =>
    this.chain?.reductionOf(module) ?? 0

  constructor (private readonly options: EngineOptions) {
    this.teardown = [ this.active, this.standby ].map(deck =>
      this.listenTo(deck))
  }

  private publish (change: Partial<PlaybackState>): void {
    this.state = { ...this.state, ...change }
    for (const listener of this.stateListeners)
      listener()
  }

  private publishTime (time: number): void {
    this.time = time
    for (const listener of this.timeListeners)
      listener()
  }

  /** Replace the queue and everything in the state that mirrors it. */
  private setQueue (queue: PlayQueue): void {
    this.queue = queue
    this.publish({
      queue:        queue.tracks,
      queueIndex:   queue.index,
      currentTrack: currentOf(queue) ?? this.state.currentTrack,
    })
  }

  /** Built on the first play, and once: a context may not start before a gesture. */
  private openGraph (): AudioContext {
    if (!this.context) {
      // `playback` asks for the largest comfortable buffer. Nothing here is
      // played live, and a bigger one rides out whatever the machine is doing.
      const context  = new AudioContext({ latencyHint: 'playback', sinkId: this.outputId })
      const analyzer = context.createAnalyser()
      const chain    = createDspChain(context)
      const output   = context.createGain()

      analyzer.fftSize  = FFT_SIZE
      output.gain.value = this.level

      chain.apply(this.dsp)
      chain.output.connect(analyzer)
      analyzer.connect(output)
      output.connect(context.destination)

      for (const deck of [ this.active, this.standby ])
        deck.connect(context, chain.input)

      this.context = context
      this.chain   = chain
      this.output  = output
      this.publish({ analyzer })
    }

    clearTimeout(this.suspendTimer)
    if (this.context.state === 'suspended')
      void this.context.resume()
    return this.context
  }

  /** A running graph keeps the sound card open and a core awake, for silence. */
  private suspendWhenIdle (): void {
    clearTimeout(this.suspendTimer)
    this.suspendTimer = setTimeout(() => {
      if (!this.state.isPlaying)
        void this.context?.suspend()
    }, SUSPEND_AFTER_MS)
  }

  private levelOf (trackId: string): number {
    return this.evenVolume ? 10 ** ((this.gains.get(trackId) ?? 0) / 20) : 1
  }

  /** Loudness is roughly the square of amplitude, so the slider is squared. */
  private get level (): number {
    return this.volume ** 2
  }

  private get repeatsTrack (): boolean {
    return this.repeat === 'one' && this.state.sleep?.after !== 'track'
  }

  /** Bring what is heard to where the slider is, whatever was changing it; in a while, perhaps. */
  private settleVolume (delay = 0): void {
    if (!this.output || !this.context)
      return

    const { gain } = this.output
    gain.cancelScheduledValues(0)
    gain.setTargetAtTime(this.level, this.context.currentTime + delay, VOLUME_RAMP_S)
  }

  private fadeOut (seconds: number): void {
    if (!this.output || !this.context || !this.state.isPlaying)
      return

    const { gain }        = this.output
    const { currentTime } = this.context
    gain.setValueAtTime(this.level, currentTime)
    gain.linearRampToValueAtTime(0, currentTime + seconds)
  }

  private fallAsleep (): void {
    if (this.state.isPlaying)
      this.pause()
    this.setSleep(null)
    // As loud as before when it is asked to play again, but not over what is still on its way out.
    this.settleVolume(HUSH_S)
  }

  private listenTo (deck: Deck): Listener {
    const whenActive = (handler: Listener) =>
      () => {
        if (deck === this.active)
          handler()
      }

    const handlers: Readonly<Record<string, Listener>> = {
      timeupdate: () =>
        this.tick(),
      durationchange: () => {
        if (Number.isFinite(deck.audio.duration))
          this.publish({ duration: deck.audio.duration })
      },
      playing: () => {
        this.failures = 0
        this.publish({ isPlaying: true, isLoading: false })
      },
      waiting: () =>
        this.publish({ isLoading: true }),
      canplay: () =>
        this.publish({ isLoading: false }),

      // Someone other than this class paused it — the OS taking the audio
      // device away, for one. `ended` pauses too, and has its own handler; and
      // letting go of the last file pauses it while the next one is loading.
      pause: () => {
        if (!deck.audio.ended && !this.state.isLoading && deck.trackId !== null)
          this.publish({ isPlaying: false })
      },
      ended: () => {
        const { loop } = this.state
        if (loop && loop.end !== null) {
          this.seek(loop.start)
          void this.start()
        }
        else if (this.state.sleep?.after === 'track') {
          this.setSleep(null)
          this.finish()
        }
        else if (!this.handOver(0) && !this.advance(1))
          this.finish()
      },
      error: () => {
        if (deck.trackId !== null)
          this.fail()
      },
    }

    const bound = Object.entries(handlers).map(([ type, handler ]) =>
      [ type, whenActive(handler) ] as const)

    for (const [ type, handler ] of bound)
      deck.audio.addEventListener(type, handler)

    return () => {
      for (const [ type, handler ] of bound)
        deck.audio.removeEventListener(type, handler)
    }
  }

  private tick (): void {
    const { audio, position }                 = this.active
    const { loop, rate, currentTrack, sleep } = this.state
    this.publishTime(position)
    if (currentTrack && this.listening.reach(position, audio.duration))
      for (const listener of this.heardListeners)
        listener(currentTrack)
    clearTimeout(this.handoverTimer)

    if (loop && loop.end !== null) {
      this.whenDue((loop.end - position) / rate, () =>
        this.seek(loop.start))
      return
    }

    const remaining = (audio.duration - position) / rate
    if (!Number.isFinite(remaining) || audio.loop || sleep?.after === 'track')
      return

    const fade = Math.min(this.crossfade, audio.duration * MAX_FADE_SHARE / rate)
    if (remaining < Math.max(PRELOAD_AHEAD_S, fade * 2))
      this.prepareNext()

    if (fade > 0 && remaining <= fade)
      this.handOver(remaining)
    else
      this.whenDue(remaining, () =>
        this.handOver(0))
  }

  /** Ticks come too far apart to land on a moment; the last stretch is timed. */
  private whenDue (seconds: number, action: Listener): void {
    if (seconds < HANDOVER_WINDOW_S && this.state.isPlaying)
      this.handoverTimer = setTimeout(action, Math.max(0, seconds) * 1000)
  }

  private nextTrack (): Track | null {
    const index = neighbour(this.queue, 1, this.repeat)
    return index === null ? null : this.queue.tracks[index] ?? null
  }

  /** Open whatever comes next on the idle deck. Safe to call on every tick. */
  private prepareNext (): void {
    const next = this.nextTrack()

    // A queue of one on repeat is already on the active deck.
    if (!next || next.id === this.standby.trackId || next.id === this.active.trackId)
      return

    this.standby.load(next.id, this.options.openMedia).catch(() => {
      // Left for the real load to report, if playback ever gets there.
      this.standby.release()
    })
  }

  /** Make the prepared deck the playing one. `false` if none was prepared. */
  private handOver (fadeSeconds: number): boolean {
    clearTimeout(this.handoverTimer)

    const next = this.nextTrack()
    if (!next || this.standby.trackId !== next.id || !this.standby.ready)
      return false

    const outgoing = this.active
    this.active    = this.standby
    this.standby   = outgoing

    // The outgoing track is left to play out its last milliseconds, or fade.
    if (fadeSeconds > 0) {
      this.active.ramp(0, 1, fadeSeconds)
      outgoing.ramp(1, 0, fadeSeconds)
    }
    else
      this.active.setLevel(1)

    this.enter(this.queue.tracks.indexOf(next))
    this.publish({ duration: Number.isFinite(this.active.audio.duration) ? this.active.audio.duration : next.duration })
    void this.start()
    return true
  }

  /** Record `index` as the current track, for the queue and the history. */
  private enter (index: number): void {
    const track = this.queue.tracks[index]
    if (!track)
      return

    this.queue = { ...this.queue, index }
    this.listening.begin()
    this.publishTime(0)
    this.publish({
      currentTrack: track,
      queueIndex:   index,
      queue:        this.queue.tracks,
      duration:     track.duration,
      loop:         null,
      history:      [ track, ...this.state.history.filter(played =>
        played.id !== track.id) ].slice(0, MAX_HISTORY),
    })
  }

  /** Load and start one track of the queue from cold. */
  private async open (index: number): Promise<void> {
    const track = this.queue.tracks[index]
    if (!track)
      return

    clearTimeout(this.handoverTimer)
    this.enter(index)
    this.publish({ isPlaying: true, isLoading: true })
    this.openGraph()

    // Already waiting on the other deck — "next" near the end of a track.
    if (this.standby.trackId === track.id && this.standby.ready) {
      const outgoing = this.active
      this.active    = this.standby
      this.standby   = outgoing
      outgoing.release()
      this.active.setLevel(1)
      await this.start()
      return
    }

    this.standby.release()
    this.active.setLevel(1)

    try {
      // Pausing while a file is still opening has to stick.
      if (await this.active.load(track.id, this.options.openMedia) && this.state.isPlaying)
        await this.start()
    }
    catch (error) {
      this.fail(error)
    }
  }

  private async start (): Promise<void> {
    const { audio } = this.active
    audio.loop      = this.repeatsTrack

    try {
      await audio.play()
    }
    catch (error) {
      // A newer load or a pause got there first.
      if (!isNamed(error, 'AbortError'))
        this.fail(error)
    }
  }

  /** Report the current track and carry on with the next one. */
  private fail (error?: unknown): void {
    const { currentTrack, isPlaying } = this.state
    const { url }                     = this.active

    // The element's `error` event and the rejected `play()` are one failure
    // reported twice; releasing the deck is what makes the second one moot.
    if (!currentTrack || this.active.trackId === null)
      return

    // Last session's track, which nobody has asked to hear yet. Pressing play tries again.
    if (!isPlaying) {
      this.active.release()
      this.publish({ isLoading: false })
      return
    }

    // Asked before letting go of the file, which may be what makes it readable.
    void reasonFor(currentTrack, error, url).then(reason =>
      this.options.onFailure?.(currentTrack, reason))
    this.active.release()
    this.publish({ isPlaying: false, isLoading: false })

    this.failures++
    if (this.failures >= GIVE_UP_AFTER)
      this.options.onGiveUp?.(this.failures)
    // Once round the queue without a sound means there is nothing to find.
    else if (this.failures < this.queue.tracks.length)
      this.advance(1)
  }

  /** Playback ran off the end: stop where the queue began to be read from. */
  private finish (): void {
    this.publish({ isPlaying: false, isLoading: false })
    this.publishTime(0)
    this.suspendWhenIdle()
  }

  private advance (step: Step): boolean {
    const index = neighbour(this.queue, step, this.repeat)
    if (index === null)
      return false

    void this.open(index)
    return true
  }

  /** Change what is queued; nothing playing yet means it starts playing. */
  private requeue (change: (queue: PlayQueue) => PlayQueue, tracks: readonly Track[]): void {
    if (!this.state.currentTrack) {
      this.playQueue(tracks)
      return
    }
    this.setQueue(change(this.queue))
  }

  dispose (): void {
    clearTimeout(this.handoverTimer)
    clearTimeout(this.suspendTimer)
    this.sleepTimer.cancel()
    for (const release of this.teardown)
      release()
    this.active.release()
    this.standby.release()
    this.chain?.dispose()
    void this.context?.close()
    this.stateListeners.clear()
    this.timeListeners.clear()
    this.seekListeners.clear()
    this.heardListeners.clear()
  }
}
