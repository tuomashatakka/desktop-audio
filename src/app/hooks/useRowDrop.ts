import { useState } from 'react'
import type { DragEvent, RefObject } from 'react'
import type { Track } from '../contexts'
import { hasDragPayload, readDragPayload } from '../utils/dnd'


interface RowDropOptions {

  /** The rows' container; the top of the first one is the top of this. */
  readonly body:      RefObject<HTMLElement | null>
  readonly rows:      readonly Track[]
  readonly rowHeight: number

  /** Absent where the order on screen is not the user's to change. */
  readonly onReorder: ((trackIds: readonly string[], beforeId: string | null) => void) | undefined
}

/**
 * Dropping rows between other rows.
 *
 * @returns Where a dragged track would land — the index of the row it goes
 *   before, or one past the last — and the handlers that find out.
 */
export function useRowDrop ({ body, rows, rowHeight, onReorder }: RowDropOptions) {
  const [ dropIndex, setDropIndex ] = useState<number | null>(null)

  const onDragOver = (event: DragEvent) => {
    if (!onReorder || !hasDragPayload(event.dataTransfer))
      return

    event.preventDefault()
    event.dataTransfer.dropEffect = 'copy'

    const top = body.current?.getBoundingClientRect().top ?? 0
    setDropIndex(Math.max(0, Math.min(rows.length, Math.round((event.clientY - top) / rowHeight))))
  }

  const onDragLeave = () =>
    setDropIndex(null)

  const onDrop = (event: DragEvent) => {
    const payload = readDragPayload(event.dataTransfer)
    setDropIndex(null)

    if (!onReorder || dropIndex === null || payload?.kind !== 'tracks')
      return

    event.preventDefault()
    onReorder(payload.trackIds, rows[dropIndex]?.id ?? null)
  }

  return { dropIndex, dropHandlers: { onDragOver, onDragLeave, onDrop }}
}
