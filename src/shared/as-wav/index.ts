/**
 * Files Chromium cannot play, as WAV files that it can.
 *
 * Nothing is converted ahead of time and nothing is written anywhere: what is opened
 * here knows how large the WAV would be, and makes whichever part of it is read. So it
 * starts at once, and seeking works.
 */
import { extensionOf } from '../audio-files'
import { openAiff } from './aiff'
import { openAlac } from './alac'
import type { RandomAccess } from './random-access'
import { wavOf } from './wav'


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

/** Whether {@link openAsWav} has to look at a file to know if it is one of its own. */
export const mayNeedWav = (fileName: string): boolean =>
  openerOf(fileName) !== undefined

/** `null` when it is not one of these, and is best left as it is. */
export async function openAsWav (fileName: string, file: RandomAccess): Promise<RandomAccess | null> {
  const pcm = await openerOf(fileName)?.(file)
  return pcm ? wavOf(pcm) : null
}
