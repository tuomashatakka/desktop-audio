/**
 * `media://` — how audio and cover art reach the page.
 *
 * The renderer used to ask for a file over IPC, which read the whole thing into
 * the main process, copied it across the bridge and wrapped it in a blob before
 * a single sample could play. Here `<audio>` and `<img>` load a URL and Chromium
 * does what it is good at: range requests, back-pressure, seeking into the
 * middle of a two-hour mix without reading the first half, and decoding images
 * off every thread that matters.
 *
 *     media://track/<percent-encoded path>
 *     media://artwork/<content hash>
 */
import { open } from 'node:fs/promises'
import type { FileHandle } from 'node:fs/promises'
import path from 'node:path'
import { protocol } from 'electron'
import { mayNeedWav } from '../shared/as-wav'
import type { RandomAccess } from '../shared/as-wav'
import type { WorkerClient } from './worker-client'


const SCHEME = 'media'

/** Bytes per read. Large enough that a track is a few hundred wakeups, not thousands. */
const CHUNK_SIZE = 256 * 1024

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  '.mp3':  'audio/mpeg',
  '.m4a':  'audio/mp4',
  '.flac': 'audio/flac',
  '.wav':  'audio/wav',
  '.ogg':  'audio/ogg',
  '.oga':  'audio/ogg',
  '.opus': 'audio/ogg',
  '.aac':  'audio/aac',
  '.webm': 'audio/webm',
  '.wma':  'audio/x-ms-wma',
  '.aif':  'audio/aiff',
  '.aiff': 'audio/aiff',
}

/**
 * Sent with everything. The page is `file://` and this is another origin, so
 * without it `createMediaElementSource` outputs silence rather than samples.
 */
const CORS_HEADERS = { 'Access-Control-Allow-Origin': '*' }

export interface Artwork {
  readonly mime: string
  readonly data: Uint8Array
}

/** Something to serve a range of. */
interface ByteSource extends RandomAccess {
  readonly contentType: string
  readonly close:       () => Promise<void>
}

export interface MediaSources {
  readonly readArtwork: (artId: string) => Promise<Artwork | null>

  /** Decodes what Chromium cannot. */
  readonly wav: WorkerClient
}

interface ByteRange {
  readonly start: number

  /** Inclusive, as in the header it comes from. */
  readonly end: number
}

/** Has to run before the app is ready; Chromium fixes its schemes at startup. */
export function registerMediaScheme (): void {
  protocol.registerSchemesAsPrivileged([{
    scheme:     SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true },
  }])
}

/**
 * The first range of a `Range` header, clamped to the file; `null` for none.
 * `undefined` means the range cannot be satisfied at all.
 */
export function parseRange (header: string | null, size: number): ByteRange | null | undefined {
  const [ , from, to ] = (/^bytes=(\d*)-(\d*)$/).exec(header ?? '') ?? []
  if (!from && !to)
    return null

  // `-500` is the *last* five hundred bytes.
  const start = from ? Number(from) : Math.max(0, size - Number(to))
  const end   = from && to ? Math.min(Number(to), size - 1) : size - 1

  return start <= end && start < size ? { start, end } : undefined
}

/** The plain case: a file served exactly as it is on disk. */
async function openFile (filePath: string, contentType: string): Promise<ByteSource> {
  const handle   = await open(filePath)
  const { size } = await handle.stat()

  return {
    size,
    contentType,
    read: async (position, length) => {
      const { buffer, bytesRead } = await handle.read(new Uint8Array(length), 0, length, position)
      return buffer.subarray(0, bytesRead)
    },
    close: async () =>
      await (handle as FileHandle).close(),
  }
}

/** A file that has to be decoded first, which happens elsewhere; `null` when it does not. */
async function openWav (filePath: string, wav: WorkerClient): Promise<ByteSource | null> {
  const file = await wav.call<{ id: number; size: number } | null>('open', filePath)

  return file && {
    size:        file.size,
    contentType: 'audio/wav',
    read:        async (position, length) =>
      await wav.call('read', { id: file.id, position, length }),
    close: async () =>
      await wav.call('close', file.id),
  }
}

/**
 * Reads only as fast as the page consumes. `pull` is not called while the media
 * element's own buffer is full, and `cancel` — a seek, a skip, a closed page —
 * releases the file immediately.
 */
function streamRange (source: ByteSource, { start, end }: ByteRange): ReadableStream<Uint8Array> {
  let position = start

  return new ReadableStream<Uint8Array>({
    pull: async controller => {
      const chunk = position <= end
        ? await source.read(position, Math.min(CHUNK_SIZE, end - position + 1))
        : new Uint8Array()

      if (chunk.length === 0) {
        await source.close()
        controller.close()
        return
      }

      position += chunk.length
      controller.enqueue(chunk)
    },
    cancel: async () =>
      await source.close(),
  })
}

async function serveTrack (filePath: string, request: Request, wav: WorkerClient): Promise<Response> {
  const contentType = CONTENT_TYPES[path.extname(filePath).toLowerCase()]
  if (!contentType)
    return new Response(null, { status: 403 })

  const source = mayNeedWav(filePath) && await openWav(filePath, wav) || await openFile(filePath, contentType)
  const range  = parseRange(request.headers.get('range'), source.size)

  if (range === undefined) {
    await source.close()
    return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${source.size}` }})
  }

  const { start, end } = range ?? { start: 0, end: source.size - 1 }

  return new Response(streamRange(source, { start, end }), {
    status:  range ? 206 : 200,
    headers: {
      ...CORS_HEADERS,
      'Accept-Ranges':  'bytes',
      'Content-Type':   source.contentType,
      'Content-Length': String(end - start + 1),
      ...range ? { 'Content-Range': `bytes ${start}-${end}/${source.size}` } : {},
    },
  })
}

async function serveArtwork (artId: string, readArtwork: MediaSources['readArtwork']): Promise<Response> {
  const artwork = await readArtwork(artId)
  if (!artwork)
    return new Response(null, { status: 404 })

  // Content-addressed: this URL can never mean a different picture.
  return new Response(artwork.data as Uint8Array<ArrayBuffer>, {
    headers: {
      ...CORS_HEADERS,
      'Content-Type':  artwork.mime,
      'Cache-Control': 'public, max-age=31536000, immutable',
    },
  })
}

export function handleMediaRequests ({ readArtwork, wav }: MediaSources): void {
  protocol.handle(SCHEME, async request => {
    const { hostname, pathname } = new URL(request.url)
    const target                 = decodeURIComponent(pathname.slice(1))

    try {
      return hostname === 'artwork'
        ? await serveArtwork(target, readArtwork)
        : await serveTrack(target, request, wav)
    }
    catch {
      // Moved, deleted or unreadable: the page reports a file it cannot play.
      return new Response(null, { status: 404 })
    }
  })
}
