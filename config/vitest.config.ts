import path from 'node:path'
import { defineConfig } from 'vitest/config'


/**
 * This file lives in config/, so `root` is pinned back to the repository root.
 * Every glob below then stays repo-relative and reads the same as it would if
 * the config still sat at the top level.
 */
const projectRoot = path.resolve(__dirname, '..')

/** What runs in the main process and its threads: real files, real SQLite, no DOM. */
const NODE_TESTS = 'tests/{main,workers}/**/*.test.ts'

/** Tests that need a real window live here, and Playwright runs them. */
const E2E = 'tests/e2e/**'

export default defineConfig({
  root: projectRoot,

  test: {
    globals: true,

    // Some listen to whole songs, and a build machine may be several times as slow as this one.
    // The disks of the machines that there are for Windows take their time.
    testTimeout: process.platform === 'win32' ? 60_000 : 20_000,

    projects: [
      {
        extends: true,
        test:    {
          name:    'node',
          include: [ NODE_TESTS ],
        },
      },
      {
        extends: true,
        test:    {
          name:        'dom',
          environment: 'jsdom',
          setupFiles:  [ './tests/setup.ts' ],
          include:     [ 'tests/**/*.test.{ts,tsx}' ],
          exclude:     [ NODE_TESTS, E2E ],
        },
      },
    ],

    coverage: {
      provider:         'v8',
      reporter:         [ 'text', 'html', [ 'lcov', { file: 'lcov.info' }], [ 'clover', { file: 'clover.xml' }]],
      reportsDirectory: './coverage',
      reportOnFailure:  true,
      include:          [ 'src/**/*.{ts,tsx}' ],
      exclude:          [ 'src/**/*.d.ts' ],
      thresholds:       {
        statements: 35,
        branches:   30,
        functions:  35,
        lines:      35,
      },
    },
  },
})
