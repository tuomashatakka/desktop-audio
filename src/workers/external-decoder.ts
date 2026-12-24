/**
 * Decoding by ffmpeg, for what nothing in this app can: WMA, above all.
 *
 * It is not shipped, only used where it is installed. It converts a whole file at a
 * time, which takes about a second for a song; the last few are kept, because one song
 * is asked for many times over — by the player, for its waveform, for its chords.
 */
import { execFile } from 'node:child_process'
import { mkdtemp, open, rm, stat } from 'node:fs/promises'
import type { FileHandle } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'


/** An app that is started from the Dock is not told where Homebrew keeps things. */
const PLACES = [ 'ffmpeg', '/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg' ]

/** What is playing and what is next, with one to spare for either. */
const KEPT = 4

/** Hours of music take a while, but not this long. */
const TIMEOUT_MS = 5 * 60 * 1000

/** By file and what it was like, most recently used last. */
const converted = new Map<string, Promise<FileHandle>>()

const run = promisify(execFile)

const isMissing = (error: unknown): boolean =>
  (error as NodeJS.ErrnoException).code === 'ENOENT'

async function runFfmpeg (args: readonly string[]): Promise<void> {
  for (const ffmpeg of PLACES)
    try {
      await run(ffmpeg, args, { timeout: TIMEOUT_MS, windowsHide: true })
      return
    }
    catch (error) {
      if (!isMissing(error))
        throw error
    }
  throw new Error('ffmpeg is not installed')
}

async function convert (filePath: string): Promise<FileHandle> {
  const folder = await mkdtemp(path.join(tmpdir(), 'desktop-audio-'))
  const output = path.join(folder, 'decoded.wav')

  try {
    // Only ever a file: ffmpeg would follow an address in one to anywhere.
    await runFfmpeg([
      '-nostdin', '-v', 'error', '-protocol_whitelist', 'file', '-i', `file:${filePath}`,
      '-map', '0:a:0', '-c:a', 'pcm_s16le', '-f', 'wav', output,
    ])
    return await open(output)
  }
  finally {
    // What is open stays readable, and is gone for good once it no longer is, however
    // the app may end.
    await rm(folder, { recursive: true, force: true })
  }
}

/** The file as a WAV file, open. It is not for the caller to close. Rejects if that cannot be had. */
export async function decodeExternally (filePath: string): Promise<FileHandle> {
  const { mtimeMs, size } = await stat(filePath)
  const key               = JSON.stringify([ filePath, mtimeMs, size ])
  const wav               = converted.get(key) ?? convert(filePath)

  converted.delete(key)
  converted.set(key, wav)
  // One that failed is tried again: ffmpeg may be installed by then.
  wav.catch(() =>
    converted.delete(key))

  for (const [ oldest, handle ] of [ ...converted ].slice(0, -KEPT)) {
    converted.delete(oldest)
    void handle.then(file =>
      file.close())
  }

  return await wav
}
