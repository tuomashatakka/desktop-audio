/**
 * Reading from drives that may not answer.
 *
 * One on the network can go quiet without a word, and whatever was asked of it then neither
 * comes nor fails. Whoever waited for that would wait forever, and whoever waits for them.
 */

/** Longer than a drive takes that has to spin up first. */
const PATIENCE_MS = 30_000

/** Folders that have not answered, with how much of what was asked of them is still open. */
const quiet = new Map<string, number>()

export class NoAnswer extends Error {
  constructor (readonly folder: string) {
    super(`${folder} does not answer`)
  }
}

/** Not to be asked again for as long as it has not said anything to this. */
function keepQuiet (folder: string, asked: Promise<unknown>): void {
  quiet.set(folder, (quiet.get(folder) ?? 0) + 1)

  const settle = () => {
    const left = (quiet.get(folder) ?? 1) - 1
    if (left > 0)
      quiet.set(folder, left)
    else
      quiet.delete(folder)
  }
  asked.then(settle, settle)
}

/**
 * Asks something of a drive, and gives up on it after a while. Everything else that is asked
 * of the same `folder` is given up on at once then, until it answers after all: each of them
 * would keep one of the threads that files are read by.
 *
 * @param folder What stands for the drive: a folder of the library.
 */
export async function answering<T> (folder: string, ask: () => Promise<T>): Promise<T> {
  if (quiet.has(folder))
    throw new NoAnswer(folder)

  const asked = ask()
  let patience: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      asked,
      new Promise<never>((_resolve, reject) => {
        patience = setTimeout(() => {
          keepQuiet(folder, asked)
          reject(new NoAnswer(folder))
        }, PATIENCE_MS)
      }),
    ])
  }
  finally {
    clearTimeout(patience)
  }
}
