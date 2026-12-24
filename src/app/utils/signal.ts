/** Something that happens, and whoever wants to be told. */
export interface Signal<Args extends readonly unknown[] = []> {

  /** @returns How to stop being told. */
  readonly subscribe: (listener: (...args: Args) => void) => () => void
  readonly emit:      (...args: Args) => void

  /** Forget everyone. */
  readonly clear: () => void
}

export function createSignal<Args extends readonly unknown[] = []> (): Signal<Args> {
  const listeners = new Set<(...args: Args) => void>()

  return {
    subscribe: listener => {
      listeners.add(listener)
      return () =>
        void listeners.delete(listener)
    },
    emit: (...args) => {
      for (const listener of listeners)
        listener(...args)
    },
    clear: () =>
      listeners.clear(),
  }
}
