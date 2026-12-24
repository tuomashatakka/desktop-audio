const STAMP  = /\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]/g
const HEADER = /^\[[a-z#]+:.*\]$/i
const OFFSET = /^\[offset:\s*([+-]?\d+)\s*\]$/im

/** Word-level stamps from enhanced LRC; the line's own is enough here. */
const WORD_STAMP = /<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g

/**
 * Lyrics, timed or not.
 *
 * LRC is one line of text per timestamp — `[01:23.45]the words` — with a few
 * wrinkles this unpicks: a repeated chorus is written once under several
 * stamps, `[offset:…]` shifts the whole file, and `[ar:…]`-style headers are
 * about the file rather than in the song.
 */

export interface LyricLine {

  /** Seconds in; `null` throughout when the lyrics carry no times. */
  readonly time: number | null
  readonly text: string
}

export interface Lyrics {
  readonly timed: boolean
  readonly lines: readonly LyricLine[]
}

function seconds (minutes: string, rest: string): number {
  return Number(minutes) * 60 + Number(rest.replace(':', '.'))
}

export function parseLyrics (text: string): Lyrics {
  const rows   = text.split(/\r?\n/)
  const offset = Number(OFFSET.exec(text)?.[1] ?? 0) / 1000

  const timed = rows.flatMap(row => {
    const stamps = [ ...row.matchAll(STAMP) ]
    const words  = row.replace(STAMP, '').replace(WORD_STAMP, '')
      .trim()

    // A positive offset means the lyrics are late and should come sooner.
    return stamps.map(([ , minutes = '0', rest = '0' ]) =>
      ({ time: Math.max(0, seconds(minutes, rest) - offset), text: words }))
  })

  if (timed.length > 0)
    return { timed: true,
      lines: timed.sort((a, b) =>
        a.time - b.time) }

  return {
    timed: false,
    lines: rows
      .filter(row =>
        !HEADER.test(row.trim()))
      .map(row =>
        ({ time: null, text: row.trim() })),
  }
}

/** The line being sung at `time`, or `-1` before the first. */
export function lineAt (lyrics: Lyrics, time: number): number {
  return lyrics.timed
    ? lyrics.lines.findLastIndex(line =>
      (line.time ?? Infinity) <= time)
    : -1
}
