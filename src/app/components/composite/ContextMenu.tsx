import { useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import type { IconName } from '../../services/types'
import { Icon } from '../atomic/Icon'
import { Popover } from '../atomic/Popover'
import type { PopoverPoint } from '../atomic/Popover'


/** Which way each key moves focus through the list. */
const FOCUS_STEPS: Readonly<Record<string, (index: number, count: number) => number>> = {
  ArrowDown: (index, count) =>
    (index + 1) % count,
  ArrowUp: (index, count) =>
    (index - 1 + count) % count,
  Home: () =>
    0,
  End: (_index, count) =>
    count - 1,
}

/** One thing a menu can do, or a list of further things. */
export interface MenuItem {
  readonly label:     string
  readonly icon?:     IconName
  readonly danger?:   boolean
  readonly disabled?: boolean
  readonly onSelect?: () => void

  /** Opens these in place of the current list, with a way back. */
  readonly items?: readonly MenuEntry[]
}

/** `null` is a separator. */
export type MenuEntry = MenuItem | null

/** An open menu: what is in it, and where. */
export interface MenuState {
  readonly items: readonly MenuEntry[]
  readonly point: PopoverPoint
}

interface MenuListProps {
  readonly items: readonly MenuEntry[]

  /** Called before an item acts, so whatever it opens is not opened behind the menu. */
  readonly onClose: () => void
}

interface ContextMenuProps {
  readonly menu:    MenuState | null
  readonly onClose: () => void
}

/**
 * A list of actions.
 *
 * Ordinary buttons rather than the ARIA menu pattern, so Tab and Enter mean
 * what they always do; the arrow keys are there because a menu's are expected
 * to be. A nested list replaces its parent instead of flying out beside it: it
 * needs no hover timing, cannot run off the screen, and works from a keyboard.
 */
export function MenuList ({ items, onClose }: MenuListProps) {
  const listRef             = useRef<HTMLMenuElement>(null)
  const [ trail, setTrail ] = useState<readonly MenuItem[]>([])
  const nested              = trail.at(-1)

  const enter = (next: readonly MenuItem[]) => {
    setTrail(next)
    listRef.current?.focus()
  }

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'ArrowLeft' && nested) {
      event.preventDefault()
      enter(trail.slice(0, -1))
      return
    }

    const step = FOCUS_STEPS[event.key]
    if (!step)
      return

    const buttons = [ ...listRef.current?.querySelectorAll<HTMLElement>('button:enabled') ?? [] ]
    event.preventDefault()
    event.stopPropagation()
    buttons[step(buttons.indexOf(document.activeElement as HTMLElement), buttons.length)]?.focus()
  }

  return <menu
    ref={ listRef }
    className='context-menu-list'
    tabIndex={ -1 }
    autoFocus
    onKeyDown={ handleKeyDown }>
    {nested &&
      <li>
        <button
          className='context-menu-item context-menu-back'
          type='button'
          onClick={ () =>
            enter(trail.slice(0, -1)) }>
          <Icon className='context-menu-icon' name='chevron-right' />
          <span>{nested.label}</span>
        </button>
      </li>
    }

    {(nested?.items ?? items).map((item, index) =>
      item === null
        ? <li key={ index } className='context-menu-separator' role='separator' />
        : <li key={ index }>
          <button
            className='context-menu-item'
            data-danger={ item.danger || undefined }
            aria-haspopup={ item.items ? 'true' : undefined }
            type='button'
            disabled={ item.disabled }
            onClick={ () => {
              if (item.items) {
                enter([ ...trail, item ])
                return
              }
              onClose()
              item.onSelect?.()
            } }>
            {item.icon && <Icon className='context-menu-icon' name={ item.icon } />}
            <span>{item.label}</span>
            {item.items && <Icon className='context-menu-more' name='chevron-right' />}
          </button>
        </li>
    )}
  </menu>
}

/** A menu at the pointer. Keep it mounted; `menu` decides whether it shows. */
export function ContextMenu ({ menu, onClose }: ContextMenuProps) {
  return <Popover open={ menu !== null } point={ menu?.point ?? null } onClose={ onClose }>
    {menu && <MenuList items={ menu.items } onClose={ onClose } />}
  </Popover>
}
