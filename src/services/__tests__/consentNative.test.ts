import { describe, expect, it, vi } from 'vitest'

/** Like Capacitor's real plugin proxy: every property is a native method, `then`
 * included. An unimplemented one never calls the callbacks it was handed, so
 * resolving a promise with the proxy itself hangs forever. */
const calls: string[] = []
vi.mock('@capacitor-community/admob', () => {
  const methods: Record<string, () => Promise<unknown>> = {
    requestConsentInfo: async () => ({
      status: 'NOT_REQUIRED',
      canRequestAds: true,
      privacyOptionsRequirementStatus: 'REQUIRED',
    }),
    showPrivacyOptionsForm: async () => {},
  }
  const AdMob = new Proxy(
    {},
    {
      get: (_, prop: string) => () => {
        calls.push(prop)
        return methods[prop]?.() ?? Promise.reject(new Error(`${prop} is not implemented`))
      },
    },
  )
  return { AdMob }
})
vi.mock('../platform', () => ({ isNative: true }))
vi.mock('../native/tiktok', () => ({
  TikTok: {
    readConsent: async () => ({ gdprApplies: false, purposeConsents: '', vendorConsents: '' }),
    start: async () => {},
    stop: async () => {},
  },
}))

import { consent } from '../consent'

describe('consent against a real-shaped Capacitor plugin', () => {
  it('settles instead of hanging on the AdMob plugin proxy', async () => {
    await expect(consent.gather()).resolves.toEqual({ canRequestAds: true })

    expect(consent.getState().privacyOptionsRequired).toBe(true)
    expect(calls).not.toContain('then')
  }, 2000)
})
