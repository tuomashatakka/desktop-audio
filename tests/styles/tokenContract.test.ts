import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CUSTOM_THEME_VARIABLES } from '../../src/app/utils/theme'


const SOURCE = join(__dirname, '../../src')
const STYLES = join(SOURCE, 'app/styles')

const sheets = new Map(readdirSync(STYLES)
  .filter(file =>
    file.endsWith('.css'))
  .map(file =>
    [ file, withoutComments(readFileSync(join(STYLES, file), 'utf8')) ]))

const tokens = sheets.get('tokens.css') ?? ''

/** Blanked rather than removed, so line numbers still hold. */
function withoutComments (css: string): string {
  return css.replace(/\/\*.*?\*\//gs, comment =>
    comment.replace(/[^\n]/g, ' '))
}

/** Every `file:line: text` outside tokens.css that matches. */
const linesMatching = (pattern: RegExp) =>
  [ ...sheets ]
    .filter(([ file ]) =>
      file !== 'tokens.css')
    .flatMap(([ file, css ]) =>
      css.split('\n').flatMap((line, i) =>
        pattern.test(line) ? [ `${file}:${i + 1}: ${line.trim()}` ] : []))

describe('the token contract', () => {
  it('declares everything a custom theme can set', () => {
    for (const name of CUSTOM_THEME_VARIABLES)
      expect(tokens).toContain(`${name}:`)
  })

  it('keeps `:root` in tokens.css, bar what the browser build has to hide', () => {
    expect(linesMatching(/:root\b(?!\[data-runtime)/)).toEqual([])
  })

  it('keeps themes there too, bar a component adjusting itself to a light one', () => {
    expect(linesMatching(/\[data-theme(?!='light'\] &)/)).toEqual([])
  })

  /* One that does is handed down to every element there is with each new song. */
  it('has nothing of the artwork inherited', () => {
    const written    = readFileSync(join(SOURCE, 'app/hooks/useAmbientPalette.ts'), 'utf8').match(/--art-\w+/g) ?? []
    const registered = [ ...tokens.matchAll(/@property (--art-\w+) \{([^}]*)\}/g) ].filter(([ , , body ]) =>
      (/inherits:\s*false/).test(body ?? '')).map(([ , name ]) =>
      name)

    expect(written).not.toEqual([])
    expect(new Set(registered)).toEqual(new Set(written))
  })

  /* A misspelt or deleted token fails silently: the declaration just vanishes. */
  it('uses no custom property that nothing defines', () => {
    const everything = [ ...sheets.values() ].join('\n')
    const scripts    = readdirSync(SOURCE, { recursive: true, encoding: 'utf8' })
      .filter(file =>
        (/\.tsx?$/).test(file))
      .map(file =>
        readFileSync(join(SOURCE, file), 'utf8'))
      .join('\n')

    const undefinedNames = [ ...everything.matchAll(/var\((--[\w-]+)\s*\)/g) ]
      .map(([ , name = '' ]) =>
        name)
      .filter(name =>
        !new RegExp(`${name}['"\`]?\\s*(:|\\{)`).test(everything + scripts) && !scripts.includes(`'${name}'`))

    expect([ ...new Set(undefinedNames) ]).toEqual([])
  })
})
