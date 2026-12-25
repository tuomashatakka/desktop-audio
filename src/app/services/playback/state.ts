import type { Track } from '../types'
import type { Sleep } from './sleep'


export const INITIAL_STATE: PlaybackState = {
  currentTrack: null,
  isPlaying:    false,
  isLoading:    false,
  duration:     0,
  queue:        [],
  queueIndex:   -1,
  upcoming:     null,
  history:      [],
  analyzer:     null,
  rate:         1,
  loop:         null,
  sleep:        null,
}

/** Everything about playback except where in the track it is. */
export interface PlaybackState {
  readonly currentTrack: Track | null
  readonly isPlaying:    boolean
  readonly isLoading:    boolean
  readonly duration:     number

  /** The list playback is walking, and where in it we are (`-1` = nowhere). */
  readonly queue:      readonly Track[]
  readonly queueIndex: number

  /** What is played after the current track, whatever order that is in. */
  readonly upcoming: Track | null

  /**
   * Tracks that have started playing, most recent first. A replay moves the
   * track back to the front instead of duplicating it, which makes the list
   * read as "what I have been playing" rather than as a log.
   */
  readonly history:  readonly Track[]
  readonly analyzer: AnalyserNode | null

  /** How fast it plays, at the same pitch. 1 is as recorded. */
  readonly rate: number

  /** The part of the current track that is being gone over. */
  readonly loop: Loop | null

  /** When it is to stop by itself, if it is. */
  readonly sleep: Sleep | null
}

/** A stretch to play over and over; `end` is still to come while it is `null`. */
export interface Loop {
  readonly start: number
  readonly end:   number | null
}

/** Enough of a session to pick it up where it was left. */
export interface PlaybackSession {
  readonly tracks:   readonly Track[]
  readonly index:    number
  readonly position: number
}
