import { act } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { useAudio } from '../../src/app/contexts'
import { usePlaybackSession } from '../../src/app/hooks/usePlaybackSession'
import { flushStorage } from '../../src/app/utils/storage'
import { fakeData } from '../helpers/fakeData'
import { idsOf, makeTrack } from '../helpers/fixtures'
import { renderHookWithProviders } from '../helpers/renderWithProviders'


const SESSION_KEY = 'desktop-audio-session'
const QUEUE_KEY   = 'desktop-audio-session-queue'

const [ one, two, three ] = [ 'one', 'two', 'three' ].map(name =>
  makeTrack({ id: `/music/${name}.mp3`, title: name })) as [ ReturnType<typeof makeTrack>, ReturnType<typeof makeTrack>, ReturnType<typeof makeTrack> ]

const leave = () => {
  window.dispatchEvent(new Event('beforeunload'))
  flushStorage()
}

async function start () {
  localStorage.setItem('desktop-audio-settings', JSON.stringify({ libraryPaths: [ '/music' ]}))

  const data       = fakeData()
  const { result } = renderHookWithProviders(() => {
    usePlaybackSession()
    return useAudio()
  }, { data })

  act(() => {
    data.emit({ type: 'hydrate-batch', tracks: [ one, two, three ]})
    data.emit({ type: 'hydrate-done' })
  })
  return { result,
    settle: () =>
      act(async () => {
        await new Promise(resolve => {
          setTimeout(resolve, 20)
        })
      }) }
}

const storeSession = (session: object, queue?: readonly string[]) => {
  localStorage.setItem(SESSION_KEY, JSON.stringify(session))
  if (queue)
    localStorage.setItem(QUEUE_KEY, queue.join('\0'))
}

describe('usePlaybackSession', () => {
  it('picks up where the last session was left, minus what is not there any more', async () => {
    storeSession({ current: two.id, position: 12, history: [ one.id ]}, [ one.id, '/music/gone.mp3', two.id ])

    const { result, settle } = await start()
    await settle()

    expect(result.current).toMatchObject({ currentTrack: two, isPlaying: false, history: [ one ]})
    expect(idsOf(result.current.queue)).toEqual([ one.id, two.id ])
  })

  it('still reads a session from when the queue was kept inside it', async () => {
    storeSession({ current: one.id, position: 0, history: [], queue: [ one.id, two.id ]})

    const { result, settle } = await start()
    await settle()
    expect(idsOf(result.current.queue)).toEqual([ one.id, two.id ])

    leave()
    expect(localStorage.getItem(QUEUE_KEY)?.split('\0')).toEqual([ one.id, two.id ])
  })

  it('forgets nothing when it is left before it has been picked up', async () => {
    storeSession({ current: two.id, position: 12, history: []}, [ one.id, two.id ])

    const { settle } = await start()
    leave()
    expect(JSON.parse(localStorage.getItem(SESSION_KEY)!)).toMatchObject({ current: two.id, position: 12 })
    await settle()
  })

  it('gives way to what is started meanwhile, and remembers that instead', async () => {
    storeSession({ current: two.id, position: 12, history: [ one.id ]}, [ one.id, two.id ])

    const { result, settle } = await start()
    act(() =>
      result.current.playQueue([ three ]))
    await settle()
    expect(result.current.currentTrack).toBe(three)

    leave()
    expect(JSON.parse(localStorage.getItem(SESSION_KEY)!)).toMatchObject({ current: three.id, history: [ three.id, one.id ]})
    expect(localStorage.getItem(QUEUE_KEY)).toBe(three.id)
  })

  // A file from outside the library is played, and is not there to be found the next time.
  it('remembers what was heard even when it cannot go on from it', async () => {
    storeSession({ current: '/elsewhere/x.mp3', position: 3, history: [ '/elsewhere/x.mp3', one.id, two.id ]}, [ '/elsewhere/x.mp3' ])

    const { result, settle } = await start()
    await settle()
    expect(result.current).toMatchObject({ currentTrack: null, history: [ one, two ]})

    act(() =>
      result.current.playQueue([ two ]))
    leave()
    expect(JSON.parse(localStorage.getItem(SESSION_KEY)!)).toMatchObject({ history: [ two.id, one.id ]})
  })
})
