import { act, fireEvent, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { useAudio, useSettings, useUI } from '../../src/app/contexts'
import { useKeyboardShortcuts } from '../../src/app/hooks/useKeyboardShortcuts'
import { keybindingStore } from '../../src/app/services/keybindings'
import { fakeData } from '../helpers/fakeData'
import { makeAlbum } from '../helpers/fixtures'
import { renderWithProviders } from '../helpers/renderWithProviders'


let app: AppType

type AppType = { audio: ReturnType<typeof useAudio>; ui: ReturnType<typeof useUI>; settings: ReturnType<typeof useSettings> }

function Harness () {
  useKeyboardShortcuts()
  app = { audio: useAudio(), ui: useUI(), settings: useSettings() }
  return <>
    <input aria-label='Editor' />
    <div data-track-id='/music/3.mp3' tabIndex={ 0 }>Row</div>
  </>
}

async function renderApp (library = makeAlbum(3)) {
  localStorage.setItem('desktop-audio-settings', JSON.stringify({ libraryPaths: [ '/music' ]}))

  const data = fakeData()
  renderWithProviders(
    <Harness />, { data }
  )
  act(() => {
    data.emit({ type: 'hydrate-batch', tracks: library })
    data.emit({ type: 'hydrate-done' })
  })
  await act(async () =>
    app.audio.playQueue(makeAlbum(3), 1))
}

const press = async (key: string, modifiers = {}, target: Element | Window = window) =>
  await act(async () =>
    fireEvent.keyDown(target, { key, ...modifiers }))

const playing = () =>
  app.audio.currentTrack?.title

afterEach(() => {
  keybindingStore.reset()
})

describe('useKeyboardShortcuts', () => {
  it('moves through the queue by letter or by chord', async () => {
    await renderApp()
    await press('n')
    expect(playing()).toBe('Track 3')
    await press('ArrowLeft', { metaKey: true })
    expect(playing()).toBe('Track 2')
    await press(' ')
    expect(app.audio.isPlaying).toBe(false)
  })

  it('opens what it names, and puts it away again', async () => {
    await renderApp()
    await press(',', { metaKey: true })
    expect(app.ui.overlay).toBe('settings')
    // "Go to the library" is "dismiss whatever is covering it".
    await press('l', { ctrlKey: true })
    expect(app.ui.overlay).toBeNull()
    await press('p', { metaKey: true })
    expect(app.ui.overlay).toBe('player')
    await press('e', { ctrlKey: true })
    expect(app.ui.sidebarOpen).toBe(true)
    await press('l')
    expect(app.ui.lyricsOpen).toBe(true)
  })

  it('repeats what is held down only where more of it makes sense', async () => {
    await renderApp()
    await press('ArrowDown', { ctrlKey: true })
    await press('ArrowDown', { ctrlKey: true, repeat: true })
    expect(app.settings.volume).toBeCloseTo(0.7)

    await press('m')
    await press('m', { repeat: true })
    expect(app.settings.muted).toBe(true)
  })

  it('edits the row under focus, or else what is playing', async () => {
    await renderApp()
    await press('i', { ctrlKey: true })
    expect(app.ui).toMatchObject({ overlay: 'tag-editor', editingTrackIds: [ '/music/2.mp3' ]})

    screen.getByText('Row').focus()
    await press('i', { ctrlKey: true })
    expect(app.ui.editingTrackIds).toEqual([ '/music/3.mp3' ])
  })

  it('applies a changed binding at once and leaves text alone', async () => {
    await renderApp()
    act(() => {
      expect(keybindingStore.updateBinding('next-track-letter', 'x')).toBe(true)
    })

    const editor = screen.getByRole('textbox')

    await press('x', {}, editor)
    expect(playing()).toBe('Track 2')
    await press('p', { metaKey: true }, editor)
    expect(app.ui.overlay).toBe('player')
    await press('x')
    expect(playing()).toBe('Track 3')
  })

  it('does not offer to edit a track that is only passing through', async () => {
    await renderApp([])
    await press('i', { ctrlKey: true })
    expect(app.ui.overlay).toBeNull()
  })

  it('goes back and forward, by key or by the side buttons of a mouse', async () => {
    await renderApp()
    act(() =>
      app.ui.selectFolder('/music'))
    act(() =>
      app.ui.selectList('queue'))

    await press('ArrowLeft', { altKey: true })
    expect(app.ui).toMatchObject({ selectedList: null, selectedFolderPath: '/music' })
    fireEvent.mouseUp(window, { button: 3 })
    expect(app.ui.selectedFolderPath).toBeNull()
    fireEvent.mouseUp(window, { button: 4 })
    await press('ArrowRight', { altKey: true })
    expect(app.ui.selectedList).toBe('queue')

    // What is open over the library is gone back from first.
    act(() =>
      app.ui.openOverlay('settings'))
    await press('ArrowLeft', { altKey: true })
    expect(app.ui).toMatchObject({ overlay: null, selectedList: 'queue' })
  })

  it('goes nowhere behind a question that is still open', async () => {
    await renderApp()
    act(() =>
      app.ui.selectFolder('/music'))

    const question = document.body.appendChild(document.createElement('dialog'))
    question.setAttribute('open', '')
    fireEvent.mouseUp(window, { button: 3 })
    expect(app.ui.selectedFolderPath).toBe('/music')

    question.remove()
    fireEvent.mouseUp(window, { button: 3 })
    expect(app.ui.selectedFolderPath).toBeNull()
  })
})
