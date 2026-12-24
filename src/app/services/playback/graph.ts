/** Everything both decks play into, from the first effect to the speakers. */
import { createDspChain } from '../dspChain'
import type { DspChain, DspSettings } from '../dspChain'
import { Dimmer } from './dimmer'


/**
 * 4096 puts a bin at ~10.8 Hz (44.1 kHz), which is what lets the spectrum panel
 * name the note under a peak rather than guess at it.
 */
const FFT_SIZE = 4096

export interface PlaybackGraph {
  readonly context:  AudioContext
  readonly chain:    DspChain
  readonly analyzer: AnalyserNode
  readonly volume:   GainNode
  readonly dimmer:   Dimmer
}

interface GraphOptions {

  /** The device to play through; empty for whichever the system does. */
  readonly deviceId: string
  readonly dsp:      DspSettings

  /** What the volume starts at, as a gain. */
  readonly level: number
}

export function createGraph ({ deviceId, dsp, level }: GraphOptions): PlaybackGraph {
  // `playback` asks for the largest comfortable buffer. Nothing here is
  // played live, and a bigger one rides out whatever the machine is doing.
  const context  = new AudioContext({ latencyHint: 'playback', sinkId: deviceId })
  const chain    = createDspChain(context)
  const analyzer = context.createAnalyser()
  const volume   = context.createGain()
  const dimmer   = new Dimmer(context)

  analyzer.fftSize  = FFT_SIZE
  volume.gain.value = level

  chain.apply(dsp)
  chain.output.connect(analyzer)
  analyzer.connect(volume)
  volume.connect(dimmer.input)
  dimmer.input.connect(context.destination)

  return { context, chain, analyzer, volume, dimmer }
}
