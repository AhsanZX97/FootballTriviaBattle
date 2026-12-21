import { setBannersRemoved } from '../../services/ads'
import { analytics } from '../../services/analytics'
import {
  fetchPrices,
  ownsRemoveAds,
  purchaseRemoveAds,
  REMOVE_ADS_PRODUCT_ID,
  type RemoveAdsPurchase,
} from '../../services/billing'
import { getItem, removeItem, setItem } from '../../services/storage'

const STORAGE_KEY = 'ftb.removeAds'

export interface RemoveAdsState {
  owned: boolean
  /** Play's own localized price, or null while it can't be sold. */
  priceString: string | null
  buying: boolean
  /** Surfaced when a purchase doesn't complete; cleared on the next attempt. */
  error: string | null
}

export interface RemoveAdsDeps {
  billing: {
    owns(): Promise<boolean>
    fetchPrice(): Promise<string | null>
    purchase(): Promise<RemoveAdsPurchase>
  }
  setBannersRemoved(removed: boolean): void
  track(name: 'remove_ads_purchased', props: Record<string, never>): void
  storage: {
    getItem(key: string): string | null
    setItem(key: string, value: string): void
    removeItem(key: string): void
  }
}

const defaultDeps: RemoveAdsDeps = {
  billing: {
    owns: ownsRemoveAds,
    fetchPrice: async () => (await fetchPrices([REMOVE_ADS_PRODUCT_ID]))[REMOVE_ADS_PRODUCT_ID] ?? null,
    purchase: purchaseRemoveAds,
  },
  setBannersRemoved,
  track: (name, props) => analytics.track(name, props),
  storage: { getItem, setItem, removeItem },
}

/**
 * The one-time Remove Ads purchase. Google Play is the record of who owns it,
 * so it needs no account and follows the player's Google login to a new phone.
 * The stored flag only keeps banners away until Play has answered.
 */
export function createRemoveAdsStore(deps: RemoveAdsDeps = defaultDeps) {
  const { billing, storage } = deps
  let state: RemoveAdsState = {
    owned: storage.getItem(STORAGE_KEY) === '1',
    priceString: null,
    buying: false,
    error: null,
  }
  const listeners = new Set<() => void>()
  let attempts = 0
  if (state.owned) deps.setBannersRemoved(true)

  const set = (patch: Partial<RemoveAdsState>) => {
    state = { ...state, ...patch }
    listeners.forEach((l) => l())
  }

  function setOwned(owned: boolean): void {
    if (owned) storage.setItem(STORAGE_KEY, '1')
    else storage.removeItem(STORAGE_KEY)
    deps.setBannersRemoved(owned)
    set({ owned })
  }

  async function refresh(): Promise<void> {
    const startedAt = attempts
    if (await billing.owns()) {
      setOwned(true)
      return
    }
    const priceString = await billing.fetchPrice()
    // "Not owned" can also mean Play didn't answer. A price proves it did, so
    // only then is a missing purchase a real refund. No price, no change. Nor
    // if a purchase began meanwhile: this answer predates it.
    if (priceString === null || attempts !== startedAt) return
    set({ priceString })
    if (state.owned) setOwned(false)
  }

  async function buy(): Promise<void> {
    if (state.buying || state.owned) return
    attempts++
    set({ buying: true, error: null })
    const result = await billing.purchase()
    if (result === 'ok') {
      setOwned(true)
      deps.track('remove_ads_purchased', {})
    } else if (await billing.owns()) {
      // Play refuses to sell it twice, and reports that like any other failure.
      setOwned(true)
    } else if (result === 'pending') {
      set({ error: 'Your payment is pending. Ads go away once it clears.' })
    } else if (result === 'unavailable') {
      set({ error: 'The store is unavailable right now. Try again in a moment.' })
    }
    set({ buying: false })
  }

  return {
    getState: () => state,
    subscribe(listener: () => void): () => void {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    refresh,
    buy,
  }
}

export type RemoveAdsStore = ReturnType<typeof createRemoveAdsStore>

export const removeAdsStore = createRemoveAdsStore()
