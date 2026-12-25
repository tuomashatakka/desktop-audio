import { useEffect, useId, useState } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { IconButton } from './IconButton'
import { Icon } from './Icon'
import { SurfaceContext } from './surface'


/**
 * `panel` is a small centred card, `sheet` a large scrollable one, `full`
 * covers the window. Sizing hangs off `data-variant` in components.css.
 */
export type OverlayVariant = 'panel' | 'sheet' | 'full'

interface OverlayProps {
  readonly open:    boolean
  readonly onClose: () => void

  /** Names it in a bar along the top, with a close button; what is below that scrolls. */
  readonly title?: string

  /** Names it to assistive technology, where the content has a bar of its own, or none. */
  readonly label?:     string
  readonly variant?:   OverlayVariant
  readonly className?: string
  readonly children:   ReactNode
}

/**
 * The one modal surface in the app.
 *
 * A native `<dialog>` opened with `showModal()`, which is what buys the focus
 * trap, the inert background, `::backdrop` and Escape for free — none of which
 * is worth reimplementing. `closedby='any'` adds light dismiss, so a click on
 * the backdrop closes it too.
 *
 * It is portaled to `document.body` because a modal dialog is promoted to the
 * top layer anyway; leaving it nested would only mean its ancestors' `overflow`
 * and `transform` could clip or reposition something the browser is already
 * painting above the page.
 *
 * Focus goes to whatever is marked `data-autofocus`, if anything is.
 *
 * The exit animation is CSS (`transition-behavior: allow-discrete` on `display`
 * and `overlay`, see components.css), not a mount delay here — so `open` may
 * flip to `false` and the element still paints for one transition.
 */
export function Overlay ({
  open, onClose, title, label, variant = 'panel', className = '', children,
}: OverlayProps) {
  const [ dialog, setDialog ] = useState<HTMLDialogElement | null>(null)
  const titleId               = useId()

  // eslint-disable-next-line react-strict/prefer-no-use-effect -- Calls `showModal()`/`close()` on the native `<dialog>`. The top layer, the focus trap and `::backdrop` exist only when the element method is called; the `open` attribute gives a non-modal dialog instead.
  useEffect(() => {
    if (!dialog)
      return

    if (open && !dialog.open) {
      dialog.showModal()
      // Left to itself the browser picks the first control there is, which is
      // then what Space presses.
      dialog.querySelector<HTMLElement>('[data-autofocus]')?.focus()
    }
    else if (!open && dialog.open)
      dialog.close()
  }, [ open, dialog ])

  return createPortal(
    <dialog
      ref={ setDialog }
      className={ `overlay-dialog ${className}`.trim() }
      aria-label={ label }
      aria-labelledby={ title === undefined ? undefined : titleId }
      data-variant={ variant }
      closedby='any'
      onCancel={ event => {
        // Escape, or a click beside it. Whether it closes is up to whoever has it open: were it
        // to close by itself, that would be news to them, and what is asked for in the meantime lost.
        if (event.target !== event.currentTarget)
          return
        event.preventDefault()
        onClose()
      } }
      onClose={ event => {
        // React has it bubble, out of the portal of any dialog that was opened from here. And it
        // comes late: this one may have been opened again by now.
        if (open && event.target === event.currentTarget && !event.currentTarget.open)
          onClose()
      } }>
      <SurfaceContext value={ dialog }>
        {title === undefined
          ? children
          : <>
            <header className='overlay-bar'>
              <h1 id={ titleId }>{title}</h1>

              <IconButton type='button' label='Close' onClick={ onClose }>
                <Icon name='close' />
              </IconButton>
            </header>

            <div className='overlay-body'>{children}</div>
          </>
        }
      </SurfaceContext>
    </dialog>,
    document.body
  )
}
