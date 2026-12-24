/** A small, real music library, made fresh for each test. */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { writePicture, writeTags } from '../../src/workers/tag-writer'
import { COVER, makeAiff, silentMp3, toneWav } from '../helpers/audioFiles'


/** Long enough that a track never ends in the middle of a test about something else. */
const LONG_S = 60

/** Short enough to wait for the end of. */
const SHORT_S = 3

const AIFF_RATE = 44_100

/** Few enough that a book of them is quickly made. */
const BOOK_RATE = 4000

const TRACKS = [
  { file: 'Loud/01 First.wav', title: 'First', artist: 'Xylo', album: 'Loud', trackNumber: 1, seconds: LONG_S },
  { file: 'Loud/02 Second.wav', title: 'Second', artist: 'Xylo', album: 'Loud', trackNumber: 2, seconds: LONG_S },
  { file: 'Quiet/01 Third.wav', title: 'Third', artist: 'Yarrow', album: 'Quiet', trackNumber: 1, seconds: SHORT_S },
  { file: 'Quiet/02 Fourth.wav', title: 'Fourth', artist: 'Yarrow', album: 'Quiet', trackNumber: 2, seconds: LONG_S },
] as const

export interface Sandbox {
  readonly root:    string
  readonly music:   string
  readonly profile: string
  readonly cleanUp: () => Promise<void>
}

async function put (file: string, content: Buffer): Promise<string> {
  await mkdir(path.dirname(file), { recursive: true })
  await writeFile(file, content)
  return file
}

export async function createSandbox (): Promise<Sandbox> {
  const root  = await mkdtemp(path.join(tmpdir(), 'desktop-audio-e2e-'))
  const music = path.join(root, 'music')

  for (const [ i, { file, seconds, ...tags }] of TRACKS.entries()) {
    const target = await put(path.join(music, file), toneWav(seconds, 220 * (i + 1)))
    await writeTags(target, tags)
    await writePicture(target, { mime: 'image/png', data: COVER })
  }

  await put(path.join(music, 'Loud/01 First.lrc'), Buffer.from('[00:00.00]One\n[00:30.00]Two\n'))
  await put(path.join(music, 'Fifth.aif'), makeAiff(Array.from({ length: AIFF_RATE * SHORT_S }, (_, i) =>
    Math.round(Math.sin(i / 20) * 8000))))

  return {
    root,
    music,
    profile: path.join(root, 'profile'),
    cleanUp: async () =>
      await rm(root, { recursive: true, force: true, maxRetries: 5 }),
  }
}

/** One recording as loud as they come and one that is not, 24 dB apart. */
export async function fillWithExtremes (music: string): Promise<void> {
  for (const [ title, amplitude ] of [[ 'Shouted', 28_000 ], [ 'Whispered', 1767 ]] as const)
    await writeTags(await put(path.join(music, `${title}.wav`), toneWav(LONG_S, 440, amplitude)), { title })
}

/** Something one does not hear in one go: twenty-five minutes, in as few bytes as that takes. */
export async function putBook (music: string): Promise<void> {
  await put(path.join(music, 'Someone - The Book.wav'), toneWav(25 * 60, 220, 8000, BOOK_RATE))
}

/** Many small files, for finding out what a library of them does to the app. */
export async function fillWithTracks (music: string, count: number, artists = 40): Promise<void> {
  const mp3 = silentMp3()

  for (let i = 0; i < count; i++)
    await put(path.join(music, `Artist ${i % artists}`, `Album ${i % 200}`, `${i} Song ${i}.mp3`), mp3)
}
