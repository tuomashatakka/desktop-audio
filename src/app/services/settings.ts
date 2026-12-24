/**
 * Every persisted preference: its type, its default, and how a stored value is
 * made safe to use.
 *
 * Settings are read back from `localStorage`, so a value can be from a build
 * older than the current union, hand-edited, or corrupt. Most of them reach the
 * DOM directly — as a `data-*` attribute or a key into a font stack — so
 * {@link normalizeSettings} is the gate everything passes on the way in.
 */
import { normalizeCustomTheme } from '../utils/theme'
import type { CustomTheme } from '../utils/theme'
import { DEFAULT_DSP, normalizeDsp, normalizeEqGains } from './dspChain'
import type { DspSettings } from './dspChain'
import type { EqPreset } from './eqPresets'
import type { OutputDevice } from './playback/outputs'
import type { RepeatMode } from './playback/queue'


export const VOLUME_BOUNDS: Bounds = { min: 0, max: 1 }

/** 0 turns the wash off entirely. */
export const AMBIENT_BOUNDS: Bounds = { min: 0, max: 1 }

/** Multiplier on the root font size; every type token is relative to it. */
export const FONT_SCALE_BOUNDS: Bounds = { min: 0.8, max: 1.4 }

export const CROSSFADE_BOUNDS: Bounds = { min: 0, max: 12 }

const FALLBACK_STACK = 'system-ui, -apple-system, "Segoe UI", sans-serif'

/**
 * Font stacks per {@link UiFont}. `poppins` and `helvetica` are resolved from
 * the user's installed fonts — neither is bundled, so each falls back through
 * the same chain the system default uses rather than to a stand-in that looks
 * nothing like the request. Everything else names a face in
 * `src/app/styles/fonts.css`.
 */
export const UI_FONT_STACKS: Readonly<Record<UiFont, string>> = {
  'montserrat':    `"Montserrat", ${FALLBACK_STACK}`,
  'space-grotesk': `"Space Grotesk", "Montserrat", ${FALLBACK_STACK}`,
  'geist':         `"Geist", ${FALLBACK_STACK}`,
  'departure':     '"Departure Mono", "Geist Mono", ui-monospace, monospace',
  'poppins':       `"Poppins", "Montserrat", ${FALLBACK_STACK}`,
  'helvetica':     '"Helvetica Neue", Helvetica, Arial, system-ui, sans-serif',
  'system':        'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
}

export const UI_FONT_LABELS: Readonly<Record<UiFont, string>> = {
  'montserrat':    'Montserrat',
  'space-grotesk': 'Space Grotesk',
  'geist':         'Geist',
  'departure':     'Departure Mono',
  'poppins':       'Poppins',
  'helvetica':     'Helvetica',
  'system':        'System default',
}

/**
 * Mono stacks per {@link MonoFont}. These carry the numbers — bpm, hz, key,
 * DSP parameters — where a tabular, fixed-advance face is doing real work
 * rather than being a style choice.
 */
export const MONO_FONT_STACKS: Readonly<Record<MonoFont, string>> = {
  'geist-mono': '"Geist Mono", ui-monospace, "SF Mono", Menlo, monospace',
  'departure':  '"Departure Mono", "Geist Mono", ui-monospace, Menlo, monospace',
  'system':     'ui-monospace, "SF Mono", Menlo, Consolas, monospace',
}

export const MONO_FONT_LABELS: Readonly<Record<MonoFont, string>> = {
  'geist-mono': 'Geist Mono',
  'departure':  'Departure Mono',
  'system':     'System monospace',
}

export const UI_DENSITY_LABELS: Readonly<Record<UiDensity, string>> = {
  compact:     'Compact',
  comfortable: 'Comfortable',
}

export const CORNER_STYLE_LABELS: Readonly<Record<CornerStyle, string>> = {
  sharp: 'Sharp',
  soft:  'Soft',
}

export const ACCENT_SOURCE_LABELS: Readonly<Record<AccentSource, string>> = {
  artwork: 'From artwork',
  custom:  'Custom colour',
}

export const THEME_LABELS: Readonly<Record<Theme, string>> = {
  dark:   'Dark',
  light:  'Light',
  auto:   'Auto (follows OS)',
  custom: 'Custom',
}

export const REPEAT_LABELS: Readonly<Record<RepeatMode, string>> = {
  none: 'Repeat off',
  all:  'Repeat queue',
  one:  'Repeat track',
}

export const DEFAULT_SETTINGS: Settings = {
  libraryPaths:      [],
  theme:             'dark',
  customTheme:       null,
  volume:            0.8,
  muted:             false,
  repeatMode:        'none',
  shuffle:           false,
  crossfade:         0,
  openPlayerOnPlay:  true,
  writeTagsToFiles:  false,
  evenVolume:        false,
  output:            null,
  carryOn:           true,
  compactSize:       { width: 560, height: 240 },
  expandedSize:      { width: 1200, height: 800 },
  uiFont:            'montserrat',
  monoFont:          'geist-mono',
  fontScale:         1,
  accentSource:      'artwork',
  ambientStrength:   0.75,
  uiDensity:         'comfortable',
  cornerStyle:       'sharp',
  accentDark:        '#00e5d1',
  accentLight:       '#00a595',
  dsp:               DEFAULT_DSP,
  eqPresets:         [],
  miniOnTop:         false,
  showSubfolders:    true,
  showBeatMarkers:   false,
  showChordAnalysis: true,
  showKeyAnalysis:   true,
  showSpectrumNotes: false,
}

/** What each enumerated setting may be. */
const CHOICES = {
  theme:        Object.keys(THEME_LABELS),
  repeatMode:   Object.keys(REPEAT_LABELS),
  uiFont:       Object.keys(UI_FONT_LABELS),
  monoFont:     Object.keys(MONO_FONT_LABELS),
  accentSource: Object.keys(ACCENT_SOURCE_LABELS),
  uiDensity:    Object.keys(UI_DENSITY_LABELS),
  cornerStyle:  Object.keys(CORNER_STYLE_LABELS),
} as const satisfies Partial<Record<keyof Settings, readonly string[]>>

const BOUNDS = {
  volume:          VOLUME_BOUNDS,
  crossfade:       CROSSFADE_BOUNDS,
  fontScale:       FONT_SCALE_BOUNDS,
  ambientStrength: AMBIENT_BOUNDS,
} as const satisfies Partial<Record<KeysOf<number>, Bounds>>

/** What becomes of a value that is made of several; `undefined` where nothing does. */
const ACCEPT: Partial<Record<keyof Settings, (value: unknown) => unknown>> = {
  dsp: value =>
    normalizeDsp(value as DspSettings | undefined),
  eqPresets: value =>
    Array.isArray(value)
      ? value.flatMap((preset: Partial<EqPreset> | null) =>
        preset?.name && typeof preset.name === 'string' && Array.isArray(preset.gains)
          ? [{ name: preset.name, gains: normalizeEqGains(preset.gains) }]
          : [])
      : undefined,
  customTheme: value =>
    value ? normalizeCustomTheme(value as CustomTheme) : null,
  compactSize:  acceptWindowSize,
  expandedSize: acceptWindowSize,
  output:       value => {
    const { id, name } = (value ?? {}) as Partial<OutputDevice>
    return id && typeof id === 'string' && typeof name === 'string' ? { id, name } : null
  },
  libraryPaths: value =>
    Array.isArray(value)
      ? value.filter(path =>
        typeof path === 'string')
      : undefined,
}

/**
 * Theme selection. `auto` follows the OS; it is resolved to `dark`/`light`
 * before it reaches any stylesheet, which is what keeps a single
 * `[data-theme='light']` block in tokens.css rather than a second
 * `prefers-color-scheme` copy of it. `custom` activates {@link CustomTheme}.
 */
export type Theme = 'dark' | 'light' | 'auto' | 'custom'

/** A {@link Theme} with `auto` already collapsed to what it resolved to. */
export type ResolvedTheme = Exclude<Theme, 'auto'>

/**
 * Selectable UI typeface. Montserrat, Space Grotesk, Geist and Departure Mono
 * ship with the app; Poppins and Helvetica are resolved from whatever the user
 * happens to have installed.
 */
export type UiFont =
  | 'montserrat' |
  'space-grotesk' |
  'geist' |
  'departure' |
  'poppins' |
  'helvetica' |
  'system'

/** Selectable monospace face, used for the analysis and DSP readouts. */
export type MonoFont = 'geist-mono' | 'departure' | 'system'

/** Where the accent colour comes from. */
export type AccentSource = 'artwork' | 'custom'

/** Spacing scale. Remaps `--sp-unit` in tokens.css; nothing else moves. */
export type UiDensity = 'compact' | 'comfortable'

/** Corner radius scale. Remaps the radius trio in tokens.css. */
export type CornerStyle = 'sharp' | 'soft'

/**
 * Window content dimensions in CSS pixels, matching the renderer's
 * `window.innerWidth`/`innerHeight`. Cached as `compactSize` (the mini
 * player) and `expandedSize` (the size restored when growing back) — each
 * is re-captured on the way out of that size, so resizing the mini window
 * sticks. See `useWindowScale`.
 */
export interface WindowSize {
  readonly width:  number
  readonly height: number
}

/** Persisted settings shape. */
export interface Settings {
  readonly libraryPaths: readonly string[]
  readonly theme:        Theme
  readonly customTheme:  CustomTheme | null

  /** 0–1, as the slider shows it; the engine maps it to a gain. */
  readonly volume:     number
  readonly muted:      boolean
  readonly repeatMode: RepeatMode
  readonly shuffle:    boolean

  /** Seconds two tracks overlap by; 0 plays them back to back, gapless. */
  readonly crossfade: number

  /** Open Now Playing when playback starts on something new. */
  readonly openPlayerOnPlay: boolean

  /** Write tag edits into the audio files as well as the library. */
  readonly writeTagsToFiles: boolean

  /** Play every track about equally loud, whatever it was mastered at. */
  readonly evenVolume: boolean

  /** Start what is very long where it was left. */
  readonly carryOn: boolean

  /** What to play through; `null` for whatever the system does. */
  readonly output: OutputDevice | null

  readonly compactSize:  WindowSize
  readonly expandedSize: WindowSize
  readonly uiFont:       UiFont
  readonly monoFont:     MonoFont
  readonly fontScale:    number

  /**
   * Where `--accent` comes from. `artwork` derives it from the playing track's
   * cover (lifted for contrast — see `contrastLift` in `utils/color`), which
   * means it changes track to track; `custom` pins it to the values below.
   */
  readonly accentSource: AccentSource

  /** Opacity multiplier on the album-art backdrop, 0–1. */
  readonly ambientStrength: number

  /** Spacing scale; drives `data-ui-density` on the document root. */
  readonly uiDensity: UiDensity

  /** Corner radius scale; drives `data-corners` on the document root. */
  readonly cornerStyle: CornerStyle

  /**
   * Accent is stored per built-in theme rather than once: the hue that reads
   * as a highlight on an near-black surface is usually washed out on a light
   * one, so picking a single value forces a compromise on one of them.
   */
  readonly accentDark:  string
  readonly accentLight: string

  /** The processing chain's parameters, global rather than per track. */
  readonly dsp: DspSettings

  /** Equaliser curves that were drawn here and given a name. */
  readonly eqPresets: readonly EqPreset[]

  /** Keep the small player above every other window. */
  readonly miniOnTop: boolean

  /**
   * List the current folder's immediate subfolders above the tracks in the
   * library table.
   *
   * Only meaningful while the table is ungrouped or grouped by folder — any
   * other grouping reorders the list around something a folder is not part
   * of, so the rows are suppressed there whatever this says.
   */
  readonly showSubfolders: boolean

  /** Show beat/downbeat markers on the waveform. */
  readonly showBeatMarkers: boolean

  /** Show the chord ribbon in the now-playing analysis view. */
  readonly showChordAnalysis: boolean

  /** Show key and tempo in the now-playing analysis view. */
  readonly showKeyAnalysis: boolean

  /**
   * Name the loudest partials over the frequency mesh.
   *
   * Off by default. The analysis view is about chords, and the mesh behind
   * them is decoration — eight note names floating over it are the clutter
   * that made the page hard to read. Anyone chasing a partial can switch them
   * back on.
   */
  readonly showSpectrumNotes: boolean
}

/** A number setting's bounds, shared by its slider and its normaliser. */
export interface Bounds {
  readonly min: number
  readonly max: number
}

/** The keys of `Settings` whose values are of type `T`. */
type KeysOf<T> = {[K in keyof Settings]: Settings[K] extends T ? K : never }[keyof Settings]

export function clampTo (value: number, { min, max }: Bounds): number {
  return Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : min
}

function acceptWindowSize (value: unknown): unknown {
  const { width, height } = (value ?? {}) as Partial<WindowSize>
  return Number.isFinite(width) && Number.isFinite(height) ? value : undefined
}

/** One stored value, or its default when it is not something the key can hold. */
function normalizeValue (key: keyof Settings, value: unknown): unknown {
  const fallback = DEFAULT_SETTINGS[key]

  if (key in CHOICES)
    return (CHOICES[key as keyof typeof CHOICES] as readonly unknown[]).includes(value) ? value : fallback
  if (key in BOUNDS)
    return typeof value === 'number' ? clampTo(value, BOUNDS[key as keyof typeof BOUNDS]) : fallback

  const accept = ACCEPT[key]
  if (accept)
    return accept(value) ?? fallback
  return typeof value === typeof fallback ? value : fallback
}

/** Whatever was stored, as settings this build can use. */
export function normalizeSettings (stored: unknown): Settings {
  const source = (stored ?? {}) as Readonly<Record<string, unknown>>

  return Object.fromEntries(Object.keys(DEFAULT_SETTINGS).map(key =>
    [ key, normalizeValue(key as keyof Settings, source[key]) ])) as unknown as Settings
}
