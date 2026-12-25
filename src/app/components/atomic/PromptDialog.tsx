import { useState } from 'react'
import type { FormEvent } from 'react'
import { Input } from './Input'
import { Button } from './Button'
import { Overlay } from './Overlay'


interface PromptDialogProps {
  readonly open:        boolean
  readonly title:       string
  readonly placeholder: string

  /** What is there to begin with, to be changed or typed over. */
  readonly initial?:  string
  readonly onConfirm: (value: string) => void
  readonly onClose:   () => void
}

export function PromptDialog ({ open, title, placeholder, initial = '', onConfirm, onClose }: PromptDialogProps) {
  // `null` until something is typed: what there is to begin with may change until then.
  const [ typed, setTyped ] = useState<string | null>(null)
  const value               = typed ?? initial

  const handleSubmit = (event: FormEvent) => {
    if (!value.trim()) {
      event.preventDefault()
      return
    }

    onConfirm(value.trim())
    setTyped(null)
  }

  const handleClose = () => {
    setTyped(null)
    onClose()
  }

  return <Overlay open={ open } title={ title } onClose={ handleClose }>
    <form className='prompt-form' method='dialog' onSubmit={ handleSubmit }>
      <Input
        data-autofocus
        placeholder={ placeholder }
        required
        value={ value }
        onChange={ e =>
          setTyped(e.target.value) }
        onFocus={ event =>
          event.target.select() } />

      <div className='prompt-actions'>
        <Button variant='ghost' type='button' onClick={ handleClose }>Cancel</Button>
        <Button variant='primary' type='submit' disabled={ !value.trim() }>OK</Button>
      </div>
    </form>
  </Overlay>
}
