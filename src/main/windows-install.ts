/**
 * Being offered under *Open with* on Windows.
 *
 * The installer has no way to say which files an app is for, but it starts the app once
 * after installing it and once before removing it. That is when this writes to the
 * registry, for the one user it was installed for — and never as the default for
 * anything, which is not an app's to decide.
 */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { PLAYABLE_EXTENSIONS } from '../shared/audio-files'
import { log } from './log'


const CLASSES = 'HKEY_CURRENT_USER\\Software\\Classes'

/** What the registry knows the app's files by. */
const FILE_CLASS = 'DesktopAudio.File'

/** A string as a `.reg` file has it. */
const quoted = (text: string): string =>
  `"${text.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`

/** `change` is made to the list of apps for each kind of file. */
const forEachExtension = (change: string): readonly string[] =>
  PLAYABLE_EXTENSIONS.flatMap(extension =>
    [ `[${CLASSES}\\${extension}\\OpenWithProgids]`, `"${FILE_CLASS}"=${change}`, '' ])

const registryFile = (lines: readonly string[]): string =>
  [ 'Windows Registry Editor Version 5.00', '', ...lines, '' ].join('\r\n')

/** @param executable What to start, wherever the current version is. */
export const registration = (executable: string): string =>
  registryFile([
    `[${CLASSES}\\${FILE_CLASS}]`,
    `@=${quoted('Audio')}`,
    '',
    `[${CLASSES}\\${FILE_CLASS}\\DefaultIcon]`,
    `@=${quoted(`"${executable}",0`)}`,
    '',
    `[${CLASSES}\\${FILE_CLASS}\\shell\\open\\command]`,
    `@=${quoted(`"${executable}" "%1"`)}`,
    '',
    ...forEachExtension(quoted('')),
  ])

export const removal = (): string =>
  registryFile([ `[-${CLASSES}\\${FILE_CLASS}]`, '', ...forEachExtension('-') ])

/** All in one go, and in one go is fine: there is no window to keep waiting. */
function importIntoRegistry (contents: string): void {
  const folder = mkdtempSync(path.join(tmpdir(), 'desktop-audio-'))
  const file   = path.join(folder, 'files.reg')

  try {
    writeFileSync(file, `\uFEFF${contents}`, 'utf16le')
    execFileSync('reg.exe', [ 'import', file ], { windowsHide: true })
  }
  finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

/** For when the installer has started the app; does nothing for any other start. */
export function followInstaller (event: string | undefined, executable: string): void {
  // Each version has a folder of its own. What is beside those starts the newest.
  const launcher = path.win32.resolve(path.win32.dirname(executable), '..', path.win32.basename(executable))

  try {
    if (event === '--squirrel-install' || event === '--squirrel-updated')
      importIntoRegistry(registration(launcher))
    else if (event === '--squirrel-uninstall')
      importIntoRegistry(removal())
  }
  catch (error) {
    // Being installed matters more than being on a list.
    log.error(`could not tell Windows which files this app opens — ${String(error)}`)
  }
}
