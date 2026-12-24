/**
 * Short messages for things that happened away from where anyone was looking:
 * a file that would not play, a tag that could not be saved.
 *
 * A store rather than a context, because most of what has something to report —
 * the playback engine, the library store — is not a component.
 */
import { generateId } from '../utils/generateId'


/** Long enough to read a sentence twice. */
const LIFETIME_MS = 5000

/** Longer when there is a decision to make. */
const ACTION_LIFETIME_MS = 10_000

/** Beyond this the oldest go: a folder of broken files is one problem, not forty. */
const MAX_NOTICES = 3

let notices: readonly Notice[] = []

const listeners = new Set<() => void>()

export const noticeStore = {
  getSnapshot: (): readonly Notice[] =>
    notices,
  subscribe: (listener: () => void): () => void => {
    listeners.add(listener)
    return () =>
      listeners.delete(listener)
  },
}

export type NoticeTone = 'info' | 'error'

/** The one thing a message can offer to do about itself. */
export interface NoticeAction {
  readonly label:    string
  readonly onSelect: () => void
}

export interface Notice {
  readonly id:      string
  readonly tone:    NoticeTone
  readonly message: string
  readonly action?: NoticeAction
}

interface NewNotice extends Pick<Notice, 'message' | 'action'>, Partial<Pick<Notice, 'tone'>> {

  /** Stays for as long as this does, for what is true until something is done about it. */
  readonly until?: Promise<unknown>
}

function publish (next: readonly Notice[]): void {
  notices = next
  for (const listener of listeners)
    listener()
}

export function dismiss (id: string): void {
  publish(notices.filter(notice =>
    notice.id !== id))
}

/** Show a message for a few seconds. Repeating one that is showing renews it. */
export function notify ({ message, tone = 'info', action, until }: NewNotice): void {
  const notice: Notice = { id: generateId(), tone, message, action }

  publish([ ...notices.filter(existing =>
    existing.message !== message), notice ].slice(-MAX_NOTICES))

  const leave = () =>
    dismiss(notice.id)
  if (until)
    until.then(leave, leave)
  else
    setTimeout(leave, action ? ACTION_LIFETIME_MS : LIFETIME_MS)
}
