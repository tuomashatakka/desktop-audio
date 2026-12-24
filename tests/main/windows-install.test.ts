import { describe, expect, it } from 'vitest'
import { registration, removal } from '../../src/main/windows-install'


const FILE_CLASS = 'HKEY_CURRENT_USER\\Software\\Classes\\DesktopAudio.File'

describe('what the registry is told', () => {
  it('names the program and the file, each in quotes: either may have spaces in it', () => {
    const lines = registration('C:\\Some One\\desktop-audio.exe').split('\r\n')

    expect(lines[0]).toBe('Windows Registry Editor Version 5.00')
    expect(lines[lines.indexOf(`[${FILE_CLASS}\\shell\\open\\command]`) + 1])
      .toBe(String.raw `@="\"C:\\Some One\\desktop-audio.exe\" \"%1\""`)
  })

  it('offers the app for what it can play, without taking anything over', () => {
    const contents = registration('x.exe')

    expect(contents).toContain('\\.flac\\OpenWithProgids]\r\n"DesktopAudio.File"=""')
    expect(contents).not.toContain('.wma')
    expect(contents).not.toMatch(/\\\.flac\]/)
  })

  it('takes back all it said', () => {
    expect(removal()).toContain(`[-${FILE_CLASS}]`)
    expect(removal()).toContain('\\.flac\\OpenWithProgids]\r\n"DesktopAudio.File"=-')
  })
})
