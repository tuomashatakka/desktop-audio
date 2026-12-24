import { act, fireEvent } from '@testing-library/react'
import { vi } from 'vitest'


/** A file with text in it. jsdom's cannot be read as bytes. */
export const textFile = (name: string, text: string): File =>
  Object.assign(new File([ text ], name), {
    text: async () =>
      text,
    arrayBuffer: async () =>
      new TextEncoder().encode(text).buffer,
  })

/** Does what opens a file dialog, and answers it with `files`. */
export async function chooseFiles (open: () => void, ...files: readonly File[]): Promise<void> {
  const click = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {})
  open()

  const input = click.mock.contexts.at(-1) as HTMLInputElement
  Object.defineProperty(input, 'files', { value: files })
  await act(async () => {
    fireEvent.change(input)
    await new Promise(resolve => {
      setTimeout(resolve, 0)
    })
  })
  click.mockRestore()
}
