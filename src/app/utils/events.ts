/** More than it takes a windowed list to scroll somewhere and render what is there. */
const FOCUS_ATTEMPTS = 20

/**
 * Subscriptions that end the same way they began: in one place.
 *
 * Binding N listeners and hand-writing the matching N removals in a cleanup is
 * where listener leaks come from — the two lists drift, or a line is forgotten.
 * `AbortSignal` is the platform's own answer: every listener bound with one
 * signal goes when it aborts. These wrap it in the `dispose()` everything else
 * here uses.
 */

/** Something to let go of. Disposing twice is the same as disposing once. */
export interface Subscription {
  dispose (): void
}

/** Event type → handler, for {@link listenAll}. */
export type EventHandlers = Readonly<Record<string, (event: Event) => void>>

/** Turns a release function into a {@link Subscription} that runs it once. */
export function disposable (release: () => void): Subscription {
  let disposed = false

  return {
    dispose: () => {
      if (disposed)
        return
      disposed = true
      release()
    },
  }
}

/** Binds several listeners on one target; dispose the result to remove them all. */
export function listenAll (target: EventTarget, handlers: EventHandlers): Subscription {
  const controller = new AbortController()

  for (const [ type, handler ] of Object.entries(handlers))
    target.addEventListener(type, handler, { signal: controller.signal })

  return { dispose: () =>
    controller.abort() }
}

/** Whether something is open that is to be answered, or left, before anything else is. */
export function isAsking (): boolean {
  return document.querySelector('dialog[open]') !== null ||
    Array.from(document.querySelectorAll('[popover=auto]')).some(popover =>
      popover.matches(':popover-open'))
}

/** Binds one listener; dispose the result to remove it. */
export function listen (target: EventTarget, type: string, handler: (event: Event) => void): Subscription {
  return listenAll(target, { [type]: handler })
}

/**
 * Runs `show` once the pointer gesture currently in flight has ended.
 *
 * A popover opened *during* a `contextmenu` event cannot survive the gesture
 * that opened it. Light dismiss records the clicked-popover target at
 * `pointerdown` — when nothing was open yet, so it records `null` — and at the
 * `pointerup` ending the same right-click the target outside the popover
 * resolves to `null` too. The two match, and everything open is hidden. The
 * menu is therefore shown and closed before it ever paints.
 *
 * Waiting the gesture out is what lets a pointer-opened menu stay up. A
 * keyboard-triggered menu (Shift+F10 or the Menu key) reports `buttons === 0`
 * and has no gesture to wait for, so it opens immediately — as it does on
 * platforms that only fire `contextmenu` once the button is already up.
 *
 * jsdom implements no light dismiss, so **no component test can catch a
 * regression here** — it needs a real window; see `tests/e2e`.
 */
export function afterPointerRelease (buttons: number, show: () => void): void {
  if (buttons === 0) {
    show()
    return
  }

  window.addEventListener('pointerup', () =>
    show(), { once: true })
}

/** Focus something that is about to exist: a row that has just been scrolled to. */
export function focusSoon (find: () => HTMLElement | null | undefined, attempts = FOCUS_ATTEMPTS): void {
  requestAnimationFrame(() => {
    const element = find()
    if (element)
      element.focus({ preventScroll: true })
    else if (attempts > 1)
      focusSoon(find, attempts - 1)
  })
}
