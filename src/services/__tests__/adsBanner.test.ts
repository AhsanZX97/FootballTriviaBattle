import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderHook } from '@testing-library/react'

const admob = vi.hoisted(() => ({
  initialize: vi.fn(async () => {}),
  addListener: vi.fn(async () => ({ remove: vi.fn() })),
  showBanner: vi.fn(async () => {}),
  hideBanner: vi.fn(async () => {}),
  resumeBanner: vi.fn(async () => {}),
}))
vi.mock('../platform', () => ({ isNative: true }))
vi.mock('../consent', () => ({ consent: { gather: async () => ({ canRequestAds: true }) } }))
vi.mock('@capacitor-community/admob', () => ({
  AdMob: admob,
  MaxAdContentRating: { General: 'General' },
  BannerAdPluginEvents: { SizeChanged: 'size', FailedToLoad: 'failed' },
  BannerAdPosition: { BOTTOM_CENTER: 'bottom' },
  BannerAdSize: { ADAPTIVE_BANNER: 'adaptive' },
}))

let ads: typeof import('../ads')

beforeEach(async () => {
  vi.clearAllMocks()
  vi.resetModules()
  ads = await import('../ads')
})

describe('setBannersRemoved', () => {
  it('shows the banner for a player who has not paid', async () => {
    renderHook(() => ads.useBottomBanner(true))
    await vi.waitFor(() => expect(admob.showBanner).toHaveBeenCalledOnce())
  })

  it('never requests a banner once ads are removed', async () => {
    ads.setBannersRemoved(true)
    renderHook(() => ads.useBottomBanner(true))
    await ads.showBottomBanner()
    expect(admob.showBanner).not.toHaveBeenCalled()
  })

  it('takes down a banner that is already up, straight after paying', async () => {
    renderHook(() => ads.useBottomBanner(true))
    await vi.waitFor(() => expect(admob.showBanner).toHaveBeenCalledOnce())

    ads.setBannersRemoved(true)
    await vi.waitFor(() => expect(admob.hideBanner).toHaveBeenCalledOnce())
  })

  it('brings the banner back after a refund', async () => {
    ads.setBannersRemoved(true)
    renderHook(() => ads.useBottomBanner(true))
    ads.setBannersRemoved(false)
    await vi.waitFor(() => expect(admob.showBanner).toHaveBeenCalledOnce())
  })
})
