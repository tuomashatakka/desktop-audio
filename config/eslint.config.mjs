import path from 'node:path'
import config from '@tuomashatakka/eslint-config'


/** This file lives in config/, so the tsconfig root climbs one level. */
const projectRoot = path.resolve(import.meta.dirname, '..')

/** What the CSS parser does not know yet. */
const cssSyntax = {
  properties: {
    // Electron's own, for what the window can be dragged by.
    '-webkit-app-region': 'drag | no-drag',
    'appearance':         'none | auto | base-select | <compat-auto> | <compat-special>',
    'container-type':     'normal | [ [ size | inline-size ] || scroll-state ]',
  },
  features: { container: {
    'scroll-state' () {
      return this.Declaration()
    },
  }},
}

export default [
  { ignores: [ '.vite/**', 'dist/**', 'coverage/**', 'src/app/index.js' ]},

  ...config,

  // Type-aware linting needs the project's tsconfig; the shared config leaves
  // this to the consumer because it cannot know where the tsconfig lives.
  {
    files:           [ 'src/**/*.{ts,tsx}' ],
    languageOptions: { parserOptions: { project: true, tsconfigRootDir: projectRoot }},
  },

  {
    files:           [ '**/*.css' ],
    languageOptions: { customSyntax: cssSyntax },
    rules:           {
      // The one browser this runs in ships with it; see the `target` in vite.
      'css/use-baseline':          'off',
      // The CSS parser here cannot read a rule nested in a nested `@container`.
      'css-strict/prefer-nesting': [ 'warn', { atRules: false }],
    },
  },
]
