import { describe, expect, it, vi } from 'vitest'
import type { RemoveAdsPurchase } from '../../../services/billing'
import { createRemoveAdsStore } from '../store'

function makeDeps(opts: { owns?: boolean; price?: string | null; attempt?: RemoveAdsPurchase; cached?: boolean } = {}) {
  const data: Record<string, string> = opts.cached ? { 'ftb.removeAds': '1' } : {}
  return {
    data,
    billing: {
      owns: vi.fn(async () => opts.owns ?? false),
      fetchPrice: vi.fn(async () => (opts.price === undefined ? '$2.99' : opts.price)),
      purchase: vi.fn(async () => opts.attempt ?? ('ok' as const)),
    },
    setBannersRemoved: vi.fn(),
    track: vi.fn(),
    storage: {
      getItem: (k: string) => data[k] ?? null,
      setItem: (k: string, v: string) => void (data[k] = v),
      removeItem: (k: string) => void delete data[k],
    },
  }
}

describe('remove ads store', () => {
  it('hides banners from the first frame for a player who paid before', () => {
    const deps = makeDeps({ cached: true })
    const store = createRemoveAdsStore(deps)
    expect(store.getState().owned).toBe(true)
    expect(deps.setBannersRemoved).toHaveBeenCalledWith(true)
  })

  it('offers it at the price Play reports', async () => {
    const store = createRemoveAdsStore(makeDeps())
    await store.refresh()
    expect(store.getState()).toMatchObject({ owned: false, priceString: '$2.99' })
  })

  it('restores a purchase made on another install', async () => {
    const deps = makeDeps({ owns: true })
    const store = createRemoveAdsStore(deps)
    await store.refresh()
    expect(store.getState().owned).toBe(true)
    expect(deps.setBannersRemoved).toHaveBeenLastCalledWith(true)
    expect(deps.data['ftb.removeAds']).toBe('1')
    expect(deps.track).not.toHaveBeenCalled()
  })

  it('brings ads back after a refund', async () => {
    const deps = makeDeps({ cached: true, owns: false })
    const store = createRemoveAdsStore(deps)
    await store.refresh()
    expect(store.getState().owned).toBe(false)
    expect(deps.setBannersRemoved).toHaveBeenLastCalledWith(false)
    expect(deps.data['ftb.removeAds']).toBeUndefined()
  })

  it('keeps ads off for a paid player when Play cannot be reached', async () => {
    const deps = makeDeps({ cached: true, owns: false, price: null })
    const store = createRemoveAdsStore(deps)
    await store.refresh()
    expect(store.getState().owned).toBe(true)
    expect(deps.setBannersRemoved).not.toHaveBeenCalledWith(false)
  })

  it('removes ads as soon as the purchase goes through', async () => {
    const deps = makeDeps()
    const store = createRemoveAdsStore(deps)
    await store.buy()
    expect(store.getState()).toMatchObject({ owned: true, buying: false, error: null })
    expect(deps.setBannersRemoved).toHaveBeenLastCalledWith(true)
    expect(deps.track).toHaveBeenCalledWith('remove_ads_purchased', {})
  })

  it('says nothing when the player backs out', async () => {
    const store = createRemoveAdsStore(makeDeps({ attempt: 'cancelled' }))
    await store.buy()
    expect(store.getState()).toMatchObject({ owned: false, buying: false, error: null })
  })

  it('recognises a player who already owns it instead of reporting a failure', async () => {
    const deps = makeDeps({ attempt: 'cancelled', owns: true })
    const store = createRemoveAdsStore(deps)
    await store.buy()
    expect(store.getState().owned).toBe(true)
    expect(deps.track).not.toHaveBeenCalled()
  })

  it.each([
    ['pending', /payment is pending/i],
    ['unavailable', /store is unavailable/i],
  ] as const)('explains a purchase that ended %s', async (attempt, message) => {
    const store = createRemoveAdsStore(makeDeps({ attempt }))
    await store.buy()
    expect(store.getState().owned).toBe(false)
    expect(store.getState().error).toMatch(message)
  })

  it('is not undone by an ownership check that started before the purchase', async () => {
    const deps = makeDeps()
    let answer: (price: string) => void = () => {}
    deps.billing.fetchPrice.mockReturnValue(new Promise((r) => (answer = r)))
    const store = createRemoveAdsStore(deps)

    const stale = store.refresh()
    await vi.waitFor(() => expect(deps.billing.fetchPrice).toHaveBeenCalled())
    await store.buy()
    answer('$2.99')
    await stale

    expect(store.getState().owned).toBe(true)
  })

  it('ignores a second tap while buying', async () => {
    const deps = makeDeps()
    const store = createRemoveAdsStore(deps)
    await Promise.all([store.buy(), store.buy()])
    expect(deps.billing.purchase).toHaveBeenCalledOnce()
  })
})
