/**
 * LibrarySidebar — playback lists, folder tree and playlists.
 *
 * Mounted once by AppLayout and hidden or revealed from shell state in CSS.
 * The sections are native `<details>`, so their collapse is platform behaviour
 * rather than duplicated React state.
 *
 * This is the app's drop destination. Tracks, library folders and albums all
 * arrive here as a {@link DragPayload}, get resolved against the library in
 * {@link handleDrop}, and land in a playlist — which is why the sidebar reads
 * the whole track list rather than the filtered one: what you dragged is what
 * you dropped, regardless of what the search box happens to be narrowing.
 */
import {
  clampSidebarWidth,
  MAX_SIDEBAR_WIDTH,
  MIN_SIDEBAR_WIDTH,
  useAudio,
  useLibrary,
  useUI,
} from '../contexts'
import type { Playlist, PlaylistFolder, PlaylistIcon } from '../contexts'
import { FolderTree } from '../components/composite/FolderTree'
import { PlaylistTree } from '../components/composite/PlaylistTree'
import type { PlaylistTarget } from '../components/composite/PlaylistTree'
import type { MenuEntry } from '../components/composite/ContextMenu'
import { PlaylistMenu } from '../components/composite/PlaylistMenu'
import type { PlaylistMenuSubject } from '../components/composite/PlaylistMenu'
import { SavedSearches } from '../components/composite/SavedSearches'
import { Icon, PromptDialog } from '../components/atomic'
import type { PopoverPoint } from '../components/atomic/Popover'
import type { IconName } from '../services/types'
import { PLAYBACK_LISTS, SMART_LISTS } from '../services/ownLists'
import type { OwnList, PlaybackList } from '../services/ownLists'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { PointerEvent } from 'react'
import { SidebarSections } from './SidebarSections'
import { PLAYLIST_FILES, usePlaylistFiles } from '../hooks/usePlaylistFiles'
import { listenAll } from '../utils/events'
import { pickFiles } from '../utils/files'
import { isMediaDrag, tracksForPayload } from '../utils/dnd'
import type { DragPayload, MediaDrag } from '../utils/dnd'


/** Pixels per arrow-key press on the resize handle. */
const RESIZE_STEP = 10

const PROMPT_TITLES: Record<Prompt['kind'], string> = {
  'new-playlist': 'New playlist',
  'new-folder':   'New playlist folder',
  'rename':       'Rename',
}

/** Which naming prompt is open, and what confirming it should create. */
type Prompt =
  { readonly kind: 'new-playlist'; readonly folderId: string | null } |
  { readonly kind: 'new-folder'; readonly parentId: string | null } |
  { readonly kind: 'rename'; readonly target: PlaylistTarget }

interface OwnListsProps<List extends OwnList> {
  readonly lists: Readonly<Record<List, { readonly title: string; readonly icon: IconName }>>

  /** How much is in each, for those where that is known without looking. */
  readonly counts?: Readonly<Record<List, number>>
}

/** The way into some lists that are neither folders nor playlists. */
function OwnLists<List extends OwnList> ({ lists, counts }: OwnListsProps<List>) {
  const { selectedList, selectList } = useUI()

  return <ul className='playlist-list'>
    {(Object.keys(lists) as List[]).map(list =>
      <li key={ list }>
        <button
          className={ selectedList === list ? 'active' : '' }
          aria-current={ selectedList === list || undefined }
          type='button'
          onClick={ () =>
            selectList(list) }>
          <Icon name={ lists[list].icon } />
          <span className='name'>{lists[list].title}</span>
          {counts && <small>{counts[list]}</small>}
        </button>
      </li>
    )}
  </ul>
}

/**
 * Resolve the right-clicked row to what the menu has to render.
 *
 * A target whose row has since disappeared — deleted in another tick — simply
 * has no subject, and the menu stays closed rather than opening on nothing.
 */
function menuSubject (
  target: PlaylistTarget | null,
  playlists: readonly Playlist[],
  folders: readonly PlaylistFolder[]
): PlaylistMenuSubject | null {
  if (target === null)
    return null

  if (target.kind === 'playlist') {
    const playlist = playlists.find(candidate =>
      candidate.id === target.id)
    return playlist ? { kind: 'playlist', name: playlist.name, icon: playlist.icon } : null
  }

  const folder = folders.find(candidate =>
    candidate.id === target.id)
  return folder ? { kind: 'folder', name: folder.name, icon: folder.icon } : null
}

/** See module docstring. */
export function LibrarySidebar () {
  const {
    tracks, folders, playlists, playlistFolders,
    toggleFolder, revealFolder, addPlaylist, removePlaylist, renamePlaylist, setPlaylistIcon,
    movePlaylist, addTracksToPlaylist,
    addPlaylistFolder, removePlaylistFolder, renamePlaylistFolder,
    movePlaylistFolder, togglePlaylistFolder,
  }                                            = useLibrary()
  const { queue, history, playQueue, enqueue } = useAudio()
  const { exportPlaylist, importPlaylists }    = usePlaylistFiles()
  const {
    selectedFolderPath,
    selectedPlaylistId,
    sidebarWidth,
    selectFolder,
    selectPlaylist,
    setSidebarWidth,
    openOverlay,
  } = useUI()

  // The selected folder is always a row you can see.
  //
  // The selection is not this component's to intercept — it arrives from
  // breadcrumbs, from a folder row in the track table, and from whatever the
  // last session was left on — so the tree answers to it rather than every
  // caller remembering to open the branch first. `revealFolder` returns the
  // same state when there was nothing to open, so this settles in one pass.
  // eslint-disable-next-line react-strict/prefer-no-use-effect -- Reacts to a selection made outside this component; no render can derive that the branch needs opening.
  useEffect(() => {
    if (selectedFolderPath)
      revealFolder(selectedFolderPath)
  }, [ selectedFolderPath, revealFolder ])

  const scrollRef             = useRef<HTMLDivElement>(null)
  const [ menu, setMenu ]     = useState<{ target: PlaylistTarget; point: PopoverPoint } | null>(null)
  const [ prompt, setPrompt ] = useState<Prompt | null>(null)

  /**
   * The width is written straight onto the shell while dragging and stored once
   * on release: it lives in context, and every consumer of that would otherwise
   * re-render for each pixel the pointer moves.
   */
  const handleResizeStart = useCallback((event: PointerEvent<HTMLElement>) => {
    event.preventDefault()

    const handle  = event.currentTarget
    const shell   = handle.closest<HTMLElement>('.app-shell')
    const widthAt = (move: Event) =>
      clampSidebarWidth((move as globalThis.PointerEvent).clientX)

    handle.setPointerCapture(event.pointerId)

    const drag = listenAll(handle, {
      pointermove: move =>
        shell?.style.setProperty('--sidebar-w', `${widthAt(move)}px`),
      lostpointercapture: end => {
        drag.dispose()
        setSidebarWidth(widthAt(end))
      },
    })
  }, [ setSidebarWidth ])

  const handleResizeKeyDown = useCallback((event: React.KeyboardEvent) => {
    const delta = event.key === 'ArrowLeft'
      ? -RESIZE_STEP
      : event.key === 'ArrowRight'
        ? RESIZE_STEP
        : null
    if (delta === null)
      return

    event.preventDefault()
    setSidebarWidth(current =>
      clampSidebarWidth(current + delta))
  }, [ setSidebarWidth ])

  /**
   * Filing: a playlist or a folder dropped somewhere is a move, never a copy.
   * Dropping a folder onto itself is the gesture that misses;
   * `movePlaylistFolder` refuses the deeper version of the same mistake, its
   * own subtree.
   */
  const fileDrop = useCallback((
    target: PlaylistTarget | null,
    payload: Exclude<DragPayload, MediaDrag>
  ) => {
    // Dropped *on a playlist* means "file it where that one is", which is the
    // only reading under which the drop lands where the pointer is.
    const parentId = target === null || target.kind === 'folder'
      ? target?.id ?? null
      : playlists.find(playlist =>
        playlist.id === target.id)?.folderId ?? null

    if (payload.kind === 'playlist')
      movePlaylist(payload.id, parentId)
    else if (parentId !== payload.id)
      movePlaylistFolder(payload.id, parentId)
  }, [ playlists, movePlaylist, movePlaylistFolder ])

  /**
   * Media: dropped on a playlist it joins that list. Dropped on a folder — or
   * on the empty space below the tree — it has no list to join, so it becomes
   * one, named after what was dragged. That is the only reading of "drop an
   * album on a folder" that keeps both the album and the folder meaning what
   * they say.
   */
  const mediaDrop = useCallback((target: PlaylistTarget | null, payload: MediaDrag) => {
    const dropped = tracksForPayload(payload, tracks)
    if (dropped.length === 0)
      return

    const trackIds = dropped.map(track =>
      track.id)

    if (target?.kind === 'playlist') {
      addTracksToPlaylist(target.id, trackIds)
      return
    }

    selectPlaylist(addPlaylist(payload.label, {
      folderId: target?.kind === 'folder' ? target.id : null,
      trackIds,
    }))
  }, [ tracks, addTracksToPlaylist, addPlaylist, selectPlaylist ])

  const handleDrop = useCallback((target: PlaylistTarget | null, payload: DragPayload) => {
    if (isMediaDrag(payload))
      mediaDrop(target, payload)
    else
      fileDrop(target, payload)
  }, [ mediaDrop, fileDrop ])

  /** The folder tree accepts a drop only to lift a playlist back to the root. */
  const handleFolderTreeDrop = useCallback((payload: DragPayload) => {
    if (payload.kind === 'playlist')
      movePlaylist(payload.id, null)
    else if (payload.kind === 'playlist-folder')
      movePlaylistFolder(payload.id, null)
  }, [ movePlaylist, movePlaylistFolder ])

  const subject = menuSubject(menu?.target ?? null, playlists, playlistFolders)

  const handleIcon = useCallback((icon: PlaylistIcon) => {
    if (menu?.target.kind === 'playlist')
      setPlaylistIcon(menu.target.id, icon)
  }, [ menu, setPlaylistIcon ])

  const menuItems = useMemo<readonly MenuEntry[]>(() => {
    if (!menu)
      return []

    const { target } = menu
    const isFolder   = target.kind === 'folder'
    const playlist   = playlists.find(candidate =>
      candidate.id === target.id)
    const tracksIn   = playlist?.tracks ?? []

    const playing: readonly MenuEntry[] = [
      { label:    'Play',
        icon:     'play',
        disabled: tracksIn.length === 0,
        onSelect: () =>
          playQueue(tracksIn) },
      { label:    'Add to queue',
        icon:     'queue',
        disabled: tracksIn.length === 0,
        onSelect: () =>
          enqueue(tracksIn) },
      null,
    ]
    const nesting: readonly MenuEntry[] = [
      { label:    'New playlist here',
        icon:     'add',
        onSelect: () =>
          setPrompt({ kind: 'new-playlist', folderId: target.id }) },
      { label:    'New folder here',
        icon:     'folder',
        onSelect: () =>
          setPrompt({ kind: 'new-folder', parentId: target.id }) },
    ]

    return [
      ...isFolder ? [] : playing,
      { label:    'Rename',
        icon:     'edit',
        onSelect: () =>
          setPrompt({ kind: 'rename', target }) },
      ...isFolder ? nesting : [],
      ...playlist
        ? [{ label:    'Export…',
          icon:     'file-out' as const,
          disabled: tracksIn.length === 0,
          onSelect: () =>
            exportPlaylist(playlist) }]
        : [],
      null,
      { label:    'Delete',
        icon:     'trash',
        danger:   true,
        onSelect: () => {
          if (isFolder) {
            removePlaylistFolder(target.id)
            return
          }
          removePlaylist(target.id)
          if (selectedPlaylistId === target.id)
            selectPlaylist(null)
        } },
    ]
  }, [ menu, playlists, playQueue, enqueue, exportPlaylist, removePlaylist, removePlaylistFolder, selectedPlaylistId, selectPlaylist ])

  /** Confirming the one prompt: whichever creation or rename opened it. */
  const handlePromptConfirm = useCallback((name: string) => {
    if (!prompt)
      return

    if (prompt.kind === 'new-playlist')
      selectPlaylist(addPlaylist(name, { folderId: prompt.folderId }))
    else if (prompt.kind === 'new-folder')
      addPlaylistFolder(name, prompt.parentId)
    else if (prompt.target.kind === 'playlist')
      renamePlaylist(prompt.target.id, name)
    else
      renamePlaylistFolder(prompt.target.id, name)

    setPrompt(null)
  }, [ prompt, addPlaylist, addPlaylistFolder, renamePlaylist, renamePlaylistFolder, selectPlaylist ])

  const listCounts: Record<PlaybackList, number> = { queue: queue.length, history: history.length }

  return <nav className='library-sidebar' aria-label='Library'>
    <span
      className='resize-handle'
      aria-label='Resize library sidebar'
      aria-orientation='vertical'
      aria-valuemin={ MIN_SIDEBAR_WIDTH }
      aria-valuemax={ MAX_SIDEBAR_WIDTH }
      aria-valuenow={ sidebarWidth }
      role='separator'
      tabIndex={ 0 }
      onPointerDown={ handleResizeStart }
      onKeyDown={ handleResizeKeyDown } />

    {/* The sections scroll as one region.

        The sidebar itself cannot be the scroller: it has to stay the
        positioning context for the resize handle, and the footer is pinned
        to its bottom edge rather than parked after the content. `min-height:
        0` on this box is the load-bearing half — a flex item defaults to
        `min-height: auto` and refuses to shrink below its content, which is
        why a deep tree used to be clipped with no way to reach the rest. */}
    <div ref={ scrollRef } className='sidebar-scroll'>
      <SidebarSections
        sections={{
          playback: {
            title:   'Playback',
            content: <OwnLists lists={ PLAYBACK_LISTS } counts={ listCounts } />,
          },
          collections: {
            title:   'Collections',
            content: <>
              <OwnLists lists={ SMART_LISTS } />
              <SavedSearches />
            </>,
          },
          folders: {
            title:   'Folders',
            content: <FolderTree
              scroller={ scrollRef }
              folders={ folders }
              selectedPath={ selectedFolderPath }
              onSelect={ selectFolder }
              onToggle={ toggleFolder }
              onDrop={ handleFolderTreeDrop } />,
          },

          // The "new playlist" controls are the last list items rather than buttons
          // inside <summary>, which would nest two buttons in the a11y tree.
          playlists: {
            title:   'Playlists',
            content: <>
              <PlaylistTree
                playlists={ playlists }
                folders={ playlistFolders }
                selectedId={ selectedPlaylistId }
                onSelect={ selectPlaylist }
                onToggle={ togglePlaylistFolder }
                onDrop={ handleDrop }
                onContextMenu={ (target, point) =>
                  setMenu({ target, point }) } />

              <ul className='playlist-list'>
                <li>
                  <button
                    className='add-playlist'
                    type='button'
                    onClick={ () =>
                      setPrompt({ kind: 'new-playlist', folderId: null }) }>
                    <Icon name='add' />
                    <span className='name'>New playlist</span>
                  </button>
                </li>

                <li>
                  <button
                    className='add-playlist'
                    type='button'
                    onClick={ () =>
                      setPrompt({ kind: 'new-folder', parentId: null }) }>
                    <Icon name='folder' />
                    <span className='name'>New folder</span>
                  </button>
                </li>

                <li>
                  <button
                    className='add-playlist'
                    type='button'
                    onClick={ async () =>
                      await importPlaylists(await pickFiles(PLAYLIST_FILES)) }>
                    <Icon name='file-in' />
                    <span className='name'>Import playlist…</span>
                  </button>
                </li>
              </ul>
            </>,
          },
        }} />
    </div>

    {/* Settings used to be a titlebar tab. It sits here now because it is the
        one destination left, and this is where the rest of the library's
        navigation already lives. */}
    <footer className='sidebar-footer'>
      {/* The door to the DSP page that is always there — an EQ curve is worth
          editing in silence, so it must not hang off anything that needs a
          track playing. */}
      <button
        className='sidebar-action'
        type='button'
        onClick={ () =>
          openOverlay('dsp') }>
        <Icon name='dsp' />
        <span className='name'>DSP Processing</span>
      </button>

      <button
        className='sidebar-action settings-toggle'
        type='button'
        onClick={ () =>
          openOverlay('settings') }>
        <Icon name='settings' />
        <span className='name'>Settings</span>
      </button>
    </footer>

    <PlaylistMenu
      point={ subject ? menu?.point ?? null : null }
      subject={ subject }
      items={ menuItems }
      onIcon={ handleIcon }
      onClose={ () =>
        setMenu(null) } />

    <PromptDialog
      open={ prompt !== null }
      title={ prompt ? PROMPT_TITLES[prompt.kind] : '' }
      placeholder='Name…'
      initial={ prompt?.kind === 'rename' ? menuSubject(prompt.target, playlists, playlistFolders)?.name : undefined }
      onConfirm={ handlePromptConfirm }
      onClose={ () =>
        setPrompt(null) } />
  </nav>
}
