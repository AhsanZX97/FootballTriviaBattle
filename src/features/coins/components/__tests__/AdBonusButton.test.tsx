import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { RewardedAdOutcome } from '../../../../services/ads'

let auth = { status: 'signedIn' }
vi.mock('../../../auth/store', () => ({
  authStore: { getState: () => auth, subscribe: () => () => {} },
}))

import { createCoinsStore } from '../../store'
import { AdBonusButton } from '../AdBonusButton'

function makeStore(opts: { outcome?: RewardedAdOutcome; remaining?: number } = {}) {
  const showAd = vi.fn(async (): Promise<RewardedAdOutcome> => opts.outcome ?? 'rewarded')
  const listCoinPacks = vi.fn(async () => [])
  const store = createCoinsStore({
    showAd,
    api: {
      claimRewardedAd: vi.fn(async () => 125),
      rewardedAdsRemaining: vi.fn(async () => opts.remaining ?? 4),
      listCoinPacks,
      redeemPurchase: vi.fn(async () => ({ status: 'ok' as const, coins: 0 })),
    },
    auth: { getState: () => auth, applyCoinsUpdate: vi.fn() },
  })
  return { store, showAd, listCoinPacks }
}

const offer = () => screen.queryByRole('button', { name: 'WATCH AD +25' })

beforeEach(() => {
  auth = { status: 'signedIn' }
})

describe('AdBonusButton', () => {
  it('swaps the offer for the coins won, so a reward is only boosted once', async () => {
    const { store, showAd } = makeStore()
    render(<AdBonusButton store={store} />)

    fireEvent.click(offer()!)

    expect(await screen.findByRole('status', { name: /25/ })).toBeDefined()
    expect(offer()).toBeNull()
    expect(showAd).toHaveBeenCalledTimes(1)
  })

  it('keeps offering when repeatable', async () => {
    const { store } = makeStore()
    render(<AdBonusButton store={store} repeatable />)
    await waitFor(() => expect(store.getState().remaining).toBe(4))

    fireEvent.click(offer()!)

    await waitFor(() => expect(store.getState().remaining).toBe(3))
    expect(offer()).not.toBeNull()
  })

  it('disappears once the daily allowance is spent', async () => {
    const { store } = makeStore({ remaining: 0 })
    render(<AdBonusButton store={store} />)

    await waitFor(() => expect(offer()).toBeNull())
  })

  it('offers nothing until the session resolves', () => {
    auth = { status: 'loading' }
    render(<AdBonusButton store={makeStore().store} />)

    expect(offer()).toBeNull()
  })

  it('explains a missing ad and leaves the offer up', async () => {
    const { store } = makeStore({ outcome: 'unavailable' })
    render(<AdBonusButton store={store} />)

    fireEvent.click(offer()!)

    expect(await screen.findByText(/No ad available right now/)).toBeDefined()
    expect(offer()).not.toBeNull()
  })

  it('does not show an error left over from somewhere else', async () => {
    const { store } = makeStore({ outcome: 'unavailable' })
    await store.watchAdForCoins()
    render(<AdBonusButton store={store} />)

    expect(screen.queryByText(/No ad available/)).toBeNull()
  })

  it('checks the allowance without loading the coin packs', async () => {
    const { store, listCoinPacks } = makeStore()
    render(<AdBonusButton store={store} />)

    await waitFor(() => expect(store.getState().remaining).toBe(4))
    expect(listCoinPacks).not.toHaveBeenCalled()
  })
})
