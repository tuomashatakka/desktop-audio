import type { Playlist, StoredPlaylist, Track } from '../../src/app/services/types'


export function makeTrack (overrides: Partial<Track> = {}): Track {
  const id = overrides.id ?? overrides.path ?? '/music/track.mp3'

  return {
    id,
    path:       id,
    title:      'Track',
    artist:     'Artist',
    album:      'Album',
    duration:   180,
    format:     'mp3',
    size:       1024,
    coverColor: 'hsl(300, 65%, 38%)',
    ...overrides,
  }
}

/** `count` tracks of one album, numbered from 1. */
export const makeAlbum = (count: number, overrides: Partial<Track> = {}): readonly Track[] =>
  Array.from({ length: count }, (_, i) =>
    makeTrack({ id: `/music/${i + 1}.mp3`, title: `Track ${i + 1}`, trackNumber: i + 1, ...overrides }))

export function makePlaylist (overrides: Partial<StoredPlaylist> & Pick<Partial<Playlist>, 'tracks'> = {}): Playlist {
  const { tracks = [], ...stored } = overrides

  return {
    id:       'playlist',
    name:     'Playlist',
    icon:     'music',
    folderId: null,
    trackIds: tracks.map(track =>
      track.id),
    ...stored,
    tracks,
  }
}

/** Ids in order, which is what most list assertions are really about. */
export const idsOf = (items: readonly { readonly id: string }[]): readonly string[] =>
  items.map(({ id }) =>
    id)
