import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { useUI } from '../../src/app/contexts'
import type { Track } from '../../src/app/contexts'
import { noticeStore } from '../../src/app/services/notices'
import { TagEditorView } from '../../src/app/views/TagEditorView'
import { fakeData } from '../helpers/fakeData'
import { idsOf, makeTrack } from '../helpers/fixtures'
import { renderWithProviders } from '../helpers/renderWithProviders'


const ONE = makeTrack({ id: '/music/1.mp3', title: 'One', artist: 'X', album: 'Same', year: 1999 })
const TWO = makeTrack({ id: '/music/2.mp3', title: 'Two', artist: 'Y', album: 'Same', year: 2001 })

let ui: ReturnType<typeof useUI>

function Probe () {
  ui = useUI()
  return null
}

async function openEditor (tracks: readonly Track[], settings = {}) {
  localStorage.setItem('desktop-audio-settings', JSON.stringify({ libraryPaths: [ '/music' ], ...settings }))

  const data = fakeData({ readTrack: vi.fn(async (id: string) =>
    ({ ...tracks.find(track =>
      track.id === id) as Track,
    lyrics: 'la la' })) })
  renderWithProviders(
    <>
      <Probe />
      <TagEditorView />
    </>, { data })
  await act(async () => {
    data.emit({ type: 'hydrate-batch', tracks })
    data.emit({ type: 'hydrate-done' })
  })
  await act(async () =>
    ui.editTracks(idsOf(tracks)))
  return data
}

const field = (name: string) =>
  screen.getByRole<HTMLInputElement>('textbox', { name })

const type = (name: string, value: string) =>
  fireEvent.change(field(name), { target: { value }})

const save = async () =>
  await act(async () =>
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' })))

describe('editing one track', () => {
  it('starts from the whole row, lyrics included, and saves only what changed', async () => {
    const data = await openEditor([ ONE ])
    expect(field('Lyrics')).toHaveValue('la la')
    expect(screen.getByRole('button', { name: 'Save Changes' })).toBeDisabled()

    type('Title', 'New')
    type('Artist', 'Changed my mind')
    type('Artist', 'X')
    await save()

    expect(data.updateTrack).toHaveBeenCalledExactlyOnceWith(ONE.id, { title: 'New' }, false)
    expect(ui.overlay).toBeNull()
  })

  it('clears a tag that is emptied', async () => {
    const data = await openEditor([ ONE ])
    type('Lyrics', '')
    await save()
    expect(data.updateTrack).toHaveBeenCalledWith(ONE.id, { lyrics: undefined }, false)
  })

  it('goes into the file when the setting says so, and stays open when that fails', async () => {
    const data = await openEditor([ ONE ], { writeTagsToFiles: true })
    vi.mocked(data.updateTrack).mockRejectedValueOnce(new Error('read-only'))
    type('Title', 'New')
    await save()

    expect(data.updateTrack).toHaveBeenCalledWith(ONE.id, { title: 'New' }, true)
    expect(ui.overlay).toBe('tag-editor')
    expect(noticeStore.getSnapshot().at(-1)).toMatchObject({ tone: 'error', message: expect.stringContaining('read-only') })
    expect(screen.getByRole('button', { name: 'Save Changes' })).toBeEnabled()
  })
})

describe('editing several at once', () => {
  it('shows what they share, and says where they differ', async () => {
    await openEditor([ ONE, TWO ])
    expect(screen.getByRole('heading', { name: 'Edit 2 tracks' })).toBeInTheDocument()
    expect(field('Album')).toHaveValue('Same')
    expect(field('Artist')).toHaveValue('')
    expect(field('Artist')).toHaveAttribute('placeholder', 'Multiple values')
    expect(screen.queryByRole('textbox', { name: 'Title' })).toBeNull()
  })

  /* Emptying a field that started out as "Multiple values" is leaving it alone. */
  it('never blanks what it could not show', async () => {
    const data = await openEditor([ ONE, TWO ])
    type('Artist', 'Z')
    type('Artist', '')
    type('Album', 'Other')
    await save()

    await waitFor(() =>
      expect(data.updateTrack).toHaveBeenCalledTimes(2))
    for (const { id } of [ ONE, TWO ])
      expect(data.updateTrack).toHaveBeenCalledWith(id, { album: 'Other' }, false)
  })
})
