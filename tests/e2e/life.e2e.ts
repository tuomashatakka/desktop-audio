/** How the app begins and ends, whatever has become of its page. */
import { execFile } from 'node:child_process'
import { once } from 'node:events'
import { rm } from 'node:fs/promises'
import path from 'node:path'
import { setTimeout } from 'node:timers/promises'
import { promisify } from 'node:util'
import type { ElectronApplication } from '@playwright/test'
import { expect, play, position, startAlone, test } from './app'


/**
 * By way of the main process: Playwright does not follow a page through its death. `null` in
 * the moment that there is none to be asked.
 */
const rowsIn = async (app: ElectronApplication): Promise<unknown> =>
  await app.evaluate(async ({ BrowserWindow }) =>
    await BrowserWindow.getAllWindows()[0]?.webContents.executeJavaScript('document.querySelectorAll(".track-row").length')
      .catch(() =>
        null))

const hang = async (app: ElectronApplication): Promise<void> =>
  await app.evaluate(({ BrowserWindow }) => {
    void BrowserWindow.getAllWindows()[0]?.webContents.executeJavaScript('for (;;);')
  })

// The window has no frame of its own: with the page gone there is nothing to see.
test('comes back when its page crashes', async ({ running: { app }}) => {
  expect(await rowsIn(app)).toBe(5)

  await app.evaluate(async ({ BrowserWindow }) => {
    const contents = BrowserWindow.getAllWindows()[0]?.webContents
    await new Promise<void>(resolve => {
      contents?.once('render-process-gone', () =>
        resolve())
      contents?.forcefullyCrashRenderer()
    })
  })
  await expect.poll(() =>
    rowsIn(app)).toBe(5)
})

// The page draws the frame of its window, and is asked before that is closed.
test('starts over, and can be left, when its page hangs', async ({ running: { app }}) => {
  await hang(app)
  await app.evaluate(({ BrowserWindow, dialog }) => {
    dialog.showMessageBox = async () =>
      ({ response: 1, checkboxChecked: false })
    // Which Chromium says after half a minute.
    BrowserWindow.getAllWindows()[0]?.emit('unresponsive')
  })
  await expect.poll(() =>
    rowsIn(app), { timeout: 30_000 }).toBe(5)

  const hasClosed = app.waitForEvent('close')
  await hang(app)
  await app.evaluate(({ app: self }) =>
    self.quit()).catch(() => {
    // It may be gone before it can say so.
  })
  await hasClosed
})

// A drive on the network that has stopped answering, as far as whoever reads from it can tell.
test('plays what is elsewhere, and can be left, with a drive that does not answer', async ({ running: { app, page }, sandbox }) => {
  // What there is to play one with is not to be had there.
  test.skip(process.platform === 'win32')

  const quiet = Array.from({ length: 8 }, (_, i) =>
    path.join(sandbox.root, `quiet-${i}`))
  // The words of the first song are on it as well, which has a worker be stuck.
  const words = path.join(sandbox.music, 'Loud', '01 First.lrc')
  await rm(words)
  await promisify(execFile)('mkfifo', [ ...quiet, words ])
  await app.evaluate((_electron, files) => {
    const { open } = process.getBuiltinModule('node:fs/promises')
    for (const file of files)
      void open(file)
  }, quiet)

  await play(page, 'First')
  await expect.poll(() =>
    position(page)).toBeGreaterThan(0.5)

  const hasClosed = app.waitForEvent('close')
  await app.evaluate(({ app: self }) =>
    self.quit()).catch(() => {
    // It may be gone before it can say so.
  })
  await hasClosed
})

// Its windows close at once, and what is left to write is written unseen.
test('is back for whoever starts it again while it is still finishing', async ({ running: { app, page }, sandbox }) => {
  // There a pipe cannot take the place of a file, for a write that takes as long as one likes.
  test.skip(process.platform === 'win32')

  const song = path.join(sandbox.music, 'Loud', '01 First.wav')
  await rm(song)
  await promisify(execFile)('mkfifo', [ song ])
  await page.evaluate(id => {
    window.electronAPI!.updateTracks([ id ], { title: 'Edited' }, true).catch(() => {})
  }, song)

  const windows = async () =>
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().length)
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0]?.close())
  await expect.poll(windows).toBe(0)

  // As the system says it to the one that is running.
  await app.evaluate(({ app: self }) =>
    self.emit('second-instance', {}, [], ''))
  await expect.poll(() =>
    rowsIn(app)).toBeGreaterThan(0)

  // Whoever reads from the pipe has been let go of, and with that the app has nothing left to finish.
  await promisify(execFile)('sh', [ '-c', ': > "$0"', song ])
  await setTimeout(1000)
  expect(await windows()).toBe(1)
})

test('is gone at once when it is quit as soon as it has started', async ({ sandbox }) => {
  // There a signal ends it on the spot, whatever it would have done by itself.
  test.skip(process.platform === 'win32')

  const app  = startAlone(sandbox)
  const exit = once(app, 'exit')
  try {
    for await (const output of app.stdout!)
      if (String(output).includes('window shown'))
        break

    app.kill('SIGTERM')

    const [ code ] = await Promise.race([ exit, setTimeout(5000, [ 'still there' ]) ])
    expect(code).toBe(0)
  }
  finally {
    app.kill('SIGKILL')
  }
})
