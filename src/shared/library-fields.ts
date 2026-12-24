import type { TrackFields } from '../app/services/types'


/** What only the library knows of a track, and reading its file again does not change. */
export const LIBRARY_FIELDS = [ 'addedAt', 'playCount', 'playedAt' ] as const satisfies readonly (keyof TrackFields)[]

export type LibraryField = typeof LIBRARY_FIELDS[number]
