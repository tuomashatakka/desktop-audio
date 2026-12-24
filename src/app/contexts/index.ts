export {
  UIProvider, useUI,
  MIN_SIDEBAR_WIDTH, MAX_SIDEBAR_WIDTH,
  clampSidebarWidth, isGridDensity, rowDensityOf,
  type PlayerMode, type Density, type GridDensity, type RowDensity, type Grouping, type BucketGrouping, type GroupScope,
  type PlaybackList, type SortOrder,
} from './UIContext'

export { SettingsProvider, useSettings } from './SettingsContext'

export {
  DSP_RANGES, EQ_BANDS,
  withEqGain, withFlatEq, withEqEnabled, withCompressor, withLimiter,
  type DspSettings, type DynamicsModule,
} from '../services/dspChain'

export type { RepeatMode } from '../services/playback/queue'

export {
  LibraryProvider, useLibrary,
  type Track, type FolderNode, type Playlist, type PlaylistFolder,
  type PlaylistIcon,
} from './LibraryContext'

export { PLAYLIST_ICONS } from '../services/types'

export { AudioProvider, useAudio, usePlaybackEngine, usePlaybackTime } from './AudioContext'

export { NowPlayingProvider, useNowPlaying } from './NowPlayingContext'
