export {
  UIProvider, useUI,
  MIN_SIDEBAR_WIDTH, MAX_SIDEBAR_WIDTH, DEFAULT_SIDEBAR_WIDTH,
  clampSidebarWidth, isGridDensity, rowDensityOf,
  type OverlayName, type PlayerMode, type Density, type GridDensity, type RowDensity, type Grouping, type BucketGrouping, type GroupScope,
  type PlaybackList, type SortOrder,
} from './UIContext'

export { SettingsProvider, useSettings, useOptionalSettings } from './SettingsContext'

export {
  DEFAULT_DSP, DSP_RANGES, EQ_BANDS, dspNodeValues, normalizeDsp,
  withEqGain, withFlatEq, withEqEnabled, withCompressor, withLimiter,
  type DspSettings, type DspChain, type DynamicsModule, type EqBand,
  type CompressorSettings, type LimiterSettings,
} from '../services/dspChain'

export type { RepeatMode } from '../services/playback/queue'

export {
  LibraryProvider, useLibrary,
  type Track, type FolderNode, type Playlist, type PlaylistFolder,
  type PlaylistIcon, type StoredPlaylist, type NewPlaylistOptions,
} from './LibraryContext'

export { PLAYLIST_ICONS, DEFAULT_PLAYLIST_ICON } from '../services/types'

export { AudioProvider, useAudio, usePlaybackEngine, usePlaybackTime } from './AudioContext'

export { NowPlayingProvider, useNowPlaying } from './NowPlayingContext'
