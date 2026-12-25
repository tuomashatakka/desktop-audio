/** The window, in every shape it can be had in: whatever there is room for has to be in reach. */
import type { ElectronApplication } from '@playwright/test'
import { atRest, expect, openSidebar, play, row, test } from './app'
import { outOfReach } from './reach'


const resizeTo = async (app: ElectronApplication, width: number, height: number) =>
  await app.evaluate(({ BrowserWindow }, size) =>
    BrowserWindow.getAllWindows()[0]?.setContentSize(size.width, size.height), { width, height })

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

test('has the sidebar out of the way of a narrow window until it is asked for', async ({ running: { app, page }}) => {
  const shell = page.locator('.app-shell')
  await openSidebar(page)

  await resizeTo(app, 480, 640)
  await expect(shell).not.toHaveAttribute('data-sidebar-open')
  await atRest(shell)
  await row(page, 'First').getByText('First')
    .click({ trial: true })

  await page.locator('.menu-toggle').click()
  await page.locator('.library-sidebar').getByText('Recently added')
    .click()
  await expect(shell).not.toHaveAttribute('data-sidebar-open')
  await expect(page.locator('.library-toolbar')).toContainText('Recently added')

  await resizeTo(app, 1000, 700)
  await expect(shell).toHaveAttribute('data-sidebar-open')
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
    }
  }
})

test('can have everything clicked that shows, in every view', async ({ running: { app, page }}) => {
  test.setTimeout(120_000)

  // Everybody who plays on it is named, which once took all the room that there is.
  const id = await row(page, 'First').getAttribute('data-track-id')
  await page.evaluate(async track =>
    await window.electronAPI!.updateTracks([ track ], { artist: 'Somebody & '.repeat(30), album: 'Everything '.repeat(30) }, false), id!)
  await page.reload()


  const player = page.locator('.player-overlay')
  const press  = (key: string) => async () =>
    await page.keyboard.press(key)
  const show = (name: string) => async () =>
    await player.getByRole('button', { name }).click()

  /** How to get to each of them, from the one before. */
  const views = {
    'the list': async () =>
      await play(page, 'First'),
    'the player':     press('ControlOrMeta+p'),
    'the analysis':   show('Show audio analysis'),
    'with lyrics':    show('Show lyrics'),
    'the equaliser':  show('Audio processing'),
    'the settings':   press('ControlOrMeta+,'),
    'the tag editor': press('ControlOrMeta+i'),
  }

  for (const [ view, open ] of Object.entries(views)) {
    await open()
    for (const [ width, height ] of [[ 1300, 800 ], [ 900, 640 ], [ 700, 600 ], [ 480, 640 ], [ 700, 440 ], [ 350, 440 ], [ 560, 240 ], [ 250, 285 ]] as const) {
      await resizeTo(app, width, height)
      await atRest(page.locator('body'))
      await expect.poll(async () =>
        await outOfReach(page), { message: `${view}, ${width}×${height}`, timeout: 3000 }).toEqual([])
    }
    await resizeTo(app, 1300, 800)
  }
})
