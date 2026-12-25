import { useMemo } from 'react'
import { useLibrary, useUI } from '../contexts'
import type { Playlist } from '../contexts'
import { decodePlaylist, matchSteps, parseM3u, toM3u } from '../services/m3u'
import { notify } from '../services/notices'
import { saveText } from '../utils/files'
import { runInSlices } from '../utils/schedule'
import { useLatestHandlers } from './useLatestHandlers'


const PLAYLIST_FILE = /\.m3u8?$/i

/** What a file dialog should offer. */
export const PLAYLIST_FILES = '.m3u8,.m3u'

const isPlaylistFile = (file: File): boolean =>
  PLAYLIST_FILE.test(file.name)

const countOf = (count: number): string =>
  `${count} ${count === 1 ? 'track' : 'tracks'}`

/** Taking playlists out of the app as files, and bringing them in. */
export function usePlaylistFiles () {
  const { tracks, addPlaylist } = useLibrary()
  const { selectPlaylist }      = useUI()

  const importOne = async (file: File) => {
    const { name, entries } = parseM3u(decodePlaylist(await file.arrayBuffer()))
    const title             = name ?? file.name.replace(PLAYLIST_FILE, '')
    const matches           = await runInSlices(matchSteps(entries, tracks))
    const missing           = entries.length - matches.length

    // A playlist holds a track once; files are not so particular.
    const found = new Set(matches.map(track =>
      track.id))

    if (found.size === 0) {
      notify({ tone: 'error', message: `Nothing in “${title}” is in your library` })
      return
    }

    selectPlaylist(addPlaylist(title, { trackIds: [ ...found ]}))
    notify({ message: `Imported “${title}” with ${countOf(found.size)}${missing > 0 ? `; ${missing} not in your library` : ''}` })
  }

  const handlers = useLatestHandlers({

    /** Other kinds of file are left out, so a mixed drop can be handed over whole. */
    importPlaylists: async (files: readonly File[]) => {
      for (const file of files.filter(isPlaylistFile))
        await importOne(file).catch(() =>
          notify({ tone: 'error', message: `“${file.name}” could not be read` }))
    },
  })

  return useMemo(() =>
    ({
      ...handlers,
      exportPlaylist: ({ name, tracks: list }: Playlist) =>
        saveText(`${name}.m3u8`, toM3u(name, list), 'audio/x-mpegurl'),
    }), [ handlers ])
}
