import { memo, useMemo, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { useFrameLoop } from '../../hooks/useFrameLoop'
import { PeakLabels } from '../../services/peakLabels'
import type { PeakLabel } from '../../services/peakLabels'
import { BANDS, HISTORY, project, VIEW_H, VIEW_W, Waterfall } from '../../services/waterfall'
import { prefersReducedMotion } from '../../utils/motion'


/**
 * A slice is this long, whatever the display's refresh rate: a shade under a
 * frame at 60 Hz, so that one still gets a slice every frame and a 120 Hz
 * display does not run the waterfall at double speed.
 */
const SLICE_MS = 14

/**
 * Note names, and the colours read back from the stylesheet, refresh on their
 * own clock. Names flickering sixty times a second are unreadable.
 */
const SLOW_INTERVAL_MS = 160

/** Sharper than this is wasted on a wireframe behind the text. */
const MAX_PIXEL_RATIO = 2

/** Slices past this share of the way back are out of focus, more so with distance. */
const FOCUS_DEPTH = 0.6

export const FrequencyMatrix = memo(Matrix)

/** What the stylesheet has to say about the picture. */
interface Look {
  readonly color:     string
  readonly wallpaper: number
}

interface FrequencyMatrixProps {
  readonly analyzer: AnalyserNode | null

  /** Whether the view it belongs to is showing. It stays mounted, for its fade. */
  readonly open: boolean

  /** Whether that view is on screen at all. Nothing is drawn while it is not. */
  readonly live?: boolean

  /** While nothing plays, the picture settles and then rests. */
  readonly isPlaying?: boolean

  /** Name the loudest partials. Off, the search for them does not run at all. */
  readonly showNotes?: boolean
}

function lookOf (canvas: HTMLCanvasElement): Look {
  const style = getComputedStyle(canvas)
  return { color: style.color, wallpaper: Number(style.getPropertyValue('--matrix-wallpaper')) || 1 }
}

/** Size the canvas to its box and map the view onto it, centred and to scale. */
function fit (canvas: HTMLCanvasElement, context: CanvasRenderingContext2D): void {
  const ratio  = Math.min(devicePixelRatio, MAX_PIXEL_RATIO)
  const width  = Math.round(canvas.clientWidth * ratio)
  const height = Math.round(canvas.clientHeight * ratio)

  if (canvas.width !== width || canvas.height !== height) {
    canvas.width  = width
    canvas.height = height
  }

  const scale = Math.min(width / VIEW_W, height / VIEW_H)
  context.setTransform(1, 0, 0, 1, 0, 0)
  context.clearRect(0, 0, width, height)
  context.setTransform(scale, 0, 0, scale, (width - VIEW_W * scale) / 2, (height - VIEW_H * scale) / 2)
}

/** Add one line to the current path, a point per step. */
function trace (context: CanvasRenderingContext2D, steps: number, at: (step: number) => { x: number; y: number }): void {
  for (let step = 0; step < steps; step++) {
    const { x, y } = at(step)
    if (step === 0)
      context.moveTo(x, y)
    else
      context.lineTo(x, y)
  }
}

/**
 * Oldest first, so near slices paint over far ones and the newest over them
 * all. Everything behind that one is wallpaper; it alone reads as live.
 */
function paint (context: CanvasRenderingContext2D, waterfall: Waterfall, { color, wallpaper }: Look): void {
  const slice = (age: number) =>
    trace(context, BANDS, band =>
      project(age, band, waterfall.level(age, band)))

  context.lineJoin    = 'round'
  context.lineCap     = 'round'
  context.strokeStyle = color
  context.fillStyle   = color

  for (let age = HISTORY - 1; age > 0; age--) {
    const depth    = age / HISTORY
    const softness = Math.max(0, depth - FOCUS_DEPTH) / (1 - FOCUS_DEPTH)

    // Out of focus is wider and fainter. A real blur would look all but the
    // same and cost more than everything else on the page put together.
    context.lineWidth   = 1.6 + softness * 4
    context.globalAlpha = wallpaper * (1 - depth) ** 1.5 / (1 + softness * 2)
    context.beginPath()
    slice(age)
    context.stroke()
  }

  // The lines along time only tie the slices together, so they sit further back.
  context.lineWidth   = 1
  context.globalAlpha = 0.14 * wallpaper
  context.beginPath()
  for (let band = 0; band < BANDS; band++)
    trace(context, HISTORY, age =>
      project(age, band, waterfall.level(age, band)))
  context.stroke()

  // The newest slice, closed along its baseline so that it can carry a fill —
  // the same drawing as the equaliser's, because it is the same reading.
  context.beginPath()
  slice(0)

  const [ left, right ] = [ project(0, 0, 0), project(0, BANDS - 1, 0) ]
  context.lineTo(right.x, right.y)
  context.lineTo(left.x, left.y)
  context.closePath()
  context.globalAlpha = 0.2
  context.fill()
  context.globalAlpha = 1
  context.lineWidth   = 2
  context.stroke()
}

/** Everything one analyser needs to be drawn, and what it last looked like. */
function createScope (analyzer: AnalyserNode) {
  const { fftSize, frequencyBinCount, context: { sampleRate }} = analyzer

  return {
    bins:      new Uint8Array(frequencyBinCount),
    waterfall: new Waterfall(sampleRate / fftSize, frequencyBinCount),
    labels:    new PeakLabels(sampleRate, fftSize),
    look:      null as Look | null,
    slicedAt:  -Infinity,
    refreshed: -Infinity,
  }
}

/**
 * The spectrum as a receding wireframe, with the dominant partials named.
 *
 * Drawn on a canvas by a frame loop, and rendered by React once. The harmony
 * readout is what the analysis view is *for*; this is the backdrop it is read
 * against, so it has to cost next to nothing.
 */
function Matrix ({ analyzer, open, live = true, isPlaying = false, showNotes = false }: FrequencyMatrixProps) {
  const canvasRef           = useRef<HTMLCanvasElement>(null)
  const [ peaks, setPeaks ] = useState<readonly PeakLabel[]>([])
  const scope               = useMemo(() =>
    analyzer && createScope(analyzer), [ analyzer ])

  useFrameLoop(open && live, now => {
    const canvas  = canvasRef.current
    const context = canvas?.getContext('2d')

    if (!scope || !analyzer)
      return false

    if (now - scope.slicedAt < SLICE_MS)
      return true

    analyzer.getByteFrequencyData(scope.bins)
    scope.waterfall.push(scope.bins)
    scope.slicedAt = now

    if (now - scope.refreshed >= SLOW_INTERVAL_MS) {
      scope.refreshed = now
      scope.look      = canvas && lookOf(canvas)
      if (showNotes)
        setPeaks(scope.labels.update(scope.bins, now))
    }

    if (canvas && context && scope.look) {
      fit(canvas, context)
      paint(context, scope.waterfall, scope.look)
    }

    return !prefersReducedMotion() && (isPlaying || !scope.waterfall.quiet)
  }, isPlaying)

  return <section
    className='frequency-matrix'
    data-open={ open || undefined }
    aria-label='Frequency spectrum'
    aria-hidden={ open ? undefined : true }>
    <canvas ref={ canvasRef } />

    {/* A term and its value: the note, and the frequency it was read from. */}
    <dl className='matrix-peaks' aria-live='polite' aria-atomic='true'>
      {open && showNotes && peaks.map(({ note, hz, x, fade }) =>
        <div
          key={ note }
          className='matrix-peak'
          /* eslint-disable-next-line react-strict/no-style-prop -- Position and age are measured data, not a stylesheet's decision. */
          style={{
            'left':        `${(x / VIEW_W * 100).toFixed(2)}%`,
            '--peak-fade': fade.toFixed(3),
          } as CSSProperties}>
          <dt>{note}</dt>
          <dd>{hz}</dd>
        </div>
      )}
    </dl>
  </section>
}
