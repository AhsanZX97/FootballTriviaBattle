import { CoinCounter } from './CoinCounter'
import { SoundControl } from './SoundControl'
import { FriendsButton } from '../../friends/components/FriendsButton'
import gearIcon from '../../../assets/sprites/gear.png'
import './TopBar.css'

type Props = {
  /** Current app screen. Coin, friends and language hide during a match —
   * only sound stays (every other screen swaps it for the settings gear), so the match view keeps to the scoreboard and the kick. */
  screen: string
  /** Opens the "get coins" popup. Omitted, the counter stays a plain readout. */
  onGetCoins?: () => void
  /** Opens the settings sheet (volume, account, privacy). */
  onSettings?: () => void
}

/** Fixed, full-width row that owns the layout of every floating top-bar
 * control. `align-items: center` puts them all on one shared centre line, so
 * individual icons never need hand-tuned `top` offsets. The bar itself ignores
 * pointer events (its empty middle passes clicks through to the screen); each
 * slot re-enables them over its own content. */
export function TopBar({ screen, onGetCoins, onSettings }: Props) {
  const inMatch = screen === 'match'
  return (
    <div className="topbar">
      <div className="topbar__slot topbar__slot--left">{!inMatch && <FriendsButton />}</div>
      <div className="topbar__slot topbar__slot--right">
        {!inMatch && <CoinCounter onPress={onGetCoins} />}
        {inMatch ? (
          <SoundControl screen={screen} />
        ) : (
          <button type="button" className="topbar__gear" aria-label="Settings" onClick={onSettings}>
            <img className="topbar__gear-img" src={gearIcon} alt="" />
          </button>
        )}
      </div>
    </div>
  )
}
