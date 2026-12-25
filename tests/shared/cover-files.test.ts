import { describe, expect, it } from 'vitest'
import { coverAmong, isCoverFile } from '../../src/shared/cover-files'


describe('coverAmong', () => {
  it.each([
    [[ 'back.jpg', 'cover.jpg', 'front.jpg' ], 'cover.jpg' ],
    [[ 'Front.JPG', 'Folder.jpg' ], 'Folder.jpg' ],
    [[ 'Kid A - Front.jpeg', 'Kid A - Back.jpeg' ], 'Kid A - Front.jpeg' ],
    [[ 'AlbumArt_{F3}_Small.jpg', 'AlbumArt_{F3}_Large.jpg' ], 'AlbumArt_{F3}_Large.jpg' ],
    [[ 'album-art.png', 'scan0001.png' ], 'album-art.png' ],
    [[ '.cover.jpg', 'cover.txt', 'cover', 'holiday.jpg', 'back cover.jpg', 'discovery.jpg' ], null ],
    [[], null ],
  ])('of %j is %j', (names, cover) => {
    expect(coverAmong(names)).toBe(cover)
  })

  it('knows one by its name alone', () => {
    expect(isCoverFile('cover.webp')).toBe(true)
    expect(isCoverFile('01 - Cover Me.mp3')).toBe(false)
  })
})
