/**
 * Stand-ins for the two browser APIs playback is built on, neither of which
 * jsdom has: a media element that goes where it is told, and an audio graph
 * whose nodes can be inspected.
 */
import { vi } from 'vitest'


/** Every element made since the last {@link resetFakeAudio}, oldest first. */
export const audioElements: FakeAudio[] = []

/** Every context made since the last {@link resetFakeAudio}. */
export const audioContexts: FakeAudioContext[] = []

interface FakeGain {
  readonly gain:    ReturnType<typeof fakeParam>
  readonly connect: ReturnType<typeof vi.fn>
}

export class FakeAudio extends EventTarget {
  src = ''
  preload = ''
  crossOrigin = ''
  currentTime = 0
  duration = NaN
  readyState = 0
  loop = false
  playbackRate = 1
  defaultPlaybackRate = 1
  paused = true
  ended = false

  /** Set to make the next `play()` fail with it. */
  refusal: Error | null = null

  readonly play = vi.fn(async () => {
    if (this.refusal)
      throw this.refusal

    this.paused = false
    this.ended  = false
    this.fire('playing')
  })

  readonly pause = vi.fn(() => {
    if (this.paused)
      return

    this.paused = true
    this.fire('pause')
  })

  readonly load = vi.fn(() => {
    this.readyState  = 0
    this.duration    = NaN
    this.currentTime = 0
  })

  constructor () {
    super()
    audioElements.push(this)
  }

  removeAttribute (name: string): void {
    if (name === 'src')
      this.src = ''
  }

  fire (type: string): void {
    this.dispatchEvent(new Event(type))
  }

  /** Buffered, with a known length: what a browser reports shortly after `src`. */
  become (duration: number): void {
    this.duration   = duration
    this.readyState = 4
    for (const type of [ 'loadedmetadata', 'durationchange', 'canplay' ])
      this.fire(type)
  }

  /** Let the clock reach `time`. */
  reach (time: number): void {
    this.currentTime = time
    this.fire('timeupdate')
  }

  finish (): void {
    this.currentTime = this.duration
    this.ended       = true
    this.paused      = true
    this.fire('pause')
    this.fire('ended')
  }
}

export class FakeAudioContext {
  state = 'running'
  readonly currentTime = 0
  readonly sampleRate = 44_100
  readonly baseLatency = 0.01
  readonly destination = {}
  readonly gains: FakeGain[] = []
  sinkId:         string

  readonly resume = vi.fn(async () => {
    this.state = 'running'
  })

  readonly suspend = vi.fn(async () => {
    this.state = 'suspended'
  })

  readonly close = vi.fn(async () => {
    this.state = 'closed'
  })

  constructor ({ sinkId = '' }: AudioContextOptions = {}) {
    this.sinkId = sinkId
    audioContexts.push(this)
  }

  private node<Extra extends object> (extra: Extra) {
    return { context: this, connect: vi.fn(), disconnect: vi.fn(), ...extra }
  }

  async setSinkId (deviceId: string): Promise<void> {
    this.sinkId = deviceId
  }

  createGain (): FakeGain {
    const node = this.node({ gain: fakeParam(1) })
    this.gains.push(node)
    return node
  }

  createAnalyser () {
    return this.node({ fftSize: 256, frequencyBinCount: 128, getByteFrequencyData: vi.fn() })
  }

  createMediaElementSource () {
    return this.node({})
  }

  createBiquadFilter () {
    return this.node({ type: 'peaking', frequency: fakeParam(), Q: fakeParam(), gain: fakeParam() })
  }

  createDynamicsCompressor () {
    return this.node({
      threshold: fakeParam(),
      knee:      fakeParam(),
      ratio:     fakeParam(),
      attack:    fakeParam(),
      release:   fakeParam(),
      reduction: 0,
    })
  }
}

/** Fresh every time: sixteen filters sharing one `gain` would hide a mix-up. */
function fakeParam (value = 0) {
  return {
    value,
    setTargetAtTime:         vi.fn(),
    setValueAtTime:          vi.fn(),
    linearRampToValueAtTime: vi.fn(),
    cancelScheduledValues:   vi.fn(),
  }
}

export function resetFakeAudio (): void {
  audioElements.length = 0
  audioContexts.length = 0
}
