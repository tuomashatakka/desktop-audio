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

/** Sharper than this is wasted on a wireframe. */
const MAX_PIXEL_RATIO = 2

/** Slices past this share of the way to the front are out of focus, more so the closer. */
const FOCUS_DEPTH = 0.38

/** How strong a line is at the back, a little over half-way, and at the front. */
const FADE = { back: 1, middle: 0.55, front: 0.08, middleAt: 0.55 } as const

export const FrequencyMatrix = memo(Matrix)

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

/** Age is all that dims a line: the newest is at full strength, the oldest all but gone. */
function strengthAt (depth: number): number {
  const { back, middle, front, middleAt } = FADE

  return depth < middleAt
    ? back + (middle - back) * depth / middleAt
    : middle + (front - middle) * (depth - middleAt) / (1 - middleAt)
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

function paint (context: CanvasRenderingContext2D, waterfall: Waterfall, color: string): void {
  const at = (age: number, band: number) =>
    project(age, band, waterfall.level(age, band))

  context.lineJoin    = 'round'
  context.lineCap     = 'round'
  context.strokeStyle = color

  // The lines along time only tie the slices together, so they sit further back.
  context.lineWidth   = 1
  context.globalAlpha = 0.14
  context.beginPath()
  for (let band = 0; band < BANDS; band++)
    trace(context, HISTORY, age =>
      at(age, band))
  context.stroke()

  for (let age = HISTORY - 1; age >= 0; age--) {
    const depth    = age / HISTORY
    const softness = Math.max(0, depth - FOCUS_DEPTH) / (1 - FOCUS_DEPTH)

    // Out of focus is wider and fainter. A real blur would look all but the
    // same and cost more than everything else on the page put together.
    context.lineWidth   = 1.6 + softness * 3
    context.globalAlpha = strengthAt(depth) / (1 + softness)
    context.beginPath()
    trace(context, BANDS, band =>
      at(age, band))
    context.stroke()
  }
}

/** Everything one analyser needs to be drawn, and what it last looked like. */
function createScope (analyzer: AnalyserNode) {
  const { fftSize, frequencyBinCount, context: { sampleRate }} = analyzer

  return {
    bins:      new Uint8Array(frequencyBinCount),
    waterfall: new Waterfall(sampleRate / fftSize, frequencyBinCount),
    labels:    new PeakLabels(sampleRate, fftSize),
    color:     null as string | null,
    slicedAt:  -Infinity,
    refreshed: -Infinity,
  }
}

/**
 * The spectrum as a wireframe that comes towards one, with the dominant partials named
 * over the ridges they are.
 *
 * Drawn on a canvas by a frame loop, and rendered by React once, so that it costs next to
 * nothing.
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
      scope.color     = canvas && getComputedStyle(canvas).color
      if (showNotes)
        setPeaks(scope.labels.update(scope.bins, now, band =>
          scope.waterfall.level(0, band)))
    }

    if (canvas && context && scope.color) {
      fit(canvas, context)
      paint(context, scope.waterfall, scope.color)
    }

    return !prefersReducedMotion() && (isPlaying || !scope.waterfall.quiet)
  }, isPlaying)

  return <section
    className='frequency-matrix'
    data-open={ open || undefined }
    aria-label='Frequency spectrum'
    aria-hidden={ open ? undefined : true }>
    <canvas ref={ canvasRef } />

    {/* A term and its value: the note, and the frequency it was read from. There to be
        read, but never read out: they change several times a second. */}
    <dl className='matrix-peaks'>
      {open && showNotes && peaks.map(({ note, hz, x, y, lane, fade }) =>
        <div
          key={ note }
          className='matrix-peak'
          /* eslint-disable-next-line react-strict/no-style-prop -- Position and age are measured data, not a stylesheet's decision. */
          style={{
            'left':        `${(x / VIEW_W * 100).toFixed(2)}%`,
            'top':         `${(y / VIEW_H * 100).toFixed(2)}%`,
            '--lane':      lane,
            '--peak-fade': fade.toFixed(3),
          } as CSSProperties}>
          <dt>{note}</dt>
          <dd>{hz}</dd>
        </div>
      )}
    </dl>
  </section>
}
