import { beforeEach, describe, expect, it, vi } from 'vitest'

const plugin = vi.hoisted(() => ({
  isBillingSupported: vi.fn(),
  getProducts: vi.fn(),
  purchaseProduct: vi.fn(),
  getPurchases: vi.fn(),
  acknowledgePurchase: vi.fn(),
  consumePurchase: vi.fn(),
}))
vi.mock('../platform', () => ({ isNative: true }))
vi.mock('@capgo/native-purchases', () => ({
  NativePurchases: plugin,
  PURCHASE_TYPE: { INAPP: 'inapp' },
}))

import {
  fetchPrices,
  listUnconsumed,
  ownsRemoveAds,
  purchasePack,
  purchaseRemoveAds,
  REMOVE_ADS_PRODUCT_ID,
} from '../billing'

const held = (over: Record<string, unknown> = {}) => ({
  productIdentifier: REMOVE_ADS_PRODUCT_ID,
  purchaseToken: 'ads-tok',
  purchaseState: '1',
  isAcknowledged: true,
  ...over,
})

beforeEach(() => {
  vi.resetAllMocks()
  plugin.getPurchases.mockResolvedValue({ purchases: [] })
})

describe('ownsRemoveAds', () => {
  it('is true once Play holds a completed purchase', async () => {
    plugin.getPurchases.mockResolvedValue({ purchases: [held()] })
    await expect(ownsRemoveAds()).resolves.toBe(true)
    expect(plugin.acknowledgePurchase).not.toHaveBeenCalled()
  })

  it('is false while payment is still pending', async () => {
    plugin.getPurchases.mockResolvedValue({ purchases: [held({ purchaseState: '2' })] })
    await expect(ownsRemoveAds()).resolves.toBe(false)
  })

  it('acknowledges an unacknowledged purchase, which Google would otherwise refund', async () => {
    plugin.getPurchases.mockResolvedValue({ purchases: [held({ isAcknowledged: false })] })
    await expect(ownsRemoveAds()).resolves.toBe(true)
    expect(plugin.acknowledgePurchase).toHaveBeenCalledWith({ purchaseToken: 'ads-tok' })
  })

  it('still counts as owned when acknowledging fails, to be retried next time', async () => {
    plugin.getPurchases.mockResolvedValue({ purchases: [held({ isAcknowledged: false })] })
    plugin.acknowledgePurchase.mockRejectedValue(new Error('offline'))
    await expect(ownsRemoveAds()).resolves.toBe(true)
  })

  it('is false when Play cannot be asked', async () => {
    plugin.getPurchases.mockRejectedValue(new Error('disconnected'))
    await expect(ownsRemoveAds()).resolves.toBe(false)
  })
})

describe('listUnconsumed', () => {
  it('leaves Remove Ads out, so the coin sweep can never consume it', async () => {
    plugin.getPurchases.mockResolvedValue({
      purchases: [held(), { productIdentifier: 'coins_500', purchaseToken: 'coin-tok' }],
    })
    await expect(listUnconsumed()).resolves.toEqual([
      { productId: 'coins_500', purchaseToken: 'coin-tok' },
    ])
  })
})

describe('purchasing', () => {
  it('never buys Remove Ads as a consumable', async () => {
    plugin.purchaseProduct.mockResolvedValue({ purchaseToken: 'ads-tok' })
    await expect(purchaseRemoveAds()).resolves.toBe('ok')
    expect(plugin.purchaseProduct).toHaveBeenCalledWith(
      expect.objectContaining({
        productIdentifier: REMOVE_ADS_PRODUCT_ID,
        isConsumable: false,
        autoAcknowledgePurchases: true,
      }),
    )
  })

  // The Android plugin's own rejection messages.
  it.each([
    ['Purchase is not purchased', 'cancelled'],
    ['Purchase is pending', 'pending'],
    ['Product not found', 'unavailable'],
  ])('reads "%s" as %s', async (message, status) => {
    plugin.purchaseProduct.mockRejectedValue(new Error(message))
    await expect(purchaseRemoveAds()).resolves.toBe(status)
    await expect(purchasePack('coins_500')).resolves.toEqual({ status })
  })
})

describe('billing calls', () => {
  it('run one at a time, because each new one tears down the last connection', async () => {
    let finish: (v: unknown) => void = () => {}
    plugin.getPurchases.mockReturnValue(new Promise((r) => (finish = r)))
    plugin.getProducts.mockResolvedValue({ products: [] })

    const owns = ownsRemoveAds()
    const prices = fetchPrices(['coins_500'])
    await vi.waitFor(() => expect(plugin.getPurchases).toHaveBeenCalled())
    expect(plugin.getProducts).not.toHaveBeenCalled()

    finish({ purchases: [] })
    await Promise.all([owns, prices])
    expect(plugin.getProducts).toHaveBeenCalledOnce()
  })

  it('give up on a query Play never answers, so it cannot block a purchase', async () => {
    vi.useFakeTimers()
    try {
      plugin.getPurchases.mockReturnValue(new Promise(() => {}))
      plugin.purchaseProduct.mockResolvedValue({ purchaseToken: 'ads-tok' })

      const owns = ownsRemoveAds()
      const bought = purchaseRemoveAds()
      await vi.advanceTimersByTimeAsync(20_000)

      await expect(owns).resolves.toBe(false)
      await expect(bought).resolves.toBe('ok')
    } finally {
      vi.useRealTimers()
    }
  })

  it('never time out a purchase, which waits on the player', async () => {
    vi.useFakeTimers()
    try {
      let pay: (v: unknown) => void = () => {}
      plugin.purchaseProduct.mockReturnValue(new Promise((r) => (pay = r)))

      const bought = purchaseRemoveAds()
      await vi.advanceTimersByTimeAsync(600_000)
      pay({ purchaseToken: 'ads-tok' })

      await expect(bought).resolves.toBe('ok')
    } finally {
      vi.useRealTimers()
    }
  })
})
