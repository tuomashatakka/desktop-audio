/**
 * Preferences on disk, without the main thread waiting for them.
 *
 * Reading is synchronous, because a preference is needed to paint the first
 * frame. Writing never is: a write is *requested*, replaces any older request
 * for the same key, and happens when the browser is next idle. Dragging a
 * slider used to serialise every setting and hit storage once per pixel; now it
 * costs one write, after the hand has let go. `pagehide` flushes whatever is
 * still waiting, so quitting mid-drag loses nothing.
 *
 * Both halves swallow failures. `localStorage` *throws* — a second instance on
 * the same profile finds it locked, a full quota refuses the write — and no
 * preference is worth a blank window.
 */

/** Longest a write may wait for an idle moment. */
const IDLE_TIMEOUT_MS = 1000

const pending = new Map<string, () => string | undefined>()

let scheduled = false

export function readStored (key: string): string | null {
  try {
    return localStorage.getItem(key)
  }
  catch {
    return null
  }
}

/** Parsed JSON, or `null` for anything missing or malformed. */
export function readStoredJson (key: string): unknown {
  try {
    return JSON.parse(readStored(key) ?? 'null') as unknown
  }
  catch {
    return null
  }
}

/** Write everything still waiting, now. */
export function flushStorage (): void {
  scheduled     = false

  const writes  = [ ...pending ]
  pending.clear()

  for (const [ key, produce ] of writes)
    try {
      const text = produce()
      if (text !== undefined)
        localStorage.setItem(key, text)
    }
    catch {
      // See the module docstring.
    }
}

function schedule (): void {
  if (scheduled)
    return
  scheduled = true

  if (typeof requestIdleCallback === 'function')
    requestIdleCallback(flushStorage, { timeout: IDLE_TIMEOUT_MS })
  else
    setTimeout(flushStorage, 0)
}

/**
 * Store the string `produce` returns, serialising it only when it is written.
 * `undefined` leaves what there is.
 */
export function store (key: string, produce: () => string | undefined): void {
  pending.set(key, produce)
  schedule()
}

/** Store `value` as JSON. It must not be mutated afterwards. */
export function storeJson (key: string, value: unknown): void {
  store(key, () =>
    JSON.stringify(value))
}

if (typeof window !== 'undefined')
  window.addEventListener('pagehide', flushStorage)
