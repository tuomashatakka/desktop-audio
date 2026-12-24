import { describe, expect, it } from 'vitest'
import { Bookmarks } from '../../../src/app/services/playback/bookmarks'
import { flushStorage } from '../../../src/app/utils/storage'


const book = { id: '/book.m4b', duration: 36_000 }
const song = { id: '/song.mp3', duration: 240 }

describe('Bookmarks', () => {
  it('remember where a long track was left, from one session to the next', () => {
    new Bookmarks().leave(book, 5000.7)
    flushStorage()
    expect(new Bookmarks().placeIn(book)).toBe(5000)
  })

  it('leave a song to start from the beginning', () => {
    const bookmarks = new Bookmarks()
    bookmarks.leave(song, 200)
    expect(bookmarks.placeIn(song)).toBe(0)
  })

  it('have none for what was hardly begun, or is as good as over', () => {
    const bookmarks = new Bookmarks()
    for (const position of [ 5, book.duration - 5, 0 ]) {
      bookmarks.leave(book, 5000)
      bookmarks.leave(book, position)
      expect(bookmarks.placeIn(book)).toBe(0)
    }
  })

  it('keep the latest, however many there are', () => {
    const bookmarks = new Bookmarks()
    bookmarks.leave(book, 100)
    for (let i = 0; i < 300; i++)
      bookmarks.leave({ ...book, id: `/${i}` }, 100)

    expect(bookmarks.placeIn(book)).toBe(0)
    expect(bookmarks.placeIn({ ...book, id: '/299' })).toBe(100)
  })

  it('are of no use to someone who does not want them, or once storage holds junk', () => {
    localStorage.setItem('desktop-audio-bookmarks', '{"/book.m4b":"soon"}')

    const bookmarks = new Bookmarks()
    expect(bookmarks.placeIn(book)).toBe(0)
    bookmarks.leave(book, 5000)
    bookmarks.isOn = false
    expect(bookmarks.placeIn(book)).toBe(0)
  })
})
