/**
 * The packaged app, started as a user starts it.
 *
 * This is where a bundle that forgot a file shows: a worker that was not
 * shipped, a preload that is not where the window looks for it, a codec or a
 * database that only existed in `node_modules`.
 */
import { execFile, spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { copyFile, rm } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { chromium } from '@playwright/test'
import type { Page } from '@playwright/test'
import { configure, expect, LAUNCH_FLAGS, position, row, test } from './app'


const run = promisify(execFile)

const LOSSLESS = path.resolve('tests/fixtures/audio/alac.m4a')

const OUT = path.join(__dirname, '..', '..', 'out')

/** Where Forge puts the executable inside `out/<name>-<platform>-<arch>`. */
function findExecutable (): string {
  const folder = readdirSync(OUT, { withFileTypes: true }).find(entry =>
    entry.isDirectory() && entry.name.endsWith(`-${process.platform}-${process.arch}`))
  if (!folder)
    throw new Error('nothing has been packaged for this machine — run `bun run package` first')

  const name = folder.name.replace(`-${process.platform}-${process.arch}`, '')
  const base = path.join(OUT, folder.name)

  switch (process.platform) {
    case 'darwin': return path.join(base, `${name}.app`, 'Contents', 'MacOS', name)
    case 'win32': return path.join(base, `${name}.exe`)
    default: return path.join(base, name)
  }
}

/** Resolves with the debugger's address once Chromium has announced it. */
const debuggerOf = async (child: ChildProcess): Promise<string> =>
  await new Promise((resolve, reject) => {
    let output = ''

    child.stderr?.on('data', (chunk: Buffer) => {
      output += chunk.toString()

      const [ , address ] = (/DevTools listening on (ws:\S+)/).exec(output) ?? []
      if (address)
        resolve(address)
    })
    child.once('exit', code =>
      reject(new Error(`the app exited with ${String(code)} before it had a window\n${output}`)))
  })

async function windowOf (address: string): Promise<Page> {
  const browser     = await chromium.connectOverCDP(address)
  const [ context ] = browser.contexts()
  const page        = context?.pages()[0] ?? await context?.waitForEvent('page')
  if (!page)
    throw new Error('the app opened no window')
  return page
}

/** What the system does when a file is opened with an app that is already running. */
async function openWith (executable: string, flags: readonly string[], file: string): Promise<void> {
  if (process.platform === 'darwin')
    await run('open', [ '-a', path.resolve(executable, '..', '..', '..'), file ])
  else
    await run(executable, [ ...flags, file ])
}

test('starts, scans a folder, and plays from it and from outside of it', async ({ sandbox }) => {
  const executable = findExecutable()
  const flags      = [ ...LAUNCH_FLAGS, `--user-data-dir=${sandbox.profile}` ]
  const child      = spawn(executable, [ ...flags, '--remote-debugging-port=0' ])

  try {
    const page = await windowOf(await debuggerOf(child))
    await page.waitForSelector('.app-shell')
    await configure(page, sandbox.music)
    await expect(page.locator('.track-row')).toHaveCount(5)

    await row(page, 'First').dblclick()
    await expect.poll(async () =>
      await position(page)).toBeGreaterThan(0.5)
    await expect(page.locator('.player-overlay .waveform-progress')).toHaveAttribute('data-loaded', 'true')

    // Decoded by a worker of its own, which has to have been packaged as well.
    await openWith(executable, flags, LOSSLESS)
    await expect(page.locator('.player-overlay .player-info')).toContainText('alac')
    await expect.poll(async () =>
      await position(page)).toBeGreaterThan(0.1)
  }
  finally {
    child.kill()
  }
})

/** What the installer does around installing and removing the app, short of doing either. */
test('is offered for audio files on Windows once installed, and not any more once removed', async () => {
  test.skip(process.platform !== 'win32')

  const executable = findExecutable()
  const query      = async (key: string, ...value: readonly string[]) =>
    (await run('reg.exe', [ 'query', `HKCU\\Software\\Classes\\${key}`, ...value ])).stdout

  // The app has the installer's own tool make its shortcuts. Any program will do.
  const updater = path.join(OUT, 'Update.exe')
  await copyFile(path.join(process.env.SystemRoot!, 'System32', 'where.exe'), updater)

  try {
    await run(executable, [ '--squirrel-install', '1.0.0' ])

    const command = await query('DesktopAudio.File\\shell\\open\\command', '/ve')
    expect(command).toContain(`"${path.join(OUT, path.basename(executable))}" "%1"`)
    expect(await query('.flac\\OpenWithProgids')).toContain('DesktopAudio.File')

    await run(executable, [ '--squirrel-uninstall', '1.0.0' ])
    await expect(query('DesktopAudio.File')).rejects.toThrow()
    expect(await query('.flac\\OpenWithProgids')).not.toContain('DesktopAudio.File')
  }
  finally {
    await rm(updater, { force: true })
  }
})
