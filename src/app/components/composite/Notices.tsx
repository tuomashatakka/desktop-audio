import { useEffect, useRef, useSyncExternalStore } from 'react'
import { dismiss, noticeStore } from '../../services/notices'
import { Icon } from '../atomic'


/**
 * Short messages, bottom centre, over everything.
 *
 * A manual popover, because the full-window player is a modal `<dialog>` and
 * nothing outside the top layer can paint over one — and re-shown for each new
 * message, since the top layer stacks in the order things entered it.
 */
export function Notices () {
  const ref     = useRef<HTMLUListElement>(null)
  const notices = useSyncExternalStore(noticeStore.subscribe, noticeStore.getSnapshot)
  const newest  = notices.at(-1)?.id

  // eslint-disable-next-line react-strict/prefer-no-use-effect -- Calls `showPopover()`; entering the top layer has no declarative form.
  useEffect(() => {
    const list = ref.current
    if (!list)
      return

    if (list.matches(':popover-open'))
      list.hidePopover()
    if (newest)
      list.showPopover()
  }, [ newest ])

  return <ul ref={ ref } className='notices' aria-live='polite' popover='manual'>
    {notices.map(({ id, tone, message, action }) =>
      <li key={ id } className='notice' data-tone={ tone }>
        <span>{message}</span>

        {action &&
          <button
            className='notice-action'
            type='button'
            onClick={ () => {
              dismiss(id)
              action.onSelect()
            } }>
            {action.label}
          </button>
        }

        <button
          className='notice-close'
          aria-label='Dismiss'
          type='button'
          onClick={ () =>
            dismiss(id) }>
          <Icon name='close' />
        </button>
      </li>
    )}
  </ul>
}
