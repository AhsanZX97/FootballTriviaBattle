import { LEVELS } from '../../game/levels/manifest'
import { unlockAt } from '../../game/levels/rewards'
import { analytics } from '../../services/analytics'
import {
  fetchLevelUnlockPrices,
  ownedLevelUnlocks,
  purchaseLevelUnlock,
  type PermanentPurchase,
} from '../../services/billing'
import { getItem, setItem } from '../../services/storage'

const STORAGE_KEY = 'ftb.levelUnlocks'

export interface LevelUnlockState {
  /** Levels opened with real money. */
  owned: readonly number[]
  /** Play's own localized price per level. A level it can't sell is absent. */
  prices: Readonly<Record<number, string>>
  buying: boolean
  /** Surfaced when a purchase doesn't complete; cleared on the next attempt. */
  error: string | null
}

export interface LevelUnlockDeps {
  billing: {
    owned(): Promise<number[]>
    fetchPrices(): Promise<Record<number, string>>
    purchase(level: number): Promise<PermanentPurchase>
  }
  track(name: 'level_unlock_purchased', props: { level: number }): void
  storage: {
    getItem(key: string): string | null
    setItem(key: string, value: string): void
  }
}

const sellableLevels = LEVELS.map((l) => l.level).filter((level) => unlockAt(level) > 0)

const defaultDeps: LevelUnlockDeps = {
  billing: {
    owned: ownedLevelUnlocks,
    fetchPrices: () => fetchLevelUnlockPrices(sellableLevels),
    purchase: purchaseLevelUnlock,
  },
  track: (name, props) => analytics.track(name, props),
  storage: { getItem, setItem },
}

function readOwned(raw: string | null): number[] {
  try {
    const parsed: unknown = JSON.parse(raw ?? '[]')
    return Array.isArray(parsed) ? parsed.filter((n): n is number => Number.isInteger(n)) : []
  } catch {
    return []
  }
}

/**
 * Levels bought outright. Google Play is the record of who owns what, so it
 * needs no account and follows the player's Google login to a new phone. The
 * stored list only keeps levels open until Play has answered.
 */
export function createLevelUnlockStore(deps: LevelUnlockDeps = defaultDeps) {
  const { billing, storage } = deps
  let state: LevelUnlockState = {
    owned: readOwned(storage.getItem(STORAGE_KEY)),
    prices: {},
    buying: false,
    error: null,
  }
  const listeners = new Set<() => void>()
  let attempts = 0

  const set = (patch: Partial<LevelUnlockState>) => {
    state = { ...state, ...patch }
    listeners.forEach((l) => l())
  }

  function setOwned(owned: readonly number[]): void {
    storage.setItem(STORAGE_KEY, JSON.stringify(owned))
    set({ owned })
  }

  const addOwned = (levels: readonly number[]) => setOwned([...new Set([...state.owned, ...levels])])

  async function refresh(): Promise<void> {
    const startedAt = attempts
    const owned = await billing.owned()
    if (owned.length > 0) addOwned(owned)
    const prices = await billing.fetchPrices()
    // "Owns nothing" can also mean Play didn't answer. Prices prove it did, so
    // only then is a missing purchase a real refund. Nor if a purchase began
    // meanwhile: this answer predates it.
    if (Object.keys(prices).length === 0) return
    set({ prices })
    if (attempts === startedAt && state.owned.some((level) => !owned.includes(level))) setOwned(owned)
  }

  async function buy(level: number): Promise<void> {
    if (state.buying || state.owned.includes(level)) return
    attempts++
    set({ buying: true, error: null })
    const result = await billing.purchase(level)
    if (result === 'ok') {
      addOwned([level])
      deps.track('level_unlock_purchased', { level })
    } else if ((await billing.owned()).includes(level)) {
      // Play refuses to sell it twice, and reports that like any other failure.
      addOwned([level])
    } else if (result === 'pending') {
      set({ error: 'Your payment is pending. The level opens once it clears.' })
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
    clearError: () => set({ error: null }),
  }
}

export type LevelUnlockStore = ReturnType<typeof createLevelUnlockStore>

export const levelUnlockStore = createLevelUnlockStore()
