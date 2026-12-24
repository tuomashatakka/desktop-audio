import { act, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { useAudio } from '../../src/app/contexts'
import { useFileDrop } from '../../src/app/hooks/useFileDrop'
import { useOpenedFiles } from '../../src/app/hooks/useOpenFiles'
import { fakeData, fakeHost } from '../helpers/fakeData'
import { idsOf, makeTrack } from '../helpers/fixtures'
import { renderHookWithProviders } from '../helpers/renderWithProviders'


type OpenFiles = (paths: readonly string[]) => void

function setUp () {
  let open: OpenFiles = () => {}

  const data          = fakeData({ openPaths: vi.fn(async (paths: readonly string[]) =>
    paths.map(id =>
      makeTrack({ id }))) })
  const host = fakeHost({
    pathOf:        file => `/elsewhere/${file.name}`,
    onFilesOpened: listener => {
      open = listener
      return vi.fn()
    },
  })
  const { result } = renderHookWithProviders(() => {
    useOpenedFiles()
    useFileDrop()
    return useAudio()
  }, { data, host })

  return { result,
    open: (paths: readonly string[]) =>
      act(async () =>
        open(paths)) }
}

const drop = (names: readonly string[]) => {
  const files = names.map(name =>
    new File([], name))
  const event = Object.assign(new Event('drop', { cancelable: true }), {
    dataTransfer: { types: [ 'Files' ],
      files,
      items: files.map(file =>
        ({ getAsFile: () =>
          file,
        webkitGetAsEntry: () =>
          ({ isDirectory: false }) })) },
  })
  window.dispatchEvent(event)
}

describe('files from outside the library', () => {
  it('are played when the app is asked to open them', async () => {
    const { result, open } = setUp()
    await open([ '/elsewhere/a.mp3', '/elsewhere/b.mp3' ])

    expect(result.current.currentTrack?.id).toBe('/elsewhere/a.mp3')
    expect(idsOf(result.current.queue)).toEqual([ '/elsewhere/a.mp3', '/elsewhere/b.mp3' ])
  })

  it('are played when they are dropped on the window, whatever else is among them', async () => {
    const { result } = setUp()
    drop([ 'notes.txt', 'c.flac' ])

    await waitFor(() =>
      expect(idsOf(result.current.queue)).toEqual([ '/elsewhere/c.flac' ]))
  })
})
