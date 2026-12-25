import { PlayerWithMenu } from '../components/composite/PlayerWithMenu'


/** The player at the foot of the window. */
export function PlayerBar () {
  return <div className='player-bar'>
    <PlayerWithMenu />
  </div>
}
