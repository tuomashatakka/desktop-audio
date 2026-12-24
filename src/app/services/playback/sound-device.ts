import { wavOf } from '../../../shared/as-wav/wav'


/** A tenth of a second of nothing. */
const SILENCE = { channels: 1, bitsPerSample: 16, sampleRate: 8000, size: 1600 } as const

/**
 * Have the system open its sound device, without waiting for it.
 *
 * The first `AudioContext` of a page stops everything for as long as that takes, which
 * is a few frames. An `<audio>` element does not, and once it has played anything —
 * even this — the context costs next to nothing.
 *
 * @param deviceId Which one; empty for whichever the system uses.
 * @returns Whether it did. A browser may not let a page play before it is clicked.
 */
export async function wakeSoundDevice (deviceId: string): Promise<boolean> {
  const wav = wavOf({ ...SILENCE,
    read: async (_position, length) =>
      new Uint8Array(length) })
  const url = URL.createObjectURL(new Blob([ await wav.read(0, wav.size), await wav.read(wav.size - SILENCE.size, SILENCE.size) ], { type: 'audio/wav' }))

  const audio  = new Audio(url)
  audio.volume = 0
  try {
    if (deviceId)
      await audio.setSinkId(deviceId)
    await audio.play()
    return true
  }
  catch {
    return false
  }
  finally {
    audio.addEventListener('ended', () =>
      URL.revokeObjectURL(url), { once: true })
  }
}
