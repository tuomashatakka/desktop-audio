/* eslint-disable react-strict/no-style-prop -- Where things stand on the graph is measured
   data, shared with the curve they belong to. */
/**
 * The equaliser, drawn as one line over the output spectrum.
 *
 * Sixteen faders described the bands; this describes the *result*. The curve is
 * the cascade's real magnitude response (see `eqResponse`), and the filled
 * shape under it is what the chain is putting out right now — the analyser sits
 * downstream of the EQ, so lifting a band lifts the spectrum under the bump you
 * just drew, in the same picture.
 *
 * Both share one logarithmic frequency axis, because pitch is logarithmic: on a
 * linear axis every band below 2 kHz — thirteen of the sixteen — would be
 * crushed into the leftmost tenth.
 *
 * Pointer editing draws on the curve directly. The sixteen native range inputs
 * are still here, clipped rather than removed: they are what keyboard and
 * screen-reader users operate, and they are the reason this is a control and
 * not a picture.
 *
 * The band the pointer presses on is the band the drag edits, and the
 * secondary button steps that choice to the next band without touching a gain
 * (Shift for the previous one). Both buttons therefore move the focus; only one
 * of them writes. Without that, a drag re-picked the nearest band on every
 * move and smeared one gesture across half the spectrum.
 *
 * What stands around them is not clipped: each is a handle on the curve, at the
 * height that is set, and the one that is picked or pointed at says what it is.
 * Behind it all is graph paper, with the pitches and decibels it is ruled in.
 */
import { useMemo, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { DSP_RANGES, EQ_BANDS } from '../../contexts'
import { useFrameLoop } from '../../hooks/useFrameLoop'
import { settledAt } from '../../services/eqBands'
import { HALF, MAX_HZ, MIN_HZ, SCALE, VIEW_H, VIEW_W, clamp, gainY, xOf } from '../../services/eqGraph'
import { axisFrequency, eqResponseDb, filterGainsFor } from '../../services/eqResponse'
import { SpectrumLine } from '../../services/spectrumLine'
import { smoothPath } from '../../utils/curve'
import { EqGrid, EqScales, placeOf } from './EqGrid'


/** Points along the curve. Enough to keep a 12 dB peak smooth, cheap to sum. */
const SAMPLES = 192

/** Log-spaced sample frequencies, and their x, computed once for the module. */
const SAMPLE_HZ = Array.from({ length: SAMPLES }, (_, i) =>
  axisFrequency(i / (SAMPLES - 1), MIN_HZ, MAX_HZ))

const SAMPLE_X = SAMPLE_HZ.map(xOf)

/** Where the bands are on the same axis, so that a pointer lands where it looks like it does. */
const BAND_HZ = EQ_BANDS.map(settledAt)

const BAND_X = BAND_HZ.map(xOf)

interface EqCurveProps {
  readonly gains:    readonly number[]
  readonly enabled:  boolean
  readonly analyzer: AnalyserNode | null
  readonly onGain:   (index: number, gain: number) => void
}

const hertz = ({ label }: typeof EQ_BANDS[number]): string =>
  label.endsWith('k') ? `${label.slice(0, -1)} kHz` : `${label} Hz`

/** The band whose centre is nearest this x. */
function bandAtX (x: number): number {
  let nearest = 0

  for (let i = 1; i < BAND_X.length; i++)
    if (Math.abs((BAND_X[i] ?? 0) - x) < Math.abs((BAND_X[nearest] ?? 0) - x))
      nearest = i

  return nearest
}

export function EqCurve ({ gains, enabled, analyzer, onGain }: EqCurveProps) {
  const svgRef      = useRef<SVGSVGElement>(null)
  const spectrumRef = useRef<SVGPathElement>(null)

  /**
   * Which band the pointer is nearest, or `null` when it is elsewhere.
   *
   * `bandAtX` has only sixteen possible answers, and the setter bails out when
   * the answer has not changed — so a drag across the whole curve re-renders
   * fifteen times, not once per pointer event.
   */
  const [ hovered, setHovered ] = useState<number | null>(null)

  /**
   * The band the pointer *picked*, as opposed to the one it is merely over.
   *
   * A drag used to re-run `bandAtX` on every move, so pulling sideways while
   * pushing a band up smeared the gain across every band it crossed. The press
   * chooses one band and the drag edits that one, which is how a fader behaves
   * and what makes a twelve-decibel bump land where it was aimed.
   *
   * It also survives the pointer leaving, which is what gives the ruler
   * something to keep showing — the frequency and the gain of the band you are
   * working on, rather than of whatever the mouse happens to be near.
   */
  const [ focused, setFocused ] = useState(0)

  /**
   * The curve is pure render — it only moves when a gain does.
   *
   * The device's own rate, not a nominal one: a 44.1 kHz output warps the top
   * band's response measurably against the 48 kHz default, and the top band is
   * a shelf that reaches all the way to Nyquist.
   */
  const { curve, heights } = useMemo(() => {
    const rate    = analyzer?.context.sampleRate
    const filters = filterGainsFor(gains, rate)

    return {
      curve:   smoothPath(SAMPLE_X, eqResponseDb(filters, SAMPLE_HZ, rate).map(gainY)),
      heights: eqResponseDb(filters, BAND_HZ, rate).map(gainY),
    }
  }, [ gains, analyzer ])

  const spectrum = useMemo(() => {
    if (!analyzer)
      return null

    const { fftSize, frequencyBinCount, context: { sampleRate }} = analyzer
    return {
      bins: new Uint8Array(frequencyBinCount),
      line: new SpectrumLine(SAMPLE_HZ, sampleRate / fftSize, frequencyBinCount),
    }
  }, [ analyzer ])

  useFrameLoop(spectrum !== null, () => {
    if (!analyzer || !spectrum)
      return

    analyzer.getByteFrequencyData(spectrum.bins)

    const levels = spectrum.line.read(spectrum.bins).map(level =>
      VIEW_H * (1 - level))
    spectrumRef.current?.setAttribute('d', `${smoothPath(SAMPLE_X, levels)}V${VIEW_H}H0Z`)
  })

  /** The band nearest this event's x, or `null` if the box has no width yet. */
  const bandAtEvent = (event: ReactPointerEvent<SVGSVGElement>): number | null => {
    const box = svgRef.current?.getBoundingClientRect()

    return box && box.width > 0
      ? bandAtX((event.clientX - box.left) / box.width * VIEW_W)
      : null
  }

  /** Sets `index`'s gain from the pointer's height. The band is given, not found. */
  const applyAt = (event: ReactPointerEvent<SVGSVGElement>, index: number) => {
    const box = svgRef.current?.getBoundingClientRect()
    if (!box || box.height === 0)
      return

    const y    = (event.clientY - box.top) / box.height
    const raw  = (HALF - y * VIEW_H) / SCALE * DSP_RANGES.eqGain.max
    const step = DSP_RANGES.eqGain.step

    onGain(index, clamp(Math.round(raw / step) * step, DSP_RANGES.eqGain.min, DSP_RANGES.eqGain.max))
  }

  /**
   * Both buttons move the focus; only the primary one edits.
   *
   * The primary button picks the band under the pointer and starts a drag on
   * it. The secondary button steps to the neighbouring band and changes
   * nothing — the low bands are two per cent of the axis apart down there, and
   * stepping is the only way to land on one of them reliably. Shift reverses
   * the direction, and both wrap, so sixteen presses is a full tour.
   */
  const onPointerDown = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (event.button === 2) {
      const step = event.shiftKey ? -1 : 1
      setFocused(index =>
        (index + step + EQ_BANDS.length) % EQ_BANDS.length)
      return
    }

    if (!enabled || event.button !== 0)
      return

    const index = bandAtEvent(event)
    if (index === null)
      return

    setFocused(index)
    event.currentTarget.setPointerCapture(event.pointerId)
    applyAt(event, index)
  }

  const onPointerMove = (event: ReactPointerEvent<SVGSVGElement>) => {
    const index = bandAtEvent(event)

    if (index !== null)
      setHovered(current =>
        current === index ? current : index)

    // The band the press chose, not the one the pointer has since wandered
    // over — see `focused`.
    if (enabled && event.currentTarget.hasPointerCapture(event.pointerId))
      applyAt(event, focused)
  }

  const onPointerLeave = () =>
    setHovered(null)

  return <div className='eq-curve' data-off={ enabled ? undefined : '' }>
    <svg
      ref={ svgRef }
      aria-hidden='true'
      viewBox={ `0 0 ${VIEW_W} ${VIEW_H}` }
      preserveAspectRatio='none'
      focusable='false'
      onContextMenu={ event =>
        event.preventDefault() }
      onPointerDown={ onPointerDown }
      onPointerMove={ onPointerMove }
      onPointerLeave={ onPointerLeave }>
      <EqGrid />
      <path ref={ spectrumRef } className='eq-spectrum' />
      <path className='eq-line' d={ curve } />
    </svg>

    <EqScales />

    {/*
      * The real controls, and the handles that name them.
      *
      * The inputs are clipped, never `display: none`, so they keep their place
      * in the tab order and their names in the accessibility tree — the same
      * arrangement `SegmentedControl` and `Rating` use for their radios. The
      * list around them is not clipped: each item sits on the curve, at its
      * own band centre.
      *
      * The `aria-label` names the input rather than letting the wrapping
      * `<label>` do it, for the reason `ParamControl` documents: the gain
      * readout beside it would otherwise become part of the accessible name
      * and change on every step of a drag.
      */}
    <ol className='eq-bands'>
      {EQ_BANDS.map((band, index) =>
        <li
          key={ band.hz }
          style={ placeOf(BAND_X[index] ?? 0, heights[index] ?? HALF) }
          data-below={ (heights[index] ?? HALF) < VIEW_H / 4 || undefined }
          data-focus={ focused === index || undefined }
          data-hover={ hovered === index || undefined }>
          <label>
            <span className='eq-band-hz'>{hertz(band)}</span>

            <b className='eq-band-gain' aria-hidden='true'>
              {(gains[index] ?? 0).toFixed(1)} dB
            </b>

            <input
              aria-label={ hertz(band) }
              aria-valuetext={ `${(gains[index] ?? 0).toFixed(1)} dB` }
              type='range'
              value={ gains[index] ?? 0 }
              min={ DSP_RANGES.eqGain.min }
              max={ DSP_RANGES.eqGain.max }
              step={ DSP_RANGES.eqGain.step }
              disabled={ !enabled }
              onChange={ event =>
                onGain(index, Number(event.target.value)) } />
          </label>
        </li>
      )}
    </ol>
  </div>
}
