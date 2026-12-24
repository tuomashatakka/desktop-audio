import { PLAYLIST_ICONS } from '../../contexts'
import type { PlaylistIcon } from '../../contexts'
import { Popover } from '../atomic/Popover'
import type { PopoverPoint } from '../atomic/Popover'
import { Icon } from '../atomic/Icon'
import { MenuList } from './ContextMenu'
import type { MenuEntry } from './ContextMenu'


/** The row the menu is about: what to title it with, and what to preselect. */
export interface PlaylistMenuSubject {
  readonly kind: 'playlist' | 'folder'
  readonly name: string
  readonly icon: PlaylistIcon
}

interface PlaylistMenuProps {
  readonly point:   PopoverPoint | null
  readonly subject: PlaylistMenuSubject | null
  readonly items:   readonly MenuEntry[]

  /** Only a playlist wears an icon of its own; a folder is always a folder. */
  readonly onIcon:  (icon: PlaylistIcon) => void
  readonly onClose: () => void
}

/**
 * The right-click menu for a playlist or a playlist folder.
 *
 * The icon picker rides above the actions rather than behind a submenu: it is
 * the one property of a playlist that is worth changing often, and a menu that
 * has to be reopened to try a second icon makes choosing one a chore.
 */
export function PlaylistMenu ({ point, subject, items, onIcon, onClose }: PlaylistMenuProps) {
  return <Popover open={ point !== null } point={ point } onClose={ onClose }>
    {subject?.kind === 'playlist' &&
      <fieldset className='icon-picker'>
        <legend>{subject.name}</legend>

        {PLAYLIST_ICONS.map(candidate =>
          <button
            key={ candidate }
            aria-label={ `Use the ${candidate} icon` }
            aria-pressed={ candidate === subject.icon }
            type='button'
            onClick={ () =>
              onIcon(candidate) }>
            <Icon name={ candidate } />
          </button>
        )}
      </fieldset>
    }

    {point && <MenuList items={ items } onClose={ onClose } />}
  </Popover>
}
