/**
 * Reading from drives that may not answer.
 *
 * One on the network can go quiet without a word, and whatever was asked of it then neither
 * comes nor fails. Whoever waited for that would wait forever, and whoever waits for them. Each
 * of those questions also keeps one of the threads that files are read by, from everybody.
 */

import { withSigns } from './file-signs'


/** Longer than a drive takes that has to spin up first. */
const PATIENCE_MS = 30_000

/** How much is asked of one drive before it has answered. The threads have to do for others, too. */
const MOST_AT_ONCE = 12

const drives = new Map<string, Drive>()

interface Turn {
  readonly take:   () => void
  readonly giveUp: (reason: NoAnswer) => void
}

interface Drive {

  /** Questions that are open, and those of them that nobody waits for any more. */
  open:          number
  unanswered:    number
  readonly line: Turn[]
}

export class NoAnswer extends Error {
  constructor (readonly folder: string) {
    super(`${folder} does not answer`)
  }
}

function driveAt (folder: string): Drive {
  const known = drives.get(folder)
  if (known)
    return known

  const drive: Drive = { open: 0, unanswered: 0, line: []}
  drives.set(folder, drive)
  return drive
}

/** Whoever is next has the place of a question that has been answered. */
function leavePlace (folder: string, drive: Drive): void {
  const next = drive.line.shift()
  if (next) {
    next.take()
    return
  }

  drive.open--
  if (drive.open === 0)
    drives.delete(folder)
}

/**
 * Asks something of a drive, and gives up on it once nothing has come from there for a while.
 * That may be the answer, or a portion of a file: being slow is no reason. Everything else that
 * is asked of the same `folder` is given up on at once then, until all that is open has been
 * answered.
 *
 * @param folder What stands for the drive: the topmost folder on it that there is to go by.
 * @param onSign Called for every such portion.
 */
export async function answering<T> (folder: string, ask: () => Promise<T>, onSign?: () => void): Promise<T> {
  const drive = driveAt(folder)
  if (drive.unanswered > 0)
    throw new NoAnswer(folder)

  if (drive.open < MOST_AT_ONCE)
    drive.open++
  else
    await new Promise<void>((take, giveUp) => {
      drive.line.push({ take, giveUp })
    })

  let isLate    = false
  let isWaiting = true
  let patience: ReturnType<typeof setTimeout> | undefined

  const asked  = withSigns(ask, () => {
    if (!isWaiting)
      return
    patience?.refresh()
    onSign?.()
  })
  const settle = () => {
    if (isLate)
      drive.unanswered--
    leavePlace(folder, drive)
  }
  asked.then(settle, settle)

  try {
    return await Promise.race([
      asked,
      new Promise<never>((_resolve, reject) => {
        patience = setTimeout(() => {
          const reason = new NoAnswer(folder)
          isLate       = true
          drive.unanswered++
          reject(reason)
          for (const { giveUp } of drive.line.splice(0))
            giveUp(reason)
        }, PATIENCE_MS)
      }),
    ])
  }
  finally {
    isWaiting = false
    clearTimeout(patience)
  }
}
