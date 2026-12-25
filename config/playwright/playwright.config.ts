import path from 'node:path'
import { defineConfig } from '@playwright/test'


/** This file lives in config/playwright/, two levels below the repo root. */
const projectRoot = path.resolve(__dirname, '..', '..')

const isCi = Boolean(process.env.CI)

/**
 * The app itself, in Electron, over files made for the occasion.
 *
 * - `app` drives the bundles in `.vite/`, through Electron's own test hooks.
 * - `packaged` starts what `electron-forge package` made, exactly as a user
 *   would. The security fuses lock the test hooks out of that one, so it is
 *   looked at from outside and asked less.
 *
 * Neither needs a browser installed. Both need `bun run package` first, and a
 * display: `xvfb-run` where there is none.
 */
export default defineConfig({
  testDir:    path.join(projectRoot, 'tests/e2e'),
  outputDir:  path.join(projectRoot, 'test-results'),
  timeout:    60_000,
  expect:     { timeout: 15_000 },
  workers:    1,
  forbidOnly: isCi,
  retries:    isCi ? 1 : 0,
  reporter:   isCi ? [[ 'list' ], [ 'github' ]] : 'list',
  use:        { trace: isCi ? 'retain-on-failure' : 'off' },
  projects:   [
    { name: 'app', testMatch: [ 'app.e2e.ts', 'lists.e2e.ts', 'life.e2e.ts', 'shapes.e2e.ts' ]},
    { name: 'packaged', testMatch: 'packaged.e2e.ts' },
  ],
})
