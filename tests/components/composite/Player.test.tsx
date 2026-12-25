import { act, cleanup, fireEvent, screen, within } from '@testing-library/react'
import type { RenderResult } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { Player } from '../../../src/app/components/composite/Player'
import { useAudio, useUI } from '../../../src/app/contexts'
import type { TrackAnalysis } from '../../../src/app/services/types'
import { flushStorage, readStoredJson } from '../../../src/app/utils/storage'
import { audioElements } from '../../helpers/fakeAudio'
import { fakeData } from '../../helpers/fakeData'
import { makeTrack } from '../../helpers/fixtures'
import { renderWithProviders } from '../../helpers/renderWithProviders'


const track = makeTrack({ title: 'One Song', artist: 'One Artist', album: 'One Album', duration: 225, artId: 'cover' })

const analysis: TrackAnalysis = {
  version:  1,
  duration: 225,
  tempo:    { bpm: 120, confidence: 0.9 },
  key:      { tonic: 'C', scale: 'major', label: 'C major', confidence: 0.9 },
  beats:    [{ time: 0, strength: 1, source: 'section', downbeat: true, bar: 0, beat: 0 }],
  chords:   [],
  warnings: [],
}

/** Reaches the transport and the UI state from outside the player. */
let audio: ReturnType<typeof useAudio>
let ui: ReturnType<typeof useUI>

interface Options {
  readonly expanded?: boolean

  /** `false` leaves the player empty. */
  readonly playing?: boolean
  readonly lyrics?:  string
}

function Probe () {
  audio = useAudio()
  ui    = useUI()
  return null
}

async function renderPlayer ({ expanded = false, playing = true, lyrics }: Options = {}) {
  const data = fakeData({
    analyzeTrack: vi.fn(async () =>
      analysis),
    readTrack: vi.fn(async () =>
      ({ ...track, lyrics })),
  })
  const view = renderWithProviders(
    <>
      <Probe />
      <Player expanded={ expanded } />
    </>, { data })
  await act(async () => {
    if (playing)
      audio.play(track)
  })
  await act(async () => {
    const [ deck ] = audioElements.filter(({ src }) =>
      src)
    deck?.become(225)
    deck?.reach(65)
  })
  return view
}

const button = (name: string | RegExp) =>
  screen.getByRole('button', { name })

const click = async (name: string | RegExp) =>
  await act(async () =>
    fireEvent.click(button(name)))

describe('Player', () => {
  it('is one semantic tree with machine-readable times', async () => {
    await renderPlayer()

    const player = within(screen.getByRole('article', { name: 'Now playing: One Song' }))

    expect(player.getByRole('heading', { name: 'One Song' })).toBeInTheDocument()
    expect(player.getByRole('figure').querySelector('img')).toHaveAttribute('src', 'art://cover')
    expect(player.getByRole('slider', { name: /seek/i })).toBeInTheDocument()
    expect(player.getByText('1:05')).toHaveAttribute('datetime', 'PT1M5S')
    expect(player.getByText('3:45')).toHaveAttribute('datetime', 'PT3M45S')
  })

  it('opens and closes the now-playing overlay', async () => {
    await renderPlayer()
    await click('Open now playing')
    expect(ui.overlay).toBe('player')

    await click('Close player')
    expect(ui.overlay).toBeNull()
  })

  it('names its controls by what they do and their state, not by their icon', async () => {
    await renderPlayer()
    await click('Pause')
    expect(button('Play')).toHaveAttribute('aria-pressed', 'false')

    await click('Shuffle off')
    expect(button('Shuffle on')).toHaveAttribute('aria-pressed', 'true')

    await click('Repeat off')
    await click('Repeat queue')
    expect(button('Repeat track')).toBeInTheDocument()
    flushStorage()
    expect(readStoredJson('desktop-audio-settings')).toMatchObject({ shuffle: true, repeatMode: 'one' })
  })

  it('goes through how long to play for before turning in, and back to for good', async () => {
    await renderPlayer({ expanded: true })
    await click('Sleep timer')

    const toggle = screen.getByRole('button', { name: /^Fades out and stops at/ })
    expect(toggle).toHaveTextContent('15')

    for (const next of [ '30', '60', '1' ]) {
      fireEvent.click(toggle)
      expect(toggle).toHaveTextContent(next)
    }
    expect(toggle).toHaveAccessibleName('Stops after this track')
    fireEvent.click(toggle)
    expect(toggle).toHaveAccessibleName('Sleep timer')
  })

  it('mutes without forgetting where the volume was', async () => {
    await renderPlayer()

    const volume = screen.getByRole('slider', { name: 'Volume' })
    fireEvent.change(volume, { target: { value: '0.4' }})
    await click('Mute')
    expect(volume).toHaveValue('0')
    expect(volume).toHaveAttribute('aria-valuetext', 'Muted')

    await click('Unmute')
    expect(volume).toHaveValue('0.4')
  })

  it('shows the queue behind the overlay', async () => {
    await renderPlayer({ expanded: true })
    act(() =>
      ui.openOverlay('player'))
    await click('Show queue')

    expect(ui).toMatchObject({ overlay: null, selectedList: 'queue' })
  })

  it('has a door to audio processing', async () => {
    await renderPlayer({ expanded: true })
    await click('Audio processing')
    expect(ui.overlay).toBe('dsp')
  })

  it('keeps the same tree when nothing is playing, with nothing to press', async () => {
    const { container } = await renderPlayer({ playing: false })

    expect(screen.getByRole('article', { name: 'Player' })).toHaveAttribute('data-empty', '')
    expect(screen.getByRole('heading', { name: 'Nothing playing' })).toBeInTheDocument()
    for (const name of [ 'Play', 'Next', 'Previous', 'Open now playing', 'Show lyrics', 'Show audio analysis' ])
      expect(button(name)).toBeDisabled()

    // A window is resizable whether or not anything is playing.
    expect(button('Shrink to compact player')).toBeEnabled()
    expect(container.querySelectorAll('.player-view')).toHaveLength(1)
  })
})

// The title, the seek bar and the transport are not a mode's furniture, they
// *are* the player. Nothing a button here does may take them off the screen.
describe('views and the lyrics layer', () => {
  const expectTransport = () => {
    expect(screen.getByRole('heading', { name: 'One Song' })).toBeInTheDocument()
    expect(button('Pause')).toBeInTheDocument()
    expect(screen.getByRole('slider', { name: /seek/i })).toBeInTheDocument()
  }

  it('swaps the artwork for the analysis, and back', async () => {
    await renderPlayer({ expanded: true })

    // In the DOM for its transition, out of the accessibility tree until open.
    expect(screen.queryByRole('region', { name: 'Audio analysis' })).toBeNull()

    await click('Show audio analysis')
    expect(screen.getByRole('region', { name: 'Audio analysis' })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Frequency spectrum' })).toBeInTheDocument()
    expectTransport()

    await click('Show album art')
    expect(screen.queryByRole('region', { name: 'Audio analysis' })).toBeNull()
  })

  it('stacks the lyrics over whichever view is showing', async () => {
    await renderPlayer({ expanded: true, lyrics: 'la la la' })
    expect(screen.queryByRole('region', { name: 'Lyrics' })).toBeNull()

    await click('Show audio analysis')
    await click('Show lyrics')
    expect(screen.getByRole('region', { name: 'Lyrics' })).toHaveTextContent('la la la')
    expect(screen.getByRole('region', { name: 'Frequency spectrum' })).toBeInTheDocument()
    expectTransport()
  })

  it('follows timed lyrics, and seeks to a line that is clicked', async () => {
    await renderPlayer({ expanded: true, lyrics: '[00:10]One\n[01:00]Two\n[02:00]Three' })
    await click('Show lyrics')
    expect(button('Two')).toHaveAttribute('aria-current', 'true')

    await click('Three')
    expect(button('Three')).toHaveAttribute('aria-current', 'true')
    expect(screen.getByText('2:00')).toBeInTheDocument()
  })

  it('says where lyrics would come from when there are none', async () => {
    await renderPlayer({ expanded: true })
    await click('Show lyrics')
    expect(screen.getByRole('region', { name: 'Lyrics' })).toHaveTextContent(/\.lrc/)
  })
})

/**
 * The invariant this whole component is built around: **the bar and the overlay
 * are the same markup.** Nothing is conditionally rendered, so nothing can
 * drift, and every difference is an attribute CSS can animate both ways.
 */
describe('one DOM', () => {
  // `useId` differs by design: two copies sharing an id is its own bug.
  const markupOf = ({ container }: RenderResult) =>
    container.innerHTML.replaceAll(/_r_\w+_/g, 'id')

  it('renders identical markup in the bar and in the overlay', async () => {
    const bar = markupOf(await renderPlayer())
    cleanup()
    audioElements.length = 0

    const overlay        = markupOf(await renderPlayer({ expanded: true }))

    expect(overlay).toBe(bar)
  })

  it('shares no id between the two copies', async () => {
    await renderPlayer()
    await renderPlayer({ expanded: true })

    const ids = Array.from(document.querySelectorAll('[id]'), ({ id }) =>
      id)

    expect(new Set(ids).size).toBe(ids.length)
  })

  // `useWindowScale` is the only thing that can resize the window, and below
  // the `normal` height tier no other control is on screen. When this button
  // was reachable from the overlay alone, the mini player was a room with no
  // door. jsdom has no cascade, so the CSS that reveals it is `tests/e2e`'s job.
  it('carries the window-size control in both copies', async () => {
    for (const expanded of [ false, true ]) {
      await renderPlayer({ expanded })
      expect(button('Shrink to compact player')).toBeInTheDocument()
      cleanup()
      audioElements.length = 0
    }
  })

  it('turns the volume with the wheel', async () => {
    await renderPlayer({ expanded: true })

    const slider = screen.getByRole('slider', { name: 'Volume' })
    const before = Number((slider as HTMLInputElement).value)

    fireEvent.wheel(slider, { deltaY: 240 })
    expect(Number((slider as HTMLInputElement).value)).toBeCloseTo(before - 0.1)
    fireEvent.wheel(slider, { deltaY: -120 })
    expect(Number((slider as HTMLInputElement).value)).toBeCloseTo(before - 0.05)
  })
})
