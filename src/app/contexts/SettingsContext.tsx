/**
 * SettingsContext — persisted user preferences.
 *
 * What the preferences *are* lives in `services/settings`; this holds the
 * current ones, hands out one setter each, and writes them back.
 */
import type { ReactNode } from 'react'
import { createContext, useContext, useEffect, useMemo, useState } from 'react'
import { useHost } from '../data'
import { useStoredState } from '../hooks/useStoredState'
import type { Change } from '../hooks/useStoredState'
import { normalizeDsp } from '../services/dspChain'
import type { DspSettings } from '../services/dspChain'
import type { EqPreset } from '../services/eqPresets'
import type { OutputDevice } from '../services/playback/outputs'
import type { RepeatMode } from '../services/playback/queue'
import {
  AMBIENT_BOUNDS, clampTo, CROSSFADE_BOUNDS, FONT_SCALE_BOUNDS, normalizeSettings, VOLUME_BOUNDS,
} from '../services/settings'
import type {
  AccentSource, CornerStyle, MonoFont, ResolvedTheme, Settings, Theme, UiDensity, UiFont, WindowSize,
} from '../services/settings'
import { readStored } from '../utils/storage'
import { DEFAULT_CUSTOM_THEME, normalizeCustomTheme } from '../utils/theme'
import type { CustomTheme } from '../utils/theme'


const STORAGE_KEY = 'desktop-audio-settings'

/** What a build that could not resolve the music folder used to store. */
const LEGACY_MUSIC_PLACEHOLDER = 'Music'

/** The OS preference query `theme: 'auto'` follows. */
const LIGHT_SCHEME_QUERY = '(prefers-color-scheme: light)'

const SettingsContext = createContext<SettingsContextValue | null>(null)

/** The actions that change settings, one per setting. */
interface SettingsActions {
  readonly addLibraryPath:    (path: string) => void
  readonly removeLibraryPath: (path: string) => void
  readonly setTheme:          (theme: Theme) => void
  readonly setCustomTheme:    (theme: CustomTheme | null) => void
  readonly importTheme:       (theme: CustomTheme) => void

  /** Turning the volume up is also how one unmutes, so it does. */
  readonly setVolume:           (volume: number) => void
  readonly setMuted:            (muted: boolean) => void
  readonly setRepeatMode:       (mode: RepeatMode) => void
  readonly setShuffle:          (shuffle: boolean) => void
  readonly setCrossfade:        (seconds: number) => void
  readonly setOpenPlayerOnPlay: (open: boolean) => void
  readonly setWriteTagsToFiles: (write: boolean) => void
  readonly setEvenVolume:       (even: boolean) => void
  readonly setOutput:           (output: OutputDevice | null) => void
  readonly setCarryOn:          (carryOn: boolean) => void
  readonly setMiniOnTop:        (onTop: boolean) => void
  readonly setCompactSize:      (size: WindowSize) => void
  readonly setExpandedSize:     (size: WindowSize) => void
  readonly setUiFont:           (font: UiFont) => void
  readonly setMonoFont:         (font: MonoFont) => void
  readonly setFontScale:        (scale: number) => void
  readonly setAccent:           (theme: 'dark' | 'light', color: string) => void
  readonly setAccentSource:     (source: AccentSource) => void
  readonly setAmbientStrength:  (strength: number) => void
  readonly setUiDensity:        (density: UiDensity) => void
  readonly setCornerStyle:      (style: CornerStyle) => void

  /**
   * One setter for the whole DSP slice, taking a function so that two writes in
   * one tick build on each other. The result is normalised on the way in, so a
   * caller cannot store a gain array of the wrong length.
   */
  readonly updateDsp: (change: (dsp: DspSettings) => DspSettings) => void

  /** As above, so that taking back what was deleted leaves alone what was saved since. */
  readonly updateEqPresets: (change: (presets: readonly EqPreset[]) => readonly EqPreset[]) => void

  readonly setShowSubfolders:    (show: boolean) => void
  readonly setShowBeatMarkers:   (show: boolean) => void
  readonly setShowSpectrumNotes: (show: boolean) => void
  readonly setShowChordAnalysis: (show: boolean) => void
  readonly setShowKeyAnalysis:   (show: boolean) => void
}

/** Settings plus the action handlers exposed to consumers. */
interface SettingsContextValue extends Settings, SettingsActions {

  /** The custom theme, or a starting point for one. */
  readonly exportTheme: () => CustomTheme

  /** The accent that applies to the theme currently in effect. */
  readonly accent: string

  /**
   * {@link Settings.theme} with `auto` already collapsed against the OS
   * preference. Everything that writes to the DOM should use this, not `theme`
   * — the stylesheet only knows `dark`, `light` and `custom`.
   */
  readonly resolvedTheme: ResolvedTheme

  /**
   * False until `libraryPaths` is final — a first run has to ask the host where
   * music lives, which takes a round trip.
   *
   * Anything that *deletes* on the strength of `libraryPaths` has to wait for
   * this, or it would discard a library because an answer had not landed yet.
   */
  readonly ready: boolean
}

type Update = (change: Change<Settings>) => void

interface SettingsProviderProps {
  readonly children: ReactNode
}

/**
 * Collapses `auto` against the OS preference. Every other value passes
 * through — `custom` in particular is never overridden by the system, because
 * a hand-built theme has already answered the light-or-dark question.
 */
function resolveTheme (theme: Theme, prefersLight: boolean): ResolvedTheme {
  if (theme !== 'auto')
    return theme
  return prefersLight ? 'light' : 'dark'
}

function createActions (update: Update): SettingsActions {
  const setter = <K extends keyof Settings>(key: K, clean: (value: Settings[K]) => Settings[K] = value =>
    value) =>
    (value: Settings[K]) =>
      update(current =>
        ({ ...current, [key]: clean(value) }))

  return {
    addLibraryPath: path =>
      update(current =>
        current.libraryPaths.includes(path)
          ? current
          : { ...current, libraryPaths: [ ...current.libraryPaths, path ]}),
    removeLibraryPath: path =>
      update(current =>
        ({ ...current,
          libraryPaths: current.libraryPaths.filter(existing =>
            existing !== path) })),

    setTheme:       setter('theme'),
    setCustomTheme: setter('customTheme', theme =>
      theme && normalizeCustomTheme(theme)),
    importTheme: theme =>
      update(current =>
        ({ ...current, customTheme: normalizeCustomTheme(theme), theme: 'custom' })),

    setVolume: volume =>
      update(current =>
        ({ ...current, volume: clampTo(volume, VOLUME_BOUNDS), muted: false })),
    setMuted:      setter('muted'),
    setRepeatMode: setter('repeatMode'),
    setShuffle:    setter('shuffle'),
    setCrossfade:  setter('crossfade', seconds =>
      clampTo(seconds, CROSSFADE_BOUNDS)),
    setOpenPlayerOnPlay: setter('openPlayerOnPlay'),
    setWriteTagsToFiles: setter('writeTagsToFiles'),
    setEvenVolume:       setter('evenVolume'),
    setOutput:           setter('output'),
    setCarryOn:          setter('carryOn'),
    setMiniOnTop:        setter('miniOnTop'),
    setCompactSize:      setter('compactSize'),
    setExpandedSize:     setter('expandedSize'),
    setUiFont:           setter('uiFont'),
    setMonoFont:         setter('monoFont'),
    setFontScale:        setter('fontScale', scale =>
      clampTo(scale, FONT_SCALE_BOUNDS)),
    setAccent: (theme, color) =>
      update(current =>
        ({ ...current, [theme === 'light' ? 'accentLight' : 'accentDark']: color })),
    setAccentSource:    setter('accentSource'),
    setAmbientStrength: setter('ambientStrength', strength =>
      clampTo(strength, AMBIENT_BOUNDS)),
    setUiDensity:   setter('uiDensity'),
    setCornerStyle: setter('cornerStyle'),
    updateDsp:      change =>
      update(current =>
        ({ ...current, dsp: normalizeDsp(change(current.dsp)) })),
    updateEqPresets: change =>
      update(current =>
        ({ ...current, eqPresets: change(current.eqPresets) })),

    setShowSubfolders:    setter('showSubfolders'),
    setShowBeatMarkers:   setter('showBeatMarkers'),
    setShowSpectrumNotes: setter('showSpectrumNotes'),
    setShowChordAnalysis: setter('showChordAnalysis'),
    setShowKeyAnalysis:   setter('showKeyAnalysis'),
  }
}

/** Follows the OS's light/dark preference. */
function usePrefersLight (): boolean {
  const [ prefersLight, setPrefersLight ] = useState(() =>
    typeof matchMedia === 'function' && matchMedia(LIGHT_SCHEME_QUERY).matches)

  // eslint-disable-next-line react-strict/prefer-no-use-effect -- Subscribes to a media query, which is browser state no render owns.
  useEffect(() => {
    if (typeof matchMedia !== 'function')
      return

    const query  = matchMedia(LIGHT_SCHEME_QUERY)
    const listen = (event: MediaQueryListEvent) =>
      setPrefersLight(event.matches)

    query.addEventListener('change', listen)
    return () =>
      query.removeEventListener('change', listen)
  }, [])

  return prefersLight
}

/**
 * Settings are read before the first paint, so nothing flashes in the default
 * theme on the way to the chosen one.
 */
export function SettingsProvider ({ children }: SettingsProviderProps) {
  const host         = useHost()
  const prefersLight = usePrefersLight()

  // Asked before the first write can answer it.
  const [ isFirstRun ] = useState(() =>
    readStored(STORAGE_KEY) === null)
  const [ settings, update ] = useStoredState(STORAGE_KEY, normalizeSettings)

  const needsMusicFolder = isFirstRun ||
    settings.libraryPaths.length === 1 && settings.libraryPaths[0] === LEGACY_MUSIC_PLACEHOLDER
  const [ ready, setReady ] = useState(!needsMusicFolder)

  const actions = useMemo(() =>
    createActions(update), [ update ])

  // eslint-disable-next-line react-strict/prefer-no-use-effect -- Asks the host for the system music folder on a first run; an async answer has no render-phase equivalent.
  useEffect(() => {
    if (ready)
      return

    host.getMusicDir()
      .then(musicDir =>
        update(current =>
          ({ ...current, libraryPaths: musicDir ? [ musicDir ] : []})))
      .catch(() => {
        // No music folder to offer: the library starts empty and says so.
      })
      .finally(() =>
        setReady(true))
  }, [ host, ready, update ])

  const value = useMemo<SettingsContextValue>(() => {
    const resolvedTheme = resolveTheme(settings.theme, prefersLight)

    return {
      ...settings,
      ...actions,
      resolvedTheme,
      ready,
      accent:      resolvedTheme === 'light' ? settings.accentLight : settings.accentDark,
      exportTheme: () =>
        settings.customTheme ?? { ...DEFAULT_CUSTOM_THEME, name: 'My Custom Theme' },
    }
  }, [ settings, actions, prefersLight, ready ])

  return <SettingsContext.Provider value={ value }>{children}</SettingsContext.Provider>
}

/** Access settings + actions. Throws if used outside {@link SettingsProvider}. */
export function useSettings () {
  const context = useContext(SettingsContext)
  if (!context)
    throw new Error('useSettings must be used within SettingsProvider')
  return context
}

/**
 * Settings if a provider is above, `null` otherwise.
 *
 * For consumers that read a preference but don't depend on one — playback is
 * perfectly meaningful without a settings store, and forcing the provider on it
 * would make {@link AudioProvider} untestable in isolation.
 */
export function useOptionalSettings () {
  return useContext(SettingsContext)
}
