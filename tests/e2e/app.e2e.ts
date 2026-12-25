/**
 * What only a real window can prove: sound that plays, menus that stay open,
 * layouts that have a way out, and an app that still answers while it works.
 */
import { copyFile, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { parseBuffer } from 'music-metadata'
import { atRest, configure, expect, menuItem, openSidebar, openWith, play, position, row, test } from './app'
import { fillWithExtremes, fillWithTracks, putBook } from './music'


/** The longest either thread may go without getting round to anything else. */
const MAX_STALL_MS = 200

/** The same few seconds of a tone, in everything it may come in. */
const FORMATS = path.resolve('tests/fixtures/audio')

const rightClick = async (page: Page, title: string) =>
  await row(page, title).click({ button: 'right' })

const resizeTo = async (app: ElectronApplication, width: number, height: number) =>
  await app.evaluate(({ BrowserWindow }, size) =>
    BrowserWindow.getAllWindows()[0]?.setContentSize(size.width, size.height), { width, height })

test.describe('the library', () => {
  test('lists what is in the folder, by its tags, and finds things in it', async ({ running: { page }}) => {
    await expect(row(page, 'First')).toContainText('Xylo')
    await expect(row(page, 'Fifth')).toContainText('AIF')

    await page.locator('.titlebar-search input').fill('yarrow quiet')
    await expect(page.locator('.track-row')).toHaveCount(2)
  })

  test('comes back at once after a restart', async ({ running }) => {
    const { app, page } = await running.restart()
    await expect(page.locator('.track-row')).toHaveCount(5)
    await app.close()
  })

  test('shows covers, once each however many tracks share one', async ({ running: { page }}) => {
    const covers = page.locator('.track-row img')
    await expect(covers.first()).toBeVisible()
    await expect.poll(async () =>
      await covers.evaluateAll(images =>
        images.every(image =>
          (image as HTMLImageElement).naturalWidth > 0))).toBe(true)
    expect(new Set(await covers.evaluateAll(images =>
      images.map(image =>
        (image as HTMLImageElement).src))).size).toBe(1)
  })
})

test('the cover hides the icon that stands in for one', async ({ running: { page }}) => {
  await row(page, 'First').dblclick()

  const card = page.locator('.player-overlay .album-art-card')
  await expect(card.locator('img')).toBeVisible()
  expect(await card.evaluate(element => {
    const box = element.getBoundingClientRect()
    return document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)?.tagName
  })).toBe('IMG')
})

test.describe('playback', () => {
  test('plays, pauses and seeks', async ({ running: { page }}) => {
    await play(page, 'First')
    await expect.poll(async () =>
      await position(page)).toBeGreaterThan(0.5)

    await page.keyboard.press('Space')
    await expect(page.locator('.app-player').getByRole('button', { name: 'Play', exact: true })).toBeVisible()

    const paused = await position(page)
    await page.waitForTimeout(500)
    expect(await position(page)).toBe(paused)

    await page.keyboard.press('Shift+ArrowRight')
    expect(await position(page)).toBeCloseTo(paused + 10, 0)
  })

  // The browser focuses the first control it finds, which used to be the switch
  // to the analysis view — so Space, of all keys, did that instead.
  test('pauses with Space from the full player', async ({ running: { page }}) => {
    await row(page, 'First').dblclick()

    const player = page.locator('.player-overlay')
    await expect(player.getByRole('button', { name: 'Pause' })).toBeFocused()

    await page.keyboard.press('Space')
    await expect(player.getByRole('button', { name: 'Play', exact: true })).toBeVisible()
    await expect(player.getByRole('button', { name: 'Show audio analysis' })).toBeVisible()
  })

  test('drags to the end of one track, not of every track after it', async ({ running: { page }}) => {
    await play(page, 'First')

    const title = page.locator('.app-player .track-title')
    const box   = (await page.locator('.app-player .waveform-input').boundingBox())!
    const y     = box.y + box.height / 2
    await page.mouse.move(box.x + 5, y)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width + 5, y, { steps: 5 })
    await expect(title).not.toHaveText('First')

    const next = await title.textContent()
    for (let i = 0; i < 20; i++) {
      await page.mouse.move(box.x + box.width + 5 + i % 2 * 5, y)
      await page.waitForTimeout(50)
    }
    await page.mouse.move(box.x + box.width / 2, y)
    await page.mouse.move(box.x + box.width + 5, y)
    await page.waitForTimeout(500)
    await expect(title).toHaveText(next!)

    // Letting go gives the seek bar back.
    await page.mouse.up()
    await page.mouse.click(box.x + box.width / 2, y)
    await expect.poll(async () =>
      await position(page)).toBeGreaterThan(20)
    await expect(title).toHaveText(next!)
  })

  test('runs on into the next track', async ({ running: { page }}) => {
    await page.getByRole('group', { name: 'Group tracks by' }).getByText('Album')
      .click()
    await play(page, 'Third')
    await expect(page.locator('.app-player .track-title')).toHaveText('Fourth')
    await expect.poll(async () =>
      await position(page)).toBeGreaterThan(0.5)
  })

  // Chromium has no AIFF demuxer; the app dresses one up as WAV on the way.
  test('plays AIFF', async ({ running: { page }}) => {
    await play(page, 'Fifth')
    await expect.poll(async () =>
      await position(page)).toBeGreaterThan(0.5)
    await expect(page.locator('.notice')).toHaveCount(0)
  })

  // Every one goes through a decoder of Chromium's, WebCodecs' or this app's own, and
  // a new version of Electron may well come without one of them.
  test('plays and draws every format it lists', async ({ running: { page }}) => {
    const files = await readdir(FORMATS)
    // Some are over in a second, and the next one would do as well as far as this can tell.
    await configure(page, FORMATS, { repeatMode: 'one' })
    await expect(page.locator('.track-row')).toHaveCount(files.length)

    for (const file of files) {
      const track = page.locator(`[data-track-id$="${file}"]`)
      await track.dblclick()
      await expect(track, file).toHaveAttribute('aria-current', 'true')
      await expect.poll(async () =>
        await position(page), file).toBeGreaterThan(0.1)

      const player = page.locator('.player-overlay')
      await player.getByRole('button', { name: 'Pause' }).click()
      await expect(player.locator('.waveform-progress'), file).toHaveAttribute('data-loaded', 'true')
      await expect(track, file).toHaveAttribute('aria-current', 'true')
      await page.keyboard.press('Escape')
    }
    await expect(page.locator('.notice')).toHaveCount(0)
  })

  test('plays files it is opened with, running or not, and leaves the library as it was', async ({ running, sandbox }) => {
    const outside = (name: string) =>
      path.join(FORMATS, name)
    const title = (page: Page) =>
      page.locator('.player-overlay .player-info')

    await openWith(sandbox, outside('flac.flac'), outside('vorbis.ogg'))
    await expect(title(running.page)).toContainText('flac')
    await expect.poll(async () =>
      await position(running.page)).toBeGreaterThan(0.1)

    const { app, page } = await running.restart(outside('opus.opus'))
    await expect(title(page)).toContainText('opus')
    await expect.poll(async () =>
      await position(page)).toBeGreaterThan(0.1)
    await expect(page.locator('.track-row')).toHaveCount(5)
    await app.close()
  })

  test('says so when a file is not what it claims to be', async ({ running: { page }, sandbox }) => {
    const folder = path.join(sandbox.root, 'broken')
    await mkdir(folder)
    await writeFile(path.join(folder, 'Broken.mp3'), 'not music')
    await configure(page, folder)
    await row(page, 'Broken').dblclick()
    await expect(page.locator('.notice')).toContainText('its format is not one this app can play')
  })

  test('draws the waveform and names the chords without being told how', async ({ running: { page }}) => {
    await row(page, 'First').dblclick()

    const player = page.locator('.player-overlay')
    await expect(player.locator('.waveform-progress')).toHaveAttribute('data-loaded', 'true')

    await player.getByRole('button', { name: 'Show audio analysis' }).click()
    await expect(player.locator('.track-meta')).toContainText('A', { timeout: 40_000 })
  })

  test('follows timed lyrics kept beside the file', async ({ running: { page }}) => {
    await row(page, 'First').dblclick()

    const player = page.locator('.player-overlay')
    await player.getByRole('button', { name: 'Show lyrics' }).click()
    await expect(player.getByRole('button', { name: 'One', exact: true })).toHaveAttribute('aria-current', 'true')

    await player.getByRole('button', { name: 'Two', exact: true }).click()
    await expect(player.getByRole('button', { name: 'Two', exact: true })).toHaveAttribute('aria-current', 'true')
  })

  test('plays loud and quiet recordings equally loud, if asked to', async ({ running: { page }, sandbox }) => {
    // Listens in where the spectrum does: after everything but the volume.
    await page.addInitScript(() => {
      const { createAnalyser }              = AudioContext.prototype
      AudioContext.prototype.createAnalyser = function () {
        const analyser = createAnalyser.call(this)
        Object.assign(globalThis, { analyser })
        return analyser
      }
    })

    const music = path.join(sandbox.root, 'extremes')
    await fillWithExtremes(music)
    await configure(page, music)

    const level = async () =>
      await page.evaluate(() => {
        const { analyser } = globalThis as unknown as { analyser: AnalyserNode }
        const samples      = new Float32Array(analyser.fftSize)
        analyser.getFloatTimeDomainData(samples)
        return 10 * Math.log10(samples.reduce((sum, sample) =>
          sum + sample ** 2, 0) / samples.length)
      })
    const levelOf = async (title: string) => {
      await row(page, title).dblclick()
      // Long enough to have been measured, and for the level to have settled.
      await page.waitForTimeout(3500)
      return await level()
    }

    // The full player only opens for the first, the music never stopping after that.
    await play(page, 'Shouted')
    expect(await levelOf('Shouted') - await levelOf('Whispered')).toBeCloseTo(24, 0)

    await page.keyboard.press('ControlOrMeta+,')
    await page.locator('.settings-nav').getByText('Playback')
      .click()
    await page.getByRole('checkbox', { name: /equally loud/i }).check()
    await page.keyboard.press('Escape')
    expect(await levelOf('Shouted') - await levelOf('Whispered')).toBeCloseTo(0, 0)
  })

  test('picks the session up where it was left', async ({ running }) => {
    await play(running.page, 'Second')
    await running.page.keyboard.press('Shift+ArrowRight')
    await running.page.keyboard.press('Space')

    const left = await position(running.page)

    const { app, page } = await running.restart()
    await expect(page.locator('.app-player .track-title')).toHaveText('Second')
    expect(await position(page)).toBeCloseTo(left, 0)
    await app.close()
  })
})

test('stops after the track that is playing, when told to', async ({ running: { page }}) => {
  await page.locator('.track-row').first()
    .dblclick()

  const sleep = page.locator('.player-overlay .sleep-toggle')
  await expect(sleep).toHaveAccessibleName('Sleep timer')
  await expect(async () => {
    await sleep.click()
    await expect(sleep).toHaveAccessibleName('Stops after this track', { timeout: 100 })
  }).toPass()

  const title = await page.locator('.player-overlay .track-title').textContent() ?? ''
  await expect(page.locator('.player-overlay .play-pause-btn')).toHaveAccessibleName('Play', { timeout: 15_000 })
  await expect(page.locator('.player-overlay .track-title')).toHaveText(title)
  await expect(sleep).toHaveAccessibleName('Sleep timer')
})

test('goes on with a long track where it was left', async ({ running: { page }, sandbox }) => {
  await putBook(sandbox.music)
  await expect(row(page, 'The Book')).toBeVisible({ timeout: 20_000 })
  await play(page, 'The Book')
  await page.locator('.app-player .waveform-input').fill('700')
  await expect.poll(() =>
    position(page)).toBeGreaterThan(700)

  await row(page, 'First').dblclick()
  await expect.poll(() =>
    position(page)).toBeLessThan(30)
  await row(page, 'The Book').dblclick()
  await expect.poll(() =>
    position(page)).toBeGreaterThan(700)

  await page.getByRole('button', { name: 'Start over' }).click()
  await expect.poll(() =>
    position(page)).toBeLessThan(30)
})

test('remembers what was listened to', async ({ running }) => {
  const open = async (page: Page, list: string) => {
    await openSidebar(page)
    await page.locator('.playlist-list button', { hasText: list }).click()
    await expect(page.locator('.library-toolbar h1')).toHaveText(list)
  }

  await open(running.page, 'Most played')
  await expect(running.page.locator('.status-message')).toContainText('Nothing has been listened to yet')

  await open(running.page, 'Recently added')
  await expect(running.page.locator('.track-row')).toHaveCount(5)

  const title = await running.page.locator('.track-row .col-title').first()
    .innerText()
  await play(running.page, title)

  await open(running.page, 'Most played')
  // Not merely the last list, which stays for as long as this one takes to put together.
  await expect(running.page.locator('.library-status')).toHaveText(/^[1-4] track/, { timeout: 15_000 })
  await expect(row(running.page, title)).toBeVisible()

  const { app, page } = await running.restart()
  await open(page, 'Most played')
  await expect(row(page, title)).toBeVisible()
  await app.close()
})

test('the settings menu stays under the pointer from one section to the next', async ({ running: { page }}) => {
  await page.keyboard.press('ControlOrMeta+,')

  const menu  = page.locator('.settings-nav')
  const place = async () =>
    await menu.evaluate(element =>
      element.closest('dialog')!.getBoundingClientRect().top)

  await expect(menu).toBeVisible()
  await atRest(page.getByRole('dialog', { name: 'Settings' }))

  const before = await place()

  for (const section of [ 'About', 'Playback', 'Hotkeys' ]) {
    await menu.getByRole('link', { name: section }).click()
    expect(await place()).toBe(before)
  }
})

test('sheets keep their way out on screen however far they scroll', async ({ running: { page }}) => {
  await page.keyboard.press('ControlOrMeta+,')

  const sheet = page.locator('.overlay-dialog[open]')
  await sheet.locator('.settings-nav').getByText('Appearance')
    .click()
  await sheet.evaluate(element =>
    element.scrollTo(0, element.scrollHeight))

  await sheet.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(sheet).toHaveCount(0)
})

// Light dismiss closes a popover opened during the right-click that asked for
// it, before it has ever painted. jsdom has no light dismiss, so nothing but
// this can tell a working menu from one that is dead in the app.
test.describe('context menus', () => {
  test('stay open after the click that opened them, and do what they say', async ({ running: { page }}) => {
    await rightClick(page, 'First')
    await page.waitForTimeout(300)
    await menuItem(page, 'Add to playlist').click()
    await menuItem(page, 'New playlist…').click()
    await page.getByRole('dialog', { name: 'New Playlist' }).getByPlaceholder('Playlist name...')
      .fill('Mix')
    await page.keyboard.press('Enter')

    await expect(page.getByRole('heading', { name: 'Mix' })).toBeVisible()
    await expect(page.locator('.track-row')).toHaveCount(1)
  })

  test('open over the full player as well, for the track that is in it', async ({ running: { page }}) => {
    await row(page, 'First').dblclick()

    const player = page.getByRole('dialog', { name: 'Now playing' })
    if (!await player.isVisible())
      await page.locator('.player-bar').getByRole('button', { name: /now playing/i })
        .click()
    await expect(player).toBeVisible()

    await player.locator('.player-info').click({ button: 'right' })
    await page.waitForTimeout(300)
    await menuItem(page, 'Add to playlist').click()
    await menuItem(page, 'New playlist…').click()

    const prompt = page.getByRole('dialog', { name: 'New Playlist' })
    await prompt.getByPlaceholder('Playlist name...').fill('From the player')
    await page.keyboard.press('Enter')
    await expect(prompt).toBeHidden()
    await expect(page.getByRole('heading', { name: 'From the player' })).toBeVisible()
    await expect(player).toBeHidden()
  })

  test('open on column headers, at the pointer and on the screen', async ({ running: { page }}) => {
    await page.locator('.track-column-header.col-format').click({ button: 'right' })

    const panel = page.locator('.popover-panel:popover-open')
    await expect(panel).toBeVisible()

    const box    = await panel.boundingBox()
    const window = await page.evaluate(() =>
      ({ width: innerWidth, height: innerHeight }))
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(window.width)
    expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(window.height)

    await panel.getByRole('checkbox', { name: 'Rating' }).check()
    await expect(page.locator('.track-column-header.col-rating')).toBeVisible()
  })
})

test('playlists leave as files, and come back from them', async ({ running: { app, page }, sandbox }) => {
  const file = path.join(sandbox.root, 'Mix.m3u8')
  await app.evaluate(({ session }, savePath) => {
    session.defaultSession.once('will-download', (_event, item) =>
      item.setSavePath(savePath))
  }, file)

  await rightClick(page, 'Third')
  await menuItem(page, 'Add to playlist').click()
  await menuItem(page, 'New playlist…').click()
  await page.locator('dialog[open] input').fill('Mix')
  await page.keyboard.press('Enter')

  await openSidebar(page)

  const playlists = page.locator('.library-sidebar').getByText('Mix', { exact: true })
  await playlists.click({ button: 'right' })
  await menuItem(page, 'Export…').click()
  await expect.poll(async () =>
    await readFile(file, 'utf8').catch(() =>
      '')).toMatch(/^#EXTM3U\n#PLAYLIST:Mix\n#EXTINF:\d+,.+ - Third\n.+\.\w+\n$/)

  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Import playlist…' }).click()
  await (await chooser).setFiles(file)
  await expect(playlists).toHaveCount(2)
  await expect(page.locator('.track-row')).toHaveCount(1)
})

test.describe('tags', () => {
  test('are edited in the library, and in the file when asked', async ({ running: { page }, sandbox }) => {
    const file   = path.join(sandbox.music, 'Loud/01 First.wav')
    const before = await readFile(file)

    const rename = async (from: string, to: string) => {
      await rightClick(page, from)
      await menuItem(page, 'Edit tags').click()
      await page.getByRole('textbox', { name: 'Title', exact: true }).fill(to)
      await page.getByRole('button', { name: 'Save Changes' }).click()
      await expect(row(page, to)).toHaveCount(1)
    }

    await rename('First', 'Renamed')
    expect(await readFile(file)).toEqual(before)

    await page.keyboard.press('ControlOrMeta+,')
    await page.getByRole('checkbox', { name: /write tag edits/i }).check()
    await page.keyboard.press('Escape')
    await rename('Renamed', 'Written')
    await expect.poll(async () =>
      (await parseBuffer(await readFile(file))).common.title).toBe('Written')
  })

  test('are all written when quitting right after saving them', async ({ running, sandbox }) => {
    const { page } = running
    const many     = path.join(sandbox.root, 'many')
    await fillWithTracks(many, 200)
    await configure(page, many)
    await expect(page.locator('.library-status')).toContainText('200 tracks')

    await page.keyboard.press('ControlOrMeta+,')
    await page.getByRole('checkbox', { name: /write tag edits/i }).check()
    await page.keyboard.press('Escape')

    await page.locator('.track-row').first()
      .click()
    await page.keyboard.press('ControlOrMeta+a')
    await rightClick(page, 'Song 0')
    await menuItem(page, 'Edit tags').click()
    await page.getByRole('textbox', { name: 'Genre' }).fill('Everything')
    await page.getByRole('button', { name: 'Save Changes' }).click()
    await running.app.close().catch(() => {})

    const files  = (await readdir(many, { recursive: true })).filter(name =>
      name.endsWith('.mp3'))
    const genres = await Promise.all(files.map(async name =>
      (await parseBuffer(await readFile(path.join(many, name)))).common.genres?.[0]))
    expect(genres).toEqual(Array.from({ length: 200 }, () =>
      'Everything'))
  })
})

// Only one control can resize the window, and below a certain height nothing
// else is on screen. A layout that hides it is a room with no door.
test('the window can be shrunk to a mini player and brought back', async ({ running: { app, page }}) => {
  await play(page, 'First')

  const player = page.locator('.app-player')

  await row(page, 'First').click()
  await page.locator('.app-player .window-size-toggle').click()
  await expect.poll(async () =>
    await page.evaluate(() =>
      innerHeight)).toBeLessThan(400)

  // Anything between a square and a ribbon, and nothing that is there sticks out of it.
  for (const [ width, height ] of [[ 700, 440 ], [ 350, 440 ], [ 560, 240 ], [ 250, 285 ], [ 260, 170 ], [ 400, 120 ], [ 300, 72 ]] as const) {
    await resizeTo(app, width, height)
    await expect(player.locator('.track-title')).toBeInViewport()
    await expect(player.locator('.window-size-toggle')).toBeInViewport({ ratio: 1 })
    await expect(player.locator('.waveform-progress')).toBeInViewport({ ratio: 1 })
    await expect(player.getByRole('button', { name: 'Next' })).toBeInViewport({ ratio: 1 })
    if (height > 160)
      await expect(player.getByRole('button', { name: 'Pause' })).toBeInViewport({ ratio: 1 })
  }

  await player.locator('.window-size-toggle').click()
  await expect.poll(async () =>
    await page.evaluate(() =>
      innerHeight)).toBeGreaterThan(500)
})

// Three things are never to be behind a mode, a layer or the edge of the window.
test('the full player keeps its title, seek bar and transport on screen at any size', async ({ running: { app, page }}) => {
  await row(page, 'First').dblclick()

  const player = page.locator('.player-overlay')

  for (const view of [ 'default', 'analysis' ]) {
    await expect(player.locator('.player-view')).toHaveAttribute('data-mode', view)
    for (const [ width, height ] of [[ 1200, 800 ], [ 720, 800 ], [ 640, 560 ], [ 480, 700 ], [ 360, 500 ]] as const) {
      await resizeTo(app, width, height)
      for (const part of [ '.track-title', '.progress-section', '.playback-controls' ])
        await expect(player.locator(part), `${part} in ${view}, ${width}×${height}`).toBeInViewport({ ratio: 1 })
    }
    await resizeTo(app, 1200, 800)
    if (view === 'default')
      await player.locator('.analysis-toggle').click()
  }
})

test('slows down, and goes round a loop', async ({ running: { page }}) => {
  await row(page, 'First').dblclick()

  const player = page.locator('.player-overlay')
  await player.locator('.analysis-toggle').click()
  await page.keyboard.press(',')
  await page.keyboard.press(',')
  await expect(player.locator('.rate-reset')).toHaveText('90%')

  await page.keyboard.press('b')
  await page.waitForTimeout(700)
  await page.keyboard.press('b')
  await expect(player.getByRole('button', { name: 'Stop looping' })).toBeVisible()

  const positions: number[] = []
  for (let i = 0; i < 12; i++) {
    positions.push(await position(page))
    await page.waitForTimeout(150)
  }
  expect(Math.max(...positions) - Math.min(...positions)).toBeLessThan(1.2)
  expect(positions.some((time, i) =>
    time < (positions[i - 1] ?? 0))).toBe(true)
})

test('lets one copy what is worth copying, and nothing else', async ({ running: { page }}) => {
  // What a drag from one corner of `selector` to the other selects.
  const dragOver = async (selector: string) => {
    const box = (await page.locator(selector).boundingBox())!
    await page.mouse.move(box.x + 2, box.y + 2)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width - 2, box.y + box.height - 2, { steps: 4 })
    await page.mouse.up()
    return await page.evaluate(() =>
      getSelection()?.toString()
        .trim())
  }

  await row(page, 'First').dblclick()
  expect(await dragOver('.player-overlay .player-info')).toMatch(/first/i)

  await page.keyboard.press('Escape')
  await page.evaluate(() =>
    getSelection()?.removeAllRanges())
  expect(await dragOver('.library-toolbar')).toBe('')

  await page.keyboard.press('ControlOrMeta+,')
  await page.keyboard.press('ControlOrMeta+a')
  expect(await page.evaluate(() =>
    getSelection()?.toString())).toBe('')
  await page.keyboard.press('Escape')

  // Fields keep to themselves, and work as ever.
  const search = page.locator('.titlebar-search input')
  await search.fill('something')
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.press('x')
  await expect(search).toHaveValue('x')
})

test('starts a drag only on what is meant to be dragged', async ({ running: { page }}) => {
  await page.evaluate(() => {
    const started: string[] = []
    Object.assign(globalThis, { started })
    addEventListener('dragstart', event => {
      if (!event.defaultPrevented)
        started.push((event.target as Element).className)
    })
  })

  const drag = async (selector: string) => {
    const box = (await page.locator(selector).first()
      .boundingBox())!
    await page.mouse.move(box.x + 10, box.y + 10)
    await page.mouse.down()
    await page.mouse.move(box.x + 60, box.y + 40, { steps: 4 })
    await page.mouse.up()
    return await page.evaluate(() =>
      (globalThis as unknown as { started: string[] }).started.splice(0))
  }

  expect(await drag('.track-row')).toEqual([ expect.stringContaining('track-row') ])
  expect(await drag('.track-row .album-art')).toEqual([ expect.stringContaining('track-row') ])

  await row(page, 'First').dblclick()
  await page.evaluate(() =>
    getSelection()?.selectAllChildren(document.querySelector('.player-overlay .player-info')!))
  expect(await drag('.player-overlay .player-info .track-title span')).toEqual([])
  expect(await drag('.player-overlay .album-art-card')).toEqual([])
})

// Sticky positioning, and what is under it, exists nowhere but in a browser.
test('stays responsive while thousands of files are scanned', async ({ running: { app, page }, sandbox }) => {
  test.slow()

  const crowded = path.join(sandbox.root, 'crowded')
  await fillWithTracks(crowded, 3000)

  await app.evaluate(() => {
    const { monitorEventLoopDelay } = process.getBuiltinModule('node:perf_hooks')
    const monitor                   = monitorEventLoopDelay({ resolution: 5 })
    monitor.enable()
    Object.assign(globalThis, { stallMonitor: monitor })
  })
  await configure(page, crowded)
  await page.evaluate(() => {
    const stalls: number[] = []
    let last               = performance.now()
    setInterval(() => {
      stalls.push(performance.now() - last)
      last = performance.now()
    }, 5)
    Object.assign(globalThis, { stalls })
  })

  await expect(page.locator('.library-status')).toContainText('3,000 tracks', { timeout: 60_000 })
  await page.getByRole('group', { name: 'Group tracks by' }).getByText('Album')
    .click()
  await page.locator('.track-scroll').hover()
  for (let i = 0; i < 30; i++) {
    await page.mouse.wheel(0, 1200)
    await page.waitForTimeout(16)
  }

  const inPage = await page.evaluate(() =>
    Math.max(...(globalThis as unknown as { stalls: number[] }).stalls))
  const inMain = await app.evaluate(() =>
    (globalThis as unknown as { stallMonitor: { max: number }}).stallMonitor.max / 1e6)

  expect(inPage).toBeLessThan(MAX_STALL_MS)
  expect(inMain).toBeLessThan(MAX_STALL_MS)
})

test('has everything of the analysis view in reach, at any size of the window', async ({ running: { app, page }}) => {
  await play(page, 'First')
  await page.keyboard.press('ControlOrMeta+p')

  const player = page.locator('.player-overlay')
  await player.getByRole('button', { name: 'Show audio analysis' }).click()

  for (const [ width, height ] of [[ 1200, 800 ], [ 900, 700 ], [ 800, 600 ], [ 700, 480 ], [ 420, 520 ], [ 640, 340 ]] as const) {
    await resizeTo(app, width, height)
    await expect(player.locator('.track-title')).toBeInViewport({ ratio: 1 })
    await expect(player.locator('.waveform-progress')).toBeInViewport({ ratio: 1 })

    // A trial click fails where something else would be hit.
    for (const name of [ /^Shuffle/, 'Previous', 'Pause', 'Next', /^Repeat/ ])
      await player.getByRole('button', { name }).click({ trial: true })
  }
})

test('has the seek bar and the title on the window with the lyrics beside them, in either view', async ({ running: { app, page }}) => {
  await play(page, 'First')
  await page.keyboard.press('ControlOrMeta+p')

  const player = page.locator('.player-overlay')
  await player.getByRole('button', { name: 'Show lyrics' }).click()

  for (const view of [ 'album art', 'audio analysis' ]) {
    if (view === 'audio analysis')
      await player.getByRole('button', { name: 'Show audio analysis' }).click()
    for (const [ width, height ] of [[ 1300, 800 ], [ 900, 700 ], [ 700, 600 ], [ 500, 640 ]] as const) {
      await resizeTo(app, width, height)
      await atRest(player)
      for (const part of [ '.track-title span', '.progress-section', '.playback-controls' ])
        await expect(player.locator(part).first(), `${part}, ${view}, ${width}×${height}`).toBeInViewport({ ratio: 0.99 })

      // The lines are there to be clicked, and are over what else there is.
      const isTaken = await player.evaluate(dialog =>
        Array.from(dialog.querySelectorAll('.waveform-input, .playback-controls button, .player-volume :is(input, button), .player-actions button'))
          .filter(control =>
            control.checkVisibility())
          .some(control => {
            const { left, top, width: across, height: down } = control.getBoundingClientRect()
            return [ 0.05, 0.5, 0.95 ].some(share =>
              document.elementFromPoint(left + across * share, top + down / 2)?.closest('.player-lyrics'))
          }))
      expect(isTaken, `${view}, ${width}×${height}`).toBe(false)
    }
  }
})

// What is asked for in the very moment that a dialog goes is not to be mistaken for asking
// for what is there already.
test('opens the player again in the moment that it closes', async ({ running: { page }}) => {
  const player = page.locator('.player-overlay')
  await play(page, 'First')
  await page.keyboard.press('ControlOrMeta+p')
  await expect(player).toHaveAttribute('open')
  await atRest(player)

  await player.evaluate(async (dialog, isMac) => {
    await new Promise<void>(resolve => {
      new MutationObserver((_, observer) => {
        observer.disconnect()
        document.body.dispatchEvent(new KeyboardEvent('keydown', {
          key: 'p', code: 'KeyP', ctrlKey: !isMac, metaKey: isMac, bubbles: true, cancelable: true,
        }))
        resolve()
      }).observe(dialog, { attributeFilter: [ 'open' ]});
      (dialog as HTMLDialogElement).requestClose()
    })
  }, process.platform === 'darwin')
  await page.waitForTimeout(300)
  await expect(player).toHaveAttribute('open')
})

test('shows a cover that is put beside the music, and lets go of it', async ({ running: { page }, sandbox }) => {
  const bare = path.join(sandbox.music, 'Bare')
  await mkdir(bare)
  await copyFile(path.join(FORMATS, 'flac.flac'), path.join(bare, 'Nothing on it.flac'))
  await expect(row(page, 'Nothing on it')).toBeVisible()

  const cover = row(page, 'Nothing on it').locator('img')
  await expect(cover).toHaveCount(0)

  // Drawn by the page, for want of a picture among the fixtures.
  const picture = await page.evaluate(() => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 64, height: 64 })
    canvas.getContext('2d')!.fillRect(8, 8, 32, 32)
    return canvas.toDataURL('image/png').split(',')[1]!
  })
  const file = path.join(bare, 'cover.png')
  await writeFile(file, Buffer.from(picture, 'base64'))

  await expect(cover).toHaveCount(1)
  await expect.poll(async () =>
    await cover.evaluate(image =>
      (image as HTMLImageElement).naturalWidth)).toBe(64)

  await rm(file)
  await expect(cover).toHaveCount(0)
})

test('keeps a search as a list, which can be changed and brought back', async ({ running }) => {
  const { page }  = running
  const search    = page.locator('.titlebar-search input')
  const rows      = page.locator('.track-row')
  const inSidebar = (name: string) =>
    page.locator('.library-sidebar').getByRole('button', { name, exact: true })
  const answer      = async (dialog: string, text?: string) => {
    if (text !== undefined)
      await page.getByRole('dialog', { name: dialog }).getByRole('textbox')
        .fill(text)
    await page.keyboard.press('Enter')
    await expect(page.getByRole('dialog', { name: dialog })).toBeHidden()
  }

  await search.fill('quiet')
  await expect(rows).toHaveCount(2)
  await page.getByRole('button', { name: 'Save search' }).click()
  await answer('Save search', 'Late night')

  await expect(page.getByRole('heading', { name: 'Late night' })).toBeVisible()
  await expect(search).toHaveValue('')
  await expect(rows).toHaveCount(2)

  // Changing begins with what there is.
  await openSidebar(page)
  await inSidebar('Late night').click({ button: 'right' })
  await page.waitForTimeout(300)
  await menuItem(page, 'Change search…').click()
  await expect(page.getByRole('dialog', { name: 'Change search' }).getByRole('textbox')).toHaveValue('quiet')
  await answer('Change search', 'title:first')
  await expect(rows).toHaveCount(1)

  await inSidebar('Late night').click({ button: 'right' })
  await page.waitForTimeout(300)
  await menuItem(page, 'Delete').click()
  await expect(inSidebar('Late night')).toHaveCount(0)
  await expect(rows).toHaveCount(5)
  await page.getByRole('button', { name: 'Undo' }).click()
  await inSidebar('Late night').click()
  await expect(rows).toHaveCount(1)
})
