import { useEffect, useState, useSyncExternalStore } from 'react'
import { authStore } from '../../auth/store'
import { CoinReward } from '../../match/components/CoinReward'
import { coinsStore, REWARDED_AD_COINS, type CoinsStore } from '../store'
import './AdBonusButton.css'

type Props = {
  /** Keep offering after a payout. Off by default: next to a reward, the
   * bonus is taken once and the button gives way to the coins won. */
  repeatable?: boolean
  /** Defaults to the real singleton; tests inject a fake. */
  store?: CoinsStore
}

/** "Watch an ad for coins", for the moments a player is already thinking about
 * coins. Draws on the same daily allowance as the get-coins popup, and renders
 * nothing once that is spent. */
export function AdBonusButton({ repeatable = false, store = coinsStore }: Props) {
  const coins = useSyncExternalStore(store.subscribe, store.getState)
  const auth = useSyncExternalStore(authStore.subscribe, authStore.getState)
  const [paid, setPaid] = useState(false)
  // The store's error is shared with the get-coins popup, so only show one
  // this button caused.
  const [tried, setTried] = useState(false)
  const ready = auth.status !== 'loading'

  useEffect(() => {
    if (ready) void store.refreshAdAllowance()
  }, [store, ready])

  async function watch() {
    setTried(true)
    if ((await store.watchAdForCoins()) === 'ok') setPaid(true)
  }

  if (paid && !repeatable) return <CoinReward amount={REWARDED_AD_COINS} />

  const error = tried && coins.error ? <p className="ad-bonus__error">{coins.error}</p> : null
  if (!ready || coins.remaining === 0) return error

  return (
    <div className="ad-bonus">
      <button
        type="button"
        className="ad-bonus__btn"
        disabled={coins.watching}
        onClick={() => void watch()}
      >
        {coins.watching ? 'LOADING…' : `WATCH AD +${REWARDED_AD_COINS}`}
      </button>
      {error}
    </div>
  )
}
