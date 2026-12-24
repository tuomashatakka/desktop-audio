/** Audio files small enough to make on the spot. */

/** MPEG-1 Layer III, 128 kbit/s, 44.1 kHz: 26 ms of silence per frame. */
const MP3_FRAME_SIZE = 417
const MP3_HEADER     = [ 0xff, 0xfb, 0x90, 0x00 ]

/** A 1×1 PNG, as the bytes of some cover. */
export const COVER = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
)

const WAV_RATE        = 22_050
const WAV_HEADER_SIZE = 44
const TONE_AMPLITUDE  = 12_000

/** A real, if very quiet, MP3. */
export function silentMp3 (frames = 40): Buffer {
  const frame = Buffer.alloc(MP3_FRAME_SIZE)
  frame.set(MP3_HEADER)
  return Buffer.concat(Array.from({ length: frames }, () =>
    frame))
}

/** One uncompressed AIFF chunk, padded to an even length. */
function chunk (id: string, body: Buffer): Buffer {
  const header = Buffer.alloc(8)
  header.write(id)
  header.writeUInt32BE(body.length, 4)
  return Buffer.concat([ header, body, Buffer.alloc(body.length % 2) ])
}

/** 16-bit mono AIFF at 44.1 kHz, holding exactly `samples`. */
export function makeAiff (samples: readonly number[]): Buffer {
  const comm = Buffer.alloc(18)
  comm.writeUInt16BE(1, 0)
  comm.writeUInt32BE(samples.length, 2)
  comm.writeUInt16BE(16, 6)
  // 44100 as an 80-bit extended float.
  comm.set([ 0x40, 0x0e, 0xac, 0x44 ], 8)

  const sound = Buffer.alloc(8 + samples.length * 2)
  samples.forEach((sample, i) =>
    sound.writeInt16BE(sample, 8 + i * 2))

  const body   = Buffer.concat([ Buffer.from('AIFF'), chunk('COMM', comm), chunk('SSND', sound) ])
  return chunk('FORM', body)
}

/** A tone as 16-bit mono WAV: something every build of Chromium can decode. */
export function toneWav (seconds: number, hz = 440, amplitude = TONE_AMPLITUDE, rate = WAV_RATE): Buffer {
  const count = Math.round(seconds * rate)
  const wav   = Buffer.alloc(WAV_HEADER_SIZE + count * 2)

  wav.write('RIFF', 0)
  wav.writeUInt32LE(wav.length - 8, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(rate, 24)
  wav.writeUInt32LE(rate * 2, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(count * 2, 40)

  for (let i = 0; i < count; i++)
    wav.writeInt16LE(Math.round(Math.sin(2 * Math.PI * hz * i / rate) * amplitude), WAV_HEADER_SIZE + i * 2)

  return wav
}
