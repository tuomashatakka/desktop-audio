/**
 * UIContext — view-layer state only.
 *
 * The library is the app's only view. Now Playing, Settings and the Tag Editor
 * are *overlays* over it — a modal `<dialog>` each — so opening one never tears
 * the library or the sidebar down. That is why there is no route state here:
 * `overlay` names at most one dialog, and `null` means "just the library".
 *
 * Four selectors scope the library. A playlist and a playback list each
 * exclude every other — both are their own list, not a filter over the tree.
 * But `selectedFolderPath` and `selectedGroup` **compose**: drilling into an
 * album card narrows the folder you were already browsing, because that card
 * was counted inside it. Picking a different folder drops the drill-in, since
 * the bucket may not exist there.
 *
 * Presentation preferences (density, grouping, sort order, the sidebar, the
 * track table's columns) are persisted; everything else is session-only. The
 * columns live here rather than in the table because Settings offers the same
 * toggles, and two owners of one persisted list is two lists.
 *
 * Does NOT own library data, audio playback, or user settings — see
 * {@link LibraryContext}, {@link AudioContext}, {@link SettingsContext}.
 */
import type { ReactNode, SetStateAction } from 'react'
import { createContext, useContext, useMemo, useState } from 'react'
import { useColumnConfig } from '../hooks/useColumnConfig'
import type { ColumnConfigApi } from '../hooks/useColumnConfig'
import { useDrawer } from '../hooks/useDrawer'
import { useStoredState } from '../hooks/useStoredState'
import type { OwnList } from '../services/ownLists'
import type { SortDir, SortKey } from '../utils/order'
import { goBack, goForward, startAt, visit } from '../services/trail'
import type { Track } from '../services/types'
import type { Trail } from '../services/trail'
import { moveBefore } from '../utils/list'
import { readStored } from '../utils/storage'


const UIContext = createContext<UIContextValue | null>(null)

const VIEW_KEY = 'desktop-audio-view'

const DENSITIES: readonly Density[]  = [ 'compact', 'normal', 'relaxed', 'grid-sm', 'grid-lg' ]
const GROUPINGS: readonly Grouping[] = [ 'none', 'album', 'artist', 'genre', 'path' ]

/** As they are to begin with. */
const SECTIONS: readonly SectionName[] = [ 'playback', 'collections', 'folders', 'playlists' ]

export const MIN_SIDEBAR_WIDTH     = 180
export const MAX_SIDEBAR_WIDTH     = 400

const DEFAULT_SIDEBAR_WIDTH = 220

/** Clears every scope — see the module docstring. */
const NO_SCOPE: Scope = {
  selectedFolderPath: null,
  selectedPlaylistId: null,
  selectedList:       null,
  selectedGroup:      null,
}

const INITIAL_VIEW: Omit<ViewState, keyof Scope | 'isDrawer'> = {
  overlay:         null,
  playerMode:      'default',
  lyricsOpen:      false,
  editingTrackIds: [],
  sought:          null,
}

/** The dialogs that can sit over the library. Only one at a time. */
export type OverlayName = 'player' | 'dsp' | 'settings' | 'tag-editor'

/**
 * Which of the two now-playing views is showing. Exactly two, because exactly
 * two things claim the space above the title: the album artwork, and the
 * spectrum mesh the analysis readout belongs to.
 *
 * Lyrics are not in this union — they are a *layer* (`lyricsOpen` below),
 * composable with either view. A mode replaces what you were looking at; a
 * layer arrives beside it. The DSP page is neither: it is its own overlay
 * (`openOverlay('dsp')`), because sixteen faders and a transport cannot share
 * one window without one of them being unusable.
 *
 * It lives here rather than inside `Player` because the sidebar has to be able
 * to open the overlay *on* a view. Session-only, like `overlay` — which panel
 * you last had open is not a preference.
 */
export type PlayerMode = 'default' | 'analysis'

/**
 * How the track collection is laid out. The first three are row heights for
 * the list; the two `grid-*` values switch it to a card grid instead — see
 * {@link isGridDensity}.
 */
export type Density = 'compact' | 'normal' | 'relaxed' | 'grid-sm' | 'grid-lg'

/** How tracks are grouped in the track table (`none` = flat list). */
export type Grouping = 'none' | 'album' | 'artist' | 'genre' | 'path'

/** The groupings that produce buckets one can drill into. */
export type BucketGrouping = Exclude<Grouping, 'none'>

/**
 * A bucket the user has drilled into from the grid — the album, artist or
 * folder whose card they clicked. `key` is the same value
 * `bucketKey(track, grouping)` produces, so filtering is a string compare.
 */
export interface GroupScope {
  readonly grouping: BucketGrouping
  readonly key:      string
  readonly label:    string
}

export type Sought = { readonly track: Track }

/** The two card-grid densities. */
export type GridDensity = Extract<Density, 'grid-sm' | 'grid-lg'>

/** The densities that are rows of a list. */
export type RowDensity = Exclude<Density, GridDensity>

/** The column the library is ordered by, and which way. */
export interface SortOrder {
  readonly key: SortKey
  readonly dir: SortDir
}

/** How the library is presented; survives a restart. */
interface ViewPreferences {
  readonly density:  Density
  readonly grouping: Grouping

  /** `null` until a column is picked: titles A–Z, or records in running order. */
  readonly sort:         SortOrder | null
  readonly sidebarOpen:  boolean
  readonly sidebarWidth: number

  /** The sidebar's sections, from the top. */
  readonly sectionOrder: readonly SectionName[]

  /** Whether the library's toolbar has the switches for all of this. */
  readonly layoutOpen: boolean
}

/** A part of the sidebar. */
export type SectionName = 'playback' | 'collections' | 'folders' | 'playlists'

/** Which part of the library is showing: what going back and forward is between. */
export interface Scope {
  readonly selectedFolderPath: string | null
  readonly selectedPlaylistId: string | null
  readonly selectedList:       OwnList | null
  readonly selectedGroup:      GroupScope | null
}

/** What is showing right now; starts afresh every session. */
interface ViewState extends Scope {
  readonly overlay:    OverlayName | null
  readonly playerMode: PlayerMode

  /**
   * Lyrics layer over the now-playing overlay, independent of `playerMode`.
   *
   * It used to be a mode, which meant reading along cost you the spectrum, the
   * EQ *and* the transport — the panel it replaced. It is its own flag because
   * it is its own layer: it sits to one side of whatever view is showing and
   * nudges that view's content out of its way.
   */
  readonly lyricsOpen: boolean

  /** The tracks open in the tag editor; several are edited as one. */
  readonly editingTrackIds: readonly string[]

  /** Whether the sidebar comes in over the library, for want of room beside it. */
  readonly isDrawer: boolean

  /** The track to be scrolled to. Another object each time, for it may be the same one again. */
  readonly sought: Sought | null
}

/** The actions that change either. */
interface UIActions {
  readonly openOverlay:   (name: OverlayName) => void
  readonly closeOverlay:  () => void
  readonly setPlayerMode: (mode: PlayerMode) => void
  readonly toggleLyrics:  () => void
  readonly toggleSidebar: () => void

  /** The sidebar has been of use. It only goes where it is in the way. */
  readonly closeDrawer:    () => void
  readonly selectFolder:   (path: string | null) => void
  readonly selectPlaylist: (id: string | null) => void

  /**
   * The queue, the history and what the library puts together itself are their own
   * lists, like a playlist — a folder or a drilled-into album would otherwise filter
   * what playback actually did, which is not a thing a list like that can mean.
   */
  readonly selectList: (list: OwnList | null) => void

  /**
   * A group **narrows within** the folder rather than replacing it — the card
   * the user clicked was counted inside that folder, so the list it opens has
   * to be the same set. Clearing the folder here made a card labelled
   * "52 tracks" open 147: the same album, but library-wide.
   */
  readonly selectGroup: (scope: GroupScope | null) => void

  /**
   * Have a list show a track, once it is there: the one that is showing, or else another —
   * `null` for the whole library. It says so with `foundTrack`.
   */
  readonly goToTrack:  (track: Track, list?: OwnList | null) => void
  readonly foundTrack: () => void

  /** Everything of a group, wherever in the library it is and wherever one is oneself. */
  readonly goToGroup: (scope: GroupScope) => void

  /**
   * To where one was before, and from there again. For whoever knows what is still there
   * to go to, which is `useHistory`.
   */
  readonly goBack:    (isThere: (place: Scope) => boolean) => void
  readonly goForward: (isThere: (place: Scope) => boolean) => void

  /** Open the tag editor on these tracks. */
  readonly editTracks:      (trackIds: readonly string[]) => void
  readonly setDensity:      (density: Density) => void
  readonly setGrouping:     (grouping: Grouping) => void
  readonly setSort:         (sort: SortOrder | null) => void
  readonly setSidebarWidth: (width: SetStateAction<number>) => void
  readonly moveSection:     (name: SectionName, before: SectionName | null) => void
  readonly toggleLayout:    () => void
}

/** UI state plus the actions that mutate it. */
interface UIContextValue extends ViewState, ViewPreferences, UIActions, ColumnConfigApi {

  /** Tells this stay in this part of the library from any other. */
  readonly visitId: number
  readonly trail:   Trail<Scope>
}

/**
 * Wraps the app and provides {@link UIContextValue}. Pass `value` to inject
 * pre-built state for tests; otherwise local state is used.
 */
type UIProviderProps = { readonly children: ReactNode; value?: Partial<UIContextValue> }

/**
 * Is this density a card grid rather than a list? A type predicate, so the
 * call site narrows and neither branch has to re-test the union.
 */
export function isGridDensity (density: Density): density is GridDensity {
  return density === 'grid-sm' || density === 'grid-lg'
}

/**
 * A drilled-into scope renders as a list even while a grid density is
 * selected, so the table has to have an answer for one. Normal rows are it —
 * and the selected density is left untouched so backing out of the scope
 * restores the grid.
 */
export function rowDensityOf (density: Density): RowDensity {
  return isGridDensity(density) ? 'normal' : density
}

export function clampSidebarWidth (width: number): number {
  if (!Number.isFinite(width))
    return DEFAULT_SIDEBAR_WIDTH

  return Math.max(MIN_SIDEBAR_WIDTH, Math.min(MAX_SIDEBAR_WIDTH, width))
}

/** `value` if it is one of `allowed`, whatever it came out of storage as. */
function oneOf<T extends string> (allowed: readonly T[], value: unknown, fallback: T): T {
  return allowed.find(candidate =>
    candidate === value) ?? fallback
}

/**
 * Density, grouping and width used to have a key each. Reading them as the
 * fallback is what carries an older build's layout over once.
 */
function normalizeView (stored: unknown): ViewPreferences {
  const view = (stored ?? {}) as Partial<ViewPreferences>

  return {
    density:      oneOf(DENSITIES, view.density ?? readStored('desktop-audio-density'), 'normal'),
    grouping:     oneOf(GROUPINGS, view.grouping ?? readStored('desktop-audio-grouping'), 'none'),
    sort:         view.sort?.key && view.sort.dir ? view.sort : null,
    sidebarOpen:  view.sidebarOpen ?? false,
    sidebarWidth: clampSidebarWidth(Number(
      view.sidebarWidth ?? readStored('desktop-audio-sidebar-width') ?? DEFAULT_SIDEBAR_WIDTH
    )),
    // One that has been added since comes after those there were.
    sectionOrder: [ ...new Set([ ...view.sectionOrder ?? [], ...SECTIONS ]) ].filter(name =>
      SECTIONS.includes(name)),
    layoutOpen: view.layoutOpen ?? true,
  }
}

export function UIProvider ({ children, value }: UIProviderProps) {
  const [ state, setState ] = useState(INITIAL_VIEW)
  const [ trail, setTrail ] = useState<Trail<Scope>>(() =>
    startAt(NO_SCOPE))
  const [ preferences, setPreferences ] = useStoredState(VIEW_KEY, normalizeView)
  const columnConfig                    = useColumnConfig()
  const { isDrawer, ...drawer }         = useDrawer()
  const { setIsOpen }                   = drawer

  const actions = useMemo<UIActions>(() => {
    const show = (change: Partial<typeof INITIAL_VIEW>) =>
      setState(current =>
        ({ ...current, ...change }))
    const go = (change: Partial<Scope>) => {
      // Whoever goes elsewhere has given up looking, and wants to see where that is.
      show({ sought: null, overlay: null })
      setIsOpen(false)
      setTrail(current =>
        visit(current, { ...current.here.place, ...change }))
    }
    const prefer = (change: Partial<ViewPreferences>) =>
      setPreferences(current =>
        ({ ...current, ...change }))

    return {
      openOverlay: overlay => {
        show({ overlay })
        setIsOpen(false)
      },
      closeOverlay: () =>
        show({ overlay: null }),
      setPlayerMode: playerMode =>
        show({ playerMode }),
      toggleLyrics: () =>
        setState(current =>
          ({ ...current, lyricsOpen: !current.lyricsOpen })),

      selectFolder: path =>
        go({ ...NO_SCOPE, selectedFolderPath: path }),
      selectPlaylist: id =>
        go({ ...NO_SCOPE, selectedPlaylistId: id }),
      selectList: list =>
        go({ ...NO_SCOPE, selectedList: list }),
      selectGroup: scope =>
        go({ selectedPlaylistId: null, selectedList: null, selectedGroup: scope }),
      goToTrack: (track, list) => {
        if (list !== undefined)
          go({ ...NO_SCOPE, selectedList: list })
        show({ sought: { track }, overlay: null })
      },
      foundTrack: () =>
        show({ sought: null }),
      goToGroup: scope =>
        go({ ...NO_SCOPE, selectedGroup: scope }),

      goBack: isThere =>
        setTrail(current =>
          goBack(current, isThere)),
      goForward: isThere =>
        setTrail(current =>
          goForward(current, isThere)),

      editTracks: editingTrackIds =>
        show({ editingTrackIds, overlay: 'tag-editor' }),

      setDensity: density =>
        prefer({ density }),
      setGrouping: grouping =>
        prefer({ grouping }),
      setSort: sort =>
        prefer({ sort }),
      toggleLayout: () =>
        setPreferences(current =>
          ({ ...current, layoutOpen: !current.layoutOpen })),
      moveSection: (name, before) =>
        setPreferences(current =>
          ({ ...current,
            sectionOrder: moveBefore(current.sectionOrder, section =>
              section, new Set([ name ]), before) })),
      toggleSidebar: () => {
        if (isDrawer)
          setIsOpen(isOpen =>
            !isOpen)
        else
          setPreferences(current =>
            ({ ...current, sidebarOpen: !current.sidebarOpen }))
      },
      closeDrawer: () =>
        setIsOpen(false),
      setSidebarWidth: width =>
        setPreferences(current =>
          ({ ...current,
            sidebarWidth: clampSidebarWidth(typeof width === 'function' ? width(current.sidebarWidth) : width) })),
    }
  }, [ setPreferences, isDrawer, setIsOpen ])

  // `value` is the test-injection escape hatch — spread last so a test can
  // override any slice of this without having to build all of it.
  const contextValue = useMemo<UIContextValue>(() =>
    ({
      ...state,
      ...trail.here.place,
      ...preferences,
      isDrawer,
      sidebarOpen: isDrawer ? drawer.isOpen : preferences.sidebarOpen,
      ...columnConfig,
      ...actions,
      trail,
      visitId:     trail.here.id,
      ...value,
    }), [ state, trail, preferences, isDrawer, drawer.isOpen, columnConfig, actions, value ])

  return <UIContext.Provider value={ contextValue }>
    {children}
  </UIContext.Provider>
}

/** Access {@link UIContextValue}. Throws if used outside {@link UIProvider}. */
export function useUI () {
  const context = useContext(UIContext)
  if (!context)
    throw new Error('useUI must be used within UIProvider')
  return context
}
