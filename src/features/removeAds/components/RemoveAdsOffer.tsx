import { useEffect, useSyncExternalStore } from 'react'
import { removeAdsStore, type RemoveAdsStore } from '../store'
import './RemoveAdsOffer.css'

type Props = {
  /** Defaults to the real singleton; tests inject a fake. */
  store?: RemoveAdsStore
}

/** The Remove Ads row in Get Coins and Settings. Renders nothing until Play has
 * a price for it: a buy button with no price is not something to show. */
export function RemoveAdsOffer({ store = removeAdsStore }: Props) {
  const { owned, priceString, buying, error } = useSyncExternalStore(store.subscribe, store.getState)

  useEffect(() => {
    void store.refresh()
  }, [store])

  if (owned) return <p className="remove-ads__owned">ADS REMOVED</p>
  if (priceString === null) return null

  return (
    <section className="remove-ads">
      <div className="remove-ads__text">
        <h3 className="remove-ads__title">REMOVE ADS</h3>
        <p className="remove-ads__note">No more banners, forever. Bonus ads stay optional.</p>
      </div>
      <button
        type="button"
        className="remove-ads__buy"
        aria-label={`Remove ads for ${priceString}`}
        disabled={buying}
        onClick={() => void store.buy()}
      >
        {buying ? '…' : priceString}
      </button>
      {error && <p className="remove-ads__error">{error}</p>}
    </section>
  )
}
