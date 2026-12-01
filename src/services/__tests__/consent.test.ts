import { describe, expect, it, vi } from 'vitest'
import { createConsent, isTikTokAllowed, TIKTOK_TCF_VENDOR_ID, type ConsentDeps } from '../consent'
import type { ConsentInfo, TcfConsent } from '../../types/consent'

/** A vendor bit string with consent for exactly the given vendor ids. */
function vendors(...ids: number[]): string {
  const bits = Array<string>(Math.max(0, ...ids)).fill('0')
  for (const id of ids) bits[id - 1] = '1'
  return bits.join('')
}

const accepted: TcfConsent = {
  gdprApplies: true,
  purposeConsents: '1111111111',
  vendorConsents: vendors(755, TIKTOK_TCF_VENDOR_ID),
}

function info(over: Partial<Record<keyof ConsentInfo, unknown>> = {}): ConsentInfo {
  return {
    status: 'OBTAINED',
    isConsentFormAvailable: true,
    canRequestAds: true,
    privacyOptionsRequirementStatus: 'NOT_REQUIRED',
    ...over,
  } as ConsentInfo
}

function deps(over: Partial<ConsentDeps> = {}): ConsentDeps {
  return {
    isNative: true,
    requestInfo: vi.fn(async () => info()),
    showForm: vi.fn(async () => info()),
    showPrivacyOptions: vi.fn(async () => {}),
    readTcf: vi.fn(async () => accepted),
    startTikTok: vi.fn(async () => {}),
    stopTikTok: vi.fn(async () => {}),
    ...over,
  }
}

describe('isTikTokAllowed', () => {
  it('allows TikTok where consent is not required', () => {
    const none = { gdprApplies: false, purposeConsents: '', vendorConsents: '' }
    expect(isTikTokAllowed('NOT_REQUIRED', none)).toBe(true)
  })

  it('allows TikTok under GDPR when storage and the TikTok vendor are both accepted', () => {
    expect(isTikTokAllowed('OBTAINED', accepted)).toBe(true)
  })

  it('refuses when the TikTok vendor was not accepted', () => {
    expect(isTikTokAllowed('OBTAINED', { ...accepted, vendorConsents: vendors(755) })).toBe(false)
  })

  it('refuses when device storage (purpose 1) was not accepted', () => {
    expect(isTikTokAllowed('OBTAINED', { ...accepted, purposeConsents: '0111111111' })).toBe(false)
  })

  it('refuses when the player declined everything', () => {
    const declined = { gdprApplies: true, purposeConsents: '', vendorConsents: '' }
    expect(isTikTokAllowed('OBTAINED', declined)).toBe(false)
  })

  it('refuses while the answer is still required or unknown', () => {
    expect(isTikTokAllowed('REQUIRED', accepted)).toBe(false)
    expect(isTikTokAllowed('UNKNOWN', accepted)).toBe(false)
  })
})

describe('consent.gather', () => {
  it('shows the form when an answer is required, then starts TikTok if accepted', async () => {
    const d = deps({ requestInfo: vi.fn(async () => info({ status: 'REQUIRED', canRequestAds: false })) })

    await expect(createConsent(d).gather()).resolves.toEqual({ canRequestAds: true })

    expect(d.showForm).toHaveBeenCalledOnce()
    expect(d.startTikTok).toHaveBeenCalledOnce()
  })

  it('does not show the form when consent is not required', async () => {
    const d = deps({ requestInfo: vi.fn(async () => info({ status: 'NOT_REQUIRED' })) })

    await createConsent(d).gather()

    expect(d.showForm).not.toHaveBeenCalled()
    expect(d.startTikTok).toHaveBeenCalledOnce()
  })

  it('asks only once however many callers there are', async () => {
    const d = deps()
    const consent = createConsent(d)

    await Promise.all([consent.gather(), consent.gather()])

    expect(d.requestInfo).toHaveBeenCalledOnce()
    expect(d.startTikTok).toHaveBeenCalledOnce()
  })

  it('leaves TikTok off but keeps ads when consent info cannot be fetched', async () => {
    const d = deps({ requestInfo: vi.fn(async () => Promise.reject(new Error('offline'))) })

    await expect(createConsent(d).gather()).resolves.toEqual({ canRequestAds: true })

    expect(d.startTikTok).not.toHaveBeenCalled()
  })

  it('blocks ads and TikTok when the required form fails to show', async () => {
    const d = deps({
      requestInfo: vi.fn(async () => info({ status: 'REQUIRED', canRequestAds: false })),
      showForm: vi.fn(async () => Promise.reject(new Error('no form'))),
    })

    await expect(createConsent(d).gather()).resolves.toEqual({ canRequestAds: false })

    expect(d.startTikTok).not.toHaveBeenCalled()
  })

  it('still allows ads when the TikTok bridge fails', async () => {
    const d = deps({ readTcf: vi.fn(async () => Promise.reject(new Error('no plugin'))) })

    await expect(createConsent(d).gather()).resolves.toEqual({ canRequestAds: true })
  })

  it('does nothing on web', async () => {
    const d = deps({ isNative: false })

    await createConsent(d).gather()

    expect(d.requestInfo).not.toHaveBeenCalled()
    expect(d.startTikTok).not.toHaveBeenCalled()
  })

  it('flags when a privacy options entry point is required', async () => {
    const d = deps({
      requestInfo: vi.fn(async () => info({ privacyOptionsRequirementStatus: 'REQUIRED' })),
    })
    const consent = createConsent(d)
    const listener = vi.fn()
    consent.subscribe(listener)

    await consent.gather()

    expect(consent.getState().privacyOptionsRequired).toBe(true)
    expect(listener).toHaveBeenCalled()
  })
})

describe('consent.openPrivacyOptions', () => {
  it('stops TikTok when the player withdraws consent', async () => {
    const readTcf = vi
      .fn<ConsentDeps['readTcf']>()
      .mockResolvedValueOnce(accepted)
      .mockResolvedValue({ ...accepted, vendorConsents: vendors(755) })
    const d = deps({ readTcf })
    const consent = createConsent(d)
    await consent.gather()

    await consent.openPrivacyOptions()

    expect(d.showPrivacyOptions).toHaveBeenCalledOnce()
    expect(d.stopTikTok).toHaveBeenCalledOnce()
  })

  it('starts TikTok when the player grants consent later', async () => {
    const readTcf = vi
      .fn<ConsentDeps['readTcf']>()
      .mockResolvedValueOnce({ ...accepted, vendorConsents: '' })
      .mockResolvedValue(accepted)
    const d = deps({ readTcf })
    const consent = createConsent(d)
    await consent.gather()
    expect(d.startTikTok).not.toHaveBeenCalled()

    await consent.openPrivacyOptions()

    expect(d.startTikTok).toHaveBeenCalledOnce()
  })

  it('passes the new ad permission on to later callers', async () => {
    const requestInfo = vi
      .fn<ConsentDeps['requestInfo']>()
      .mockResolvedValueOnce(info())
      .mockResolvedValue(info({ canRequestAds: false }))
    const consent = createConsent(deps({ requestInfo }))
    await consent.gather()

    await consent.openPrivacyOptions()

    await expect(consent.gather()).resolves.toEqual({ canRequestAds: false })
  })

  it('never throws when the form fails', async () => {
    const d = deps({ showPrivacyOptions: vi.fn(async () => Promise.reject(new Error('nope'))) })

    await expect(createConsent(d).openPrivacyOptions()).resolves.toBeUndefined()
  })
})
