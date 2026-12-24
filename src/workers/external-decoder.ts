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

/** What is kept although nobody is reading it: what was just played, and what is next. */
const KEPT = 4

/** A tenth of a second more before each: one and a half in all. */
const RETRIES = 5

/** Hours of music take a while, but not this long. */
const TIMEOUT_MS = 5 * 60 * 1000

/** By file and what it was like, most recently used last. */
const conversions = new Map<string, Conversion>()

/** Ends whatever ffmpeg is still at. */
const quitting = new AbortController()

const run = promisify(execFile)

interface Decoded {
  readonly handle: FileHandle
  readonly folder: string
}

interface Conversion {
  readonly decoded: Promise<Decoded>
  users:            number
}

/** A decoded file, and how to say that one is done with it. */
export interface Lease {
  readonly handle:  FileHandle
  readonly release: () => Promise<void>
}

const isMissing = (error: unknown): boolean =>
  (error as NodeJS.ErrnoException).code === 'ENOENT'

/** Quietly: some systems do not part with a file that is open, and this is asked for again once it is not. */
const discard = async (folder: string, maxRetries = 0): Promise<void> =>
  await rm(folder, { recursive: true, force: true, maxRetries }).catch(() => {})

async function runFfmpeg (args: readonly string[]): Promise<void> {
  for (const ffmpeg of PLACES)
    try {
      await run(ffmpeg, args, { timeout: TIMEOUT_MS, windowsHide: true, signal: quitting.signal })
      return
    }
    catch (error) {
      if (!isMissing(error))
        throw error
    }
  throw new Error('ffmpeg is not installed')
}

async function convert (filePath: string): Promise<Decoded> {
  const folder = await mkdtemp(path.join(tmpdir(), 'desktop-audio-'))
  const output = path.join(folder, 'decoded.wav')

  try {
    // Only ever a file: ffmpeg would follow an address in one to anywhere.
    await runFfmpeg([
      '-nostdin', '-v', 'error', '-protocol_whitelist', 'file', '-i', `file:${filePath}`,
      '-map', '0:a:0', '-c:a', 'pcm_s16le', '-f', 'wav', output,
    ])

    const handle = await open(output)
    // What is open stays readable, and nothing is left of it once it no longer is.
    await discard(folder)
    return { folder, handle }
  }
  catch (error) {
    // A moment may pass before an ffmpeg that was told to stop has let go of it.
    await discard(folder, RETRIES)
    throw error
  }
}

/** Lets go of the oldest there is no use for, past the few that are kept. */
function tidy (): void {
  const idle = [ ...conversions ].filter(([ , { users }]) =>
    users === 0)

  for (const [ key, { decoded }] of idle.slice(0, Math.max(0, idle.length - KEPT))) {
    conversions.delete(key)
    decoded.then(async ({ handle, folder }) => {
      await handle.close()
      await discard(folder)
    }).catch(() => {
      // It never came to anything, so there is nothing to let go of.
    })
  }
}

/** The file as a WAV file, open. Rejects if that cannot be had. */
export async function decodeExternally (filePath: string): Promise<Lease> {
  const { mtimeMs, size } = await stat(filePath)
  const key               = JSON.stringify([ filePath, mtimeMs, size ])
  const conversion        = conversions.get(key) ?? { decoded: convert(filePath), users: 0 }

  conversion.users++
  conversions.delete(key)
  conversions.set(key, conversion)

  try {
    const { handle } = await conversion.decoded
    return {
      handle,
      release: async () => {
        conversion.users--
        tidy()
      },
    }
  }
  catch (error) {
    // It is tried again the next time: ffmpeg may be installed by then.
    if (conversions.get(key) === conversion)
      conversions.delete(key)
    throw error
  }
}

/** Gives up on what is being converted, or ffmpeg would go on with it after the app has gone. */
export async function stopDecoding (): Promise<void> {
  quitting.abort()
  await Promise.allSettled(Array.from(conversions.values(), async ({ decoded }) =>
    await decoded))
}
