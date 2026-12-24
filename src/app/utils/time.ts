/** Reused: building a formatter costs far more than running one. */
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' })

const clockFormat = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' })

/** `m:ss`, or `h:mm:ss` from an hour up; `0:00` for missing/non-finite input. */
export function formatTime (seconds: number): string {
  if (!seconds || !Number.isFinite(seconds))
    return '0:00'

  const h    = Math.floor(seconds / 3600)
  const m    = Math.floor(seconds / 60) % 60
  const s    = Math.floor(seconds % 60)
  const tail = s.toString().padStart(2, '0')

  return h > 0
    ? `${h}:${m.toString().padStart(2, '0')}:${tail}`
    : `${m}:${tail}`
}

/** A duration as a sentence would put it: `3 h 12 min`, `48 min`, `35 s`. */
export function formatSpan (seconds: number): string {
  if (seconds < 60)
    return `${Math.round(seconds)} s`

  const minutes = Math.round(seconds / 60)
  return minutes < 60
    ? `${minutes} min`
    : `${Math.floor(minutes / 60).toLocaleString()} h ${minutes % 60} min`
}

export function formatDate (timestamp: number): string {
  return dateFormat.format(timestamp)
}

/** What a clock on the wall shows then. */
export function formatClock (timestamp: number): string {
  return clockFormat.format(timestamp)
}

/**
 * ISO 8601 duration (`PT3M45S`) for the `datetime` attribute of a `<time>`.
 * The visible text stays `m:ss`; this is the machine-readable half.
 */
export function isoDuration (seconds: number): string {
  if (!seconds || !Number.isFinite(seconds))
    return 'PT0S'

  const m = Math.floor(seconds / 60)
  const s = Math.floor(seconds % 60)
  return `PT${m}M${s}S`
}
