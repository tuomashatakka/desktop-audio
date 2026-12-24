import { useAudio } from '../../contexts'
import { RATE_BOUNDS, RATE_STEP } from '../../services/playback/engine'
import type { Loop } from '../../services/playback/engine'
import { formatTime } from '../../utils/time'
import { Button } from '../atomic/Button'


/** What the button shows, and what pressing it does next. */
type LoopTextReturnType = { readonly shown: string; readonly action: string }

const percent = (rate: number): string =>
  `${Math.round(rate * 100)}%`

function loopText (loop: Loop | null): LoopTextReturnType {
  if (!loop)
    return { shown: 'A–B', action: 'Start a loop here' }
  if (loop.end === null)
    return { shown: `${formatTime(loop.start)} –`, action: 'End the loop here' }
  return { shown: `${formatTime(loop.start)} – ${formatTime(loop.end)}`, action: 'Stop looping' }
}

/**
 * For playing along: slower at the same pitch, and one part over and over.
 *
 * The loop is one button pressed three times — where it starts, where it ends,
 * enough — because the other hand is holding an instrument.
 */
export function PlayerPractice () {
  const { currentTrack, rate, loop, setRate, markLoop } = useAudio()
  const { shown, action }                               = loopText(loop)

  return <fieldset className='player-practice' disabled={ !currentTrack }>
    <legend className='sr-only'>Practice</legend>

    <Button
      className='loop-toggle'
      aria-label={ `${shown}: ${action}` }
      aria-pressed={ loop !== null }
      title={ action }
      variant='ghost'
      size='sm'
      type='button'
      onClick={ markLoop }>
      {shown}
    </Button>

    <input
      className='slider'
      aria-label='Speed'
      aria-valuetext={ percent(rate) }
      type='range'
      step={ RATE_STEP }
      value={ rate }
      { ...RATE_BOUNDS }
      onChange={ event =>
        setRate(event.currentTarget.valueAsNumber) } />

    <Button
      className='rate-reset'
      aria-label={ `Speed ${percent(rate)}, back to normal` }
      title='Back to normal speed'
      variant='ghost'
      size='sm'
      type='button'
      onClick={ () =>
        setRate(1) }>
      {percent(rate)}
    </Button>
  </fieldset>
}
