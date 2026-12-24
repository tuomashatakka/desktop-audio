import { describe, expect, it } from 'vitest'
import { lineAt, parseLyrics } from '../../src/app/utils/lyrics'


describe('parseLyrics', () => {
  it('reads timestamps, repeats and headers', () => {
    const { timed, lines } = parseLyrics('[ar:Someone]\n[00:10.50][01:00.00]Chorus\r\n[00:20]Verse')

    expect(timed).toBe(true)
    expect(lines).toEqual([
      { time: 10.5, text: 'Chorus' },
      { time: 20, text: 'Verse' },
      { time: 60, text: 'Chorus' },
    ])
  })

  it('applies the file\'s offset and drops word-level stamps', () => {
    expect(parseLyrics('[offset:+500]\n[00:10.00]<00:10.00>One <00:10.50>two').lines)
      .toEqual([{ time: 9.5, text: 'One two' }])
  })

  it('keeps plain text as it is, blank lines and all', () => {
    expect(parseLyrics('One\n\nTwo')).toEqual({
      timed: false,
      lines: [ 'One', '', 'Two' ].map(text =>
        ({ time: null, text })),
    })
  })
})

describe('lineAt', () => {
  const lyrics = parseLyrics('[00:10]One\n[00:20]Two')

  it.each([[ 0, -1 ], [ 10, 0 ], [ 19.9, 0 ], [ 500, 1 ]])('at %d s is line %d', (time, line) => {
    expect(lineAt(lyrics, time)).toBe(line)
  })

  it('is nowhere in lyrics without times', () => {
    expect(lineAt(parseLyrics('One\nTwo'), 5)).toBe(-1)
  })
})
