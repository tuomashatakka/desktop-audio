/**
 * The playback engine: two decks, a queue, and the audio graph behind them.
 *
 *     deck A ─ trim ─ fader ─┐
 *                            ├─ DSP chain ─ analyser ─ volume ─ dimmer ─ speakers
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
import { DEFAULT_DSP } from '../dspChain'
import type { DspSettings, DynamicsModule } from '../dspChain'
import { isNamed } from '../../utils/errors'
import { noop } from '../../utils/noop'
import { createSignal } from '../../utils/signal'
import type { Track } from '../types'
import type { Bookmarks } from './bookmarks'
import { Deck } from './deck'
import { reasonFor } from './failure'
import { createGraph } from './graph'
import type { PlaybackGraph } from './graph'
import {
  createQueue, currentOf, heirOf, idsOf, EMPTY_QUEUE, neighbour,
  withAppended, withMoved, withNext, withoutTracks, withShuffle,
} from './queue'
import type { PlayQueue, RepeatMode, Step } from './queue'
import { Listening } from './listening'
import { FADE_S, isPast, secondsLeft, SleepTimer } from './sleep'
import type { SleepAfter } from './sleep'
import { wakeSoundDevice } from './sound-device'
import { INITIAL_STATE } from './state'
import type { Loop, PlaybackSession, PlaybackState } from './state'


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

interface EngineOptions {
  readonly openMedia: (trackId: string) => Promise<MediaHandle>

  /** Told about a track that would not play, before it is skipped. */
  readonly onFailure?: (track: Track, reason: string) => void

  /** Told when it stops trying, after several of those in a row. */
  readonly onGiveUp?: (failures: number) => void

  /** Where long tracks were left, and who to tell when one goes on from there. */
  readonly bookmarks?: Bookmarks
  readonly onCarryOn?: (track: Track, position: number) => void
}

type Listener = () => void

export class PlaybackEngine {
  private state: PlaybackState = INITIAL_STATE
  private time = 0
  private queue: PlayQueue = EMPTY_QUEUE

  /** Decibels that even each measured track out with the rest. */
  private readonly gains = new Map<string, number>()
  private evenVolume = false

  private readonly levelOf = (trackId: string): number =>
    this.evenVolume ? 10 ** ((this.gains.get(trackId) ?? 0) / 20) : 1

  private active = new Deck(this.levelOf)
  private standby = new Deck(this.levelOf)

  private graph: PlaybackGraph | null = null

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

  /** What the time is of. The current track may be the next one already, for a moment. */
  private underway: Track | null = null

  /** Where in it playing began. */
  private begunAt = 0

  private readonly sleepTimer = new SleepTimer({
    onFade: seconds => {
      if (this.state.isPlaying)
        this.graph?.dimmer.fade(seconds)
    },
    onDue: () =>
      this.fallAsleep(),
  })

  /** Tracks in a row that would not play; stops a dead queue from spinning. */
  private failures = 0

  private readonly changed = createSignal()
  private readonly passed = createSignal()
  private readonly jumped = createSignal()
  private readonly heard = createSignal<[ track: Track ]>()
  private readonly teardown: Listener[]

  readonly subscribe = this.changed.subscribe
  readonly subscribeTime = this.passed.subscribe

  /** Only jumps, not the ordinary passage of time. */
  readonly subscribeSeek = this.jumped.subscribe

  /** Told of a track once enough of it was heard to say that it was listened to. */
  readonly subscribeHeard = this.heard.subscribe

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
    this.active.pause()
    // Mid-crossfade there are two of them sounding.
    this.standby.pause()

    // Said now rather than with the element's next event, or the position shown
    // hops a moment after everything else has come to a stop.
    if (!this.state.isLoading)
      this.publishTime(this.active.position)
    this.publish({ isPlaying: false })
    this.suspendWhenIdle()
  }

  readonly resume = (): void => {
    // Stopped, and there may be something queued still.
    if (!this.state.currentTrack) {
      this.next()
      return
    }

    // Nothing on the deck means it failed, or was restored from last time.
    if (this.active.trackId === null) {
      void this.open(this.queue.index)
      return
    }

    this.openGraph()
    this.mindSleep()
    this.publish({ isPlaying: true })
    void this.start()
  }

  readonly toggle = (): void =>
    this.state.isPlaying ? this.pause() : this.resume()

  readonly stop = (): void => {
    this.leaveTrack()
    this.endWithTrack()
    clearTimeout(this.handoverTimer)
    this.active.leave()
    this.standby.leave()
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
    this.begunAt = 0
    this.listening.jumpTo(target)
    this.publishTime(target)
    this.jumped.emit()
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
    this.retime()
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
    // It may have been fading already.
    this.graph?.dimmer.raise()
    this.retime()
  }

  readonly next = (): void => {
    this.failures = 0
    this.advance(1)
  }

  readonly previous = (): void => {
    this.failures = 0
    // What went on from the middle has only just begun, however far in it is.
    if (this.time > this.begunAt + RESTART_AFTER_S || !this.advance(-1))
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
    const isGone  = current !== undefined && doomed.has(current)
    const heir    = isGone ? heirOf(this.queue, doomed, this.repeat) : null

    this.setQueue(withoutTracks(this.queue, doomed))
    if (!isGone)
      return

    // The current track went with them: carry on with what came after it, or be about to.
    const index = this.queue.tracks.findIndex(track =>
      track.id === heir)
    if (index < 0)
      this.stop()
    else if (this.state.isPlaying)
      void this.open(index)
    else
      this.cue(index)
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
    if (!this.graph && await wakeSoundDevice(this.outputId) && !this.graph)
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
    const track = tracks[index]
    if (!track)
      return

    // Something has been started since. All there is to keep then is where one was.
    if (this.state.currentTrack) {
      this.options.bookmarks?.leave(track, position)
      return
    }

    this.setQueue(createQueue(tracks, index, this.shuffle))
    this.cue(this.queue.index, position)
  }

  readonly setRepeat = (repeat: RepeatMode): void => {
    this.repeat = repeat
    this.retime()
    this.publish({})
  }

  readonly setShuffle = (shuffle: boolean): void => {
    this.shuffle = shuffle
    this.queue   = withShuffle(this.queue, shuffle)
    this.publish({})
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
    this.graph?.volume.gain.setTargetAtTime(this.level, this.graph.context.currentTime, VOLUME_RAMP_S)
  }

  /** Play through this device. One that is not there leaves it with the system's own. */
  readonly setOutput = (deviceId: string): void => {
    if (this.outputId === deviceId)
      return

    this.outputId = deviceId
    this.graph?.context.setSinkId(deviceId).catch(noop)
  }

  readonly setDsp = (dsp: DspSettings): void => {
    this.dsp = dsp
    this.graph?.chain.apply(dsp)
  }

  /** Gain reduction one dynamics module is applying right now, in dB (≤ 0). */
  readonly reductionOf = (module: DynamicsModule): number =>
    this.graph?.chain.reductionOf(module) ?? 0

  constructor (private readonly options: EngineOptions) {
    this.teardown = [ this.active, this.standby ].map(deck =>
      this.listenTo(deck))
  }

  private publish (change: Partial<PlaybackState>): void {
    this.state = { ...this.state, ...change, upcoming: this.nextTrack() }
    this.changed.emit()
  }

  private publishTime (time: number): void {
    this.time = time
    this.passed.emit()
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
    const graph       = this.graph ?? this.buildGraph()
    const { context } = graph
    if (graph !== this.graph) {
      this.graph = graph
      this.publish({ analyzer: graph.analyzer })
    }

    clearTimeout(this.suspendTimer)
    if (context.state === 'suspended')
      void context.resume()
    return context
  }

  private buildGraph (): PlaybackGraph {
    const graph = createGraph({ deviceId: this.outputId, dsp: this.dsp, level: this.level })

    for (const deck of [ this.active, this.standby ])
      deck.connect(graph.context, graph.chain.input)
    return graph
  }

  /** A running graph keeps the sound card open and a core awake, for silence. */
  private suspendWhenIdle (): void {
    clearTimeout(this.suspendTimer)
    this.suspendTimer = setTimeout(() => {
      if (!this.state.isPlaying)
        void this.graph?.context.suspend()
    }, SUSPEND_AFTER_MS)
  }

  /** Loudness is roughly the square of amplitude, so the slider is squared. */
  private get level (): number {
    return this.volume ** 2
  }

  private get repeatsTrack (): boolean {
    return this.repeat === 'one' && this.state.sleep?.after !== 'track'
  }

  /** The track is over: come to an end with it, if that is what was asked for. */
  private endWithTrack (): boolean {
    if (this.state.sleep?.after !== 'track')
      return false

    this.finish()
    this.setSleep(null)
    return true
  }

  /**
   * Playing begins, or goes on. Whoever asks for that after it was to stop is up; shortly
   * before, there is less left to fade away in than there would have been.
   */
  private mindSleep (): void {
    const { isPlaying, sleep } = this.state
    if (isPlaying)
      return

    if (isPast(sleep))
      this.setSleep(null)
    else if (secondsLeft(sleep) < FADE_S)
      this.graph?.dimmer.fade(secondsLeft(sleep))
  }

  private fallAsleep (): void {
    const { isPlaying } = this.state
    if (isPlaying)
      this.pause()
    this.sleepTimer.cancel()
    this.publish({ sleep: null })

    // The clock a hush goes by may be standing still, for it to be heard once it does not.
    if (isPlaying)
      this.graph?.dimmer.hush()
    else
      this.graph?.dimmer.raise()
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
        // Told to stop since, which it has yet to do.
        if (deck.isEnding)
          return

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
        const { isPlaying, loop } = this.state
        if (!isPlaying)
          return

        if (loop && loop.end !== null) {
          this.seek(loop.start)
          void this.start()
        }
        else if (!this.endWithTrack() && !this.handOver(0) && !this.advance(1))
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
    // Letting go of a file has its element report that it is back at the beginning.
    if (this.active.trackId === null)
      return

    const { audio, position }   = this.active
    const { loop, rate, sleep } = this.state

    // It stops a moment after it was told to, and jumps are announced as they are asked for.
    // Nor is looking for a place in a track a reason to go on to the next one.
    if (!this.state.isPlaying)
      return
    this.publishTime(position)

    // The clock timers go by stands still while the computer is asleep.
    if (isPast(sleep)) {
      this.fallAsleep()
      return
    }
    this.noteHeard()
    clearTimeout(this.handoverTimer)

    if (loop && loop.end !== null) {
      this.whenDue((loop.end - position) / rate - this.active.lead, () =>
        this.seek(loop.start))
      return
    }

    const remaining = (audio.duration - position) / rate
    if (!Number.isFinite(remaining) || audio.loop || sleep?.after === 'track')
      return

    const fade = this.fadeOf(audio.duration) / rate
    if (remaining < Math.max(PRELOAD_AHEAD_S, fade * 2))
      this.prepareNext()

    if (fade > 0 && remaining <= fade)
      this.handOver(remaining)
    else
      this.whenDue(remaining, () =>
        this.handOver(0))
  }

  /**
   * How much of the end of a track the next one is laid over. No more than a share of either:
   * one that is still coming up when it is its turn to go was never there.
   */
  private fadeOf (duration: number): number {
    const next = this.nextTrack()?.duration || duration
    return Math.min(this.crossfade * this.state.rate, Math.min(duration, next) * MAX_FADE_SHARE)
  }

  private noteHeard (): void {
    const { currentTrack }    = this.state
    const { audio, position } = this.active

    if (currentTrack && this.listening.reach(position, audio.duration))
      this.heard.emit(currentTrack)
  }

  /** Ticks come too far apart to land on a moment; the last stretch is timed. */
  private whenDue (seconds: number, action: Listener): void {
    if (seconds < HANDOVER_WINDOW_S && this.state.isPlaying)
      this.handoverTimer = setTimeout(action, Math.max(0, seconds) * 1000)
  }

  /** For whenever what happens at the end of the track is not what it was, or not when. */
  private retime (): void {
    this.active.audio.loop = this.repeatsTrack
    clearTimeout(this.handoverTimer)
    if (this.state.isPlaying)
      this.tick()
  }

  private nextTrack (): Track | null {
    const index = neighbour(this.queue, 1, this.repeat)
    return index === null ? null : this.queue.tracks[index] ?? null
  }

  /** Open whatever comes next on the idle deck. Safe to call on every tick. */
  private prepareNext (): void {
    const next = this.nextTrack()

    // A queue of one on repeat is already on the active deck.
    if (!next || next.id === this.active.trackId)
      return

    // One of two, still there from its last turn: at the end of it, or half faded away.
    if (next.id === this.standby.trackId) {
      if (this.standby.audio.paused)
        this.standby.rewindTo(this.options.bookmarks?.placeIn(next) ?? 0)
      return
    }

    // Not idle yet: what it held is still fading out, and stops when that is done.
    if (!this.standby.audio.paused)
      return

    this.standby.load(next.id, this.options.openMedia).catch(() => {
      // Left for the real load to report, if playback ever gets there.
      this.standby.release()
    })
  }

  /** Have the decks change places. @returns The one whose turn it was. */
  private swapDecks (): Deck {
    const outgoing = this.active
    this.active    = this.standby
    this.standby   = outgoing
    // Its turn is over once it ends, whatever is repeated from here on.
    outgoing.audio.loop = false
    return outgoing
  }

  /** Make the prepared deck the playing one. `false` if none was prepared. */
  private handOver (fadeSeconds: number): boolean {
    clearTimeout(this.handoverTimer)

    const next = this.nextTrack()
    if (!next || this.standby.trackId !== next.id || !this.standby.ready)
      return false

    const outgoing = this.swapDecks()

    // The outgoing track is left to play out its last milliseconds, or fade.
    if (fadeSeconds > 0) {
      this.active.ramp(0, 1, fadeSeconds)
      outgoing.ramp(1, 0, fadeSeconds)
    }
    else
      this.active.setLevel(1)

    const place = this.enter(this.queue.tracks.indexOf(next), next)
    this.active.rewindTo(place)
    this.publish({ duration: Number.isFinite(this.active.audio.duration) ? this.active.audio.duration : next.duration })
    void this.start()
    return true
  }

  private leaveTrack (): void {
    if (this.underway)
      this.options.bookmarks?.leave(this.underway, this.time)
    this.underway = null
  }

  /**
   * Record a track of the queue as the current one, for the queue and the history.
   *
   * @returns Where in it to start: at the beginning, unless it is long and was left.
   */
  private enter (index: number, track: Track): number {
    this.leaveTrack()

    const place   = this.options.bookmarks?.placeIn(track) ?? 0
    this.queue    = { ...this.queue, index }
    this.underway = track
    this.begunAt  = place
    this.listening.resume(place, track.duration)
    this.publishTime(place)
    this.publish({
      currentTrack: track,
      queueIndex:   index,
      queue:        this.queue.tracks,
      duration:     track.duration,
      loop:         null,
      history:      [ track, ...this.state.history.filter(played =>
        played.id !== track.id) ].slice(0, MAX_HISTORY),
    })
    if (place > 0)
      this.options.onCarryOn?.(track, place)
    return place
  }

  /** Have a track of the queue be the current one, for whenever somebody presses play. */
  private cue (index: number, position?: number): void {
    const track = this.queue.tracks[index]
    if (!track)
      return

    this.leaveTrack()
    this.standby.release()

    const place   = position ?? this.options.bookmarks?.placeIn(track) ?? 0
    this.queue    = { ...this.queue, index }
    this.underway = track
    this.begunAt  = place
    this.listening.resume(place, track.duration)
    this.publishTime(place)
    this.publish({ queueIndex: index, currentTrack: track, duration: track.duration, isLoading: false, loop: null })

    this.active.load(track.id, this.options.openMedia, place)
      .catch(() =>
        this.active.release())
  }

  /** Load and start one track of the queue from cold. */
  private async open (index: number): Promise<void> {
    const track = this.queue.tracks[index]
    if (!track)
      return

    clearTimeout(this.handoverTimer)
    this.openGraph()
    this.mindSleep()

    const place = this.enter(index, track)
    this.publish({ isPlaying: true, isLoading: true })

    // What was playing goes quiet on its deck while this opens on the other.
    this.swapDecks().leave()

    // Already waiting there, for "next" near the end of a track — unless it is still fading out.
    const { trackId, ready, audio } = this.active
    const isWaiting                 = trackId === track.id && ready && audio.paused
    this.active.setLevel(1)
    if (isWaiting)
      this.active.rewindTo(place)

    try {
      const isLoaded = isWaiting || await this.active.load(track.id, this.options.openMedia, place)
      // Pausing while a file is still opening has to stick.
      if (isLoaded && this.state.isPlaying)
        await this.start()
    }
    catch (error) {
      this.fail(error)
    }
  }

  private async start (): Promise<void> {
    this.active.audio.loop = this.repeatsTrack

    try {
      await this.active.play()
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
    // Not lost for not being there just now.
    this.leaveTrack()
    this.active.release()
    this.publish({ isPlaying: false, isLoading: false })

    this.failures++
    if (this.endWithTrack())
      return
    if (isPast(this.state.sleep)) {
      this.fallAsleep()
      return
    }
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

  /** Change what is queued; the first there is to be queued starts playing. */
  private requeue (change: (queue: PlayQueue) => PlayQueue, tracks: readonly Track[]): void {
    if (this.queue.tracks.length === 0) {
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
    this.graph?.chain.dispose()
    void this.graph?.context.close()
    for (const signal of [ this.changed, this.passed, this.jumped, this.heard ])
      signal.clear()
  }
}
