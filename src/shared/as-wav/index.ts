/**
 * Files Chromium cannot play, as WAV files that it can.
 *
 * Nothing is converted ahead of time and nothing is written anywhere: what is opened
 * here knows how large the WAV would be, and makes whichever part of it is read. So it
 * starts at once, and seeking works.
 */
import { extensionOf, needsFfmpeg } from '../audio-files'
import { openAiff } from './aiff'
import { openAlac } from './alac'
import type { RandomAccess } from './random-access'
import { bytesPerFrame, wavOf } from './wav'


export type { RandomAccess } from './random-access'

/** By extension, as far as that can tell: most `.m4a` files are AAC, which plays as it is. */
const OPENERS = {
  '.aif':  openAiff,
  '.aiff': openAiff,
  '.m4a':  openAlac,
  '.m4b':  openAlac,
} as const

const openerOf = (fileName: string) =>
  OPENERS[extensionOf(fileName) as keyof typeof OPENERS] as typeof OPENERS[keyof typeof OPENERS] | undefined

/** Whether a file has to be looked at to know if it can be played as it is. */
export const mayNeedWav = (fileName: string): boolean =>
  openerOf(fileName) !== undefined || needsFfmpeg(fileName)

/** `null` when it is not one of these, and is best left as it is. */
export async function openAsWav (fileName: string, file: RandomAccess): Promise<RandomAccess | null> {
  const pcm = await openerOf(fileName)?.(file)
  return pcm && bytesPerFrame(pcm) > 0 && pcm.sampleRate > 0 ? wavOf(pcm) : null
}
