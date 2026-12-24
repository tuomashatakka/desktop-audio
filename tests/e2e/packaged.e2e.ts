/**
 * The packaged app, started as a user starts it.
 *
 * This is where a bundle that forgot a file shows: a worker that was not
 * shipped, a preload that is not where the window looks for it, a codec or a
 * database that only existed in `node_modules`.
 */
import { spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { readdirSync } from 'node:fs'
import path from 'node:path'
import { chromium } from '@playwright/test'
import type { Page } from '@playwright/test'
import { configure, expect, LAUNCH_FLAGS, position, row, test } from './app'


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

test('starts, scans a folder and plays from it', async ({ sandbox }) => {
  const child = spawn(findExecutable(), [ ...LAUNCH_FLAGS, `--user-data-dir=${sandbox.profile}`, '--remote-debugging-port=0' ])

  try {
    const page = await windowOf(await debuggerOf(child))
    await page.waitForSelector('.app-shell')
    await configure(page, sandbox.music)
    await expect(page.locator('.track-row')).toHaveCount(5)

    await row(page, 'First').dblclick()
    await expect.poll(async () =>
      await position(page)).toBeGreaterThan(0.5)
    await expect(page.locator('.player-overlay .waveform-progress')).toHaveAttribute('data-loaded', 'true')
  }
  finally {
    child.kill()
  }
})
