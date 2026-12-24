import { needsFfmpeg } from '../../../shared/audio-files'
import { messageOf } from '../../../shared/errors'
import { isNamed } from '../../utils/errors'
import type { Track } from '../types'


/**
 * Why a track did not play. An element that finds no file and one that finds a file
 * it cannot decode say the same thing, so the file is asked for once more.
 */
export async function reasonFor ({ path }: Track, error: unknown, url: string | null): Promise<string> {
  if (error && !isNamed(error, 'NotSupportedError'))
    return messageOf(error)

  try {
    const { ok, body } = await fetch(url ?? '', { headers: { Range: 'bytes=0-0' }})
    await body?.cancel()
    if (ok)
      return needsFfmpeg(path)
        ? 'that takes ffmpeg, which is not installed or could not read it'
        : 'its format is not one this app can play'
  }
  catch {
    // Nothing there to answer.
  }
  return 'its file could not be read'
}
