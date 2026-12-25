/** Starting the app on a profile of its own, with a library already configured. */
import { execFile, spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import path from 'node:path'
import { promisify } from 'node:util'
import { _electron, expect, test as base } from '@playwright/test'
import type { ElectronApplication, Locator, Page } from '@playwright/test'
import electronPath from 'electron'
import type { Settings } from '../../src/app/services/settings'
import { createSandbox } from './music'
import type { Sandbox } from './music'


const PROJECT_ROOT = path.join(__dirname, '..', '..')

/**
 * What a test machine lacks: user namespaces to build a sandbox from on Linux,
 * someone to answer a keychain prompt on a Mac, and a sound card anywhere.
 */
export const LAUNCH_FLAGS = [
  '--disable-audio-output',
  '--use-mock-keychain',
  ...process.platform === 'linux' ? [ '--no-sandbox' ] : [],
]

export const test = base.extend<Fixtures>({
  sandbox: async ({}, provide) => {
    const sandbox = await createSandbox()
    await provide(sandbox)
    await sandbox.cleanUp()
  },

  running: async ({ sandbox }, provide) => {
    const running            = await start(sandbox)
    const problems: string[] = []
    running.page.on('pageerror', error =>
      problems.push(String(error)))

    await configure(running.page, sandbox.music)
    await expect(running.page.locator('.track-row')).toHaveCount(5)
    await provide(running)

    await running.app.close().catch(() => {})
    expect(problems).toEqual([])
  },
})

export interface RunningApp {
  readonly app:  ElectronApplication
  readonly page: Page

  /** Quit and start again on the same profile, to open some files perhaps. */
  readonly restart: (...files: readonly string[]) => Promise<RunningApp>
}

interface Fixtures {
  readonly sandbox: Sandbox

  /** The app with its library scanned and on screen. */
  readonly running: RunningApp
}

const argumentsFor = ({ profile }: Sandbox, files: readonly string[]) =>
  [ ...LAUNCH_FLAGS, `--user-data-dir=${profile}`, PROJECT_ROOT, ...files ]

/** What the system does to open files with an app that is running: start it again. */
export async function openWith (sandbox: Sandbox, ...files: readonly string[]): Promise<void> {
  await promisify(execFile)(electronPath as unknown as string, argumentsFor(sandbox, files))
}

/** Starts the app with nobody attached to it, who would have a say in when it ends. */
export const startAlone = (sandbox: Sandbox): ChildProcess =>
  spawn(electronPath as unknown as string, argumentsFor(sandbox, []), { stdio: [ 'ignore', 'pipe', 'pipe' ]})

async function launch (sandbox: Sandbox, files: readonly string[]): Promise<Pick<RunningApp, 'app' | 'page'>> {
  const app  = await _electron.launch({ args: argumentsFor(sandbox, files) })
  const page = await app.firstWindow()
  await page.waitForSelector('.app-shell')

  return { app, page }
}

async function start (sandbox: Sandbox, files: readonly string[] = []): Promise<RunningApp> {
  const { app, page } = await launch(sandbox, files)
  // `close` waits for an exit that the app may beat it to.
  const quit          = async () =>
    await app.close().catch(() => {})

  return { app,
    page,
    restart: async (...opening) => {
      await quit()
      return await start(sandbox, opening)
    } }
}

/** Point the app at `folder`, the way an earlier session would have left it. */
export async function configure (page: Page, folder: string, settings: Partial<Settings> = {}): Promise<void> {
  // A first run writes its settings a moment after it starts, over anything
  // that was put there before it had. Not asked for with every frame, as is the custom: a
  // window that something else is in front of may not have any.
  await page.waitForFunction(() =>
    localStorage.getItem('desktop-audio-settings') !== null, null, { polling: 100 })
  await page.evaluate(stored =>
    localStorage.setItem('desktop-audio-settings', stored), JSON.stringify({ libraryPaths: [ folder ], ...settings }))
  await page.reload()
}

/** Waits until nothing in it is sliding, growing or fading any more, as where it is can be told only then. */
export const atRest = async (locator: Locator): Promise<void> =>
  await locator.evaluate(async element => {
    await Promise.allSettled(element.getAnimations({ subtree: true })
      .filter(animation =>
        animation instanceof CSSTransition)
      .map(({ finished }) =>
        finished))
  })

/** Whether it was open already or not. Until it has slid in, everything beside it is on the move. */
export async function openSidebar (page: Page): Promise<void> {
  const shell = page.locator('.app-shell')
  await shell.waitFor()
  if (await shell.getAttribute('data-sidebar-open') === null)
    await page.locator('.menu-toggle').click()
  await expect(shell).toHaveAttribute('data-sidebar-open')
  await atRest(shell)
}

export { expect }

export const row = (page: Page, title: string) =>
  page.locator('.track-row', { hasText: title })

/** Seconds into the current track, as the player says. */
export const position = async (page: Page): Promise<number> =>
  await page.locator('.app-player .waveform-input').evaluate(input =>
    (input as HTMLInputElement).valueAsNumber)

/** Something to choose in the menu that is open. */
export const menuItem = (page: Page, name: string | RegExp) =>
  page.locator('.popover-panel:popover-open').getByRole('button', { name })

/** Start `title` and get the player out of the way again. */
export async function play (page: Page, title: string): Promise<void> {
  await row(page, title).dblclick()
  await expect(page.locator('.player-overlay')).toHaveAttribute('open', '')
  await page.keyboard.press('Escape')
  await expect(page.locator('.player-overlay')).not.toHaveAttribute('open', '')
}
