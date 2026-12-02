import type { ConsentInfo, ConsentState, TcfConsent } from '../types/consent'
import { TikTok } from './native/tiktok'
import { isNative } from './platform'

/** TikTok's id on the IAB TCF Global Vendor List ("TikTok Ad Network"). */
export const TIKTOK_TCF_VENDOR_ID = 986

/**
 * Whether the TikTok SDK may run. Under GDPR (EEA, UK, Switzerland) that takes
 * consent to both device storage (purpose 1) and TikTok as a vendor, so TikTok
 * must be listed as a partner in the AdMob consent message.
 */
export function isTikTokAllowed(status: string, tcf: TcfConsent): boolean {
  if (status !== 'NOT_REQUIRED' && status !== 'OBTAINED') return false
  if (!tcf.gdprApplies) return true
  return (
    tcf.purposeConsents.charAt(0) === '1' &&
    tcf.vendorConsents.charAt(TIKTOK_TCF_VENDOR_ID - 1) === '1'
  )
}

export type ConsentDeps = {
  isNative: boolean
  requestInfo: () => Promise<ConsentInfo>
  /** Shows Google's consent form if an answer is still owed. */
  showForm: () => Promise<Omit<ConsentInfo, 'isConsentFormAvailable'>>
  showPrivacyOptions: () => Promise<void>
  readTcf: () => Promise<TcfConsent>
  startTikTok: () => Promise<void>
  stopTikTok: () => Promise<void>
}

type AdPermission = { canRequestAds: boolean }

// Resolves to the module, never to `AdMob` itself: a Capacitor plugin proxy
// answers to any property, `then` included, so a promise handed one never settles.
const admobModule = () => import('@capacitor-community/admob')

const nativeDeps: ConsentDeps = {
  isNative,
  requestInfo: async () => (await admobModule()).AdMob.requestConsentInfo(),
  showForm: async () => (await admobModule()).AdMob.showConsentForm(),
  showPrivacyOptions: async () => (await admobModule()).AdMob.showPrivacyOptionsForm(),
  readTcf: () => TikTok.readConsent(),
  startTikTok: () => TikTok.start(),
  stopTikTok: () => TikTok.stop(),
}

export function createConsent(deps: ConsentDeps = nativeDeps) {
  let state: ConsentState = { privacyOptionsRequired: false }
  const listeners = new Set<() => void>()
  let pending: Promise<AdPermission> | null = null
  let tikTokRunning = false

  function publish(info: ConsentInfo): void {
    const privacyOptionsRequired = info.privacyOptionsRequirementStatus === 'REQUIRED'
    if (privacyOptionsRequired === state.privacyOptionsRequired) return
    state = { privacyOptionsRequired }
    listeners.forEach((listener) => listener())
  }

  async function syncTikTok(status: string): Promise<void> {
    try {
      const allowed = isTikTokAllowed(status, await deps.readTcf())
      if (allowed === tikTokRunning) return
      await (allowed ? deps.startTikTok() : deps.stopTikTok())
      tikTokRunning = allowed
    } catch {
      // attribution must never break the game or hold back ads
    }
  }

  async function run(): Promise<AdPermission> {
    if (!deps.isNative) return { canRequestAds: false }
    let info: ConsentInfo
    try {
      info = await deps.requestInfo()
    } catch {
      // Offline, or no consent message configured. Ads carry on as the AdMob
      // SDK sees fit; TikTok stays off because nothing has permitted it.
      return { canRequestAds: true }
    }
    try {
      if (info.status === 'REQUIRED' && info.isConsentFormAvailable) {
        info = { ...info, ...(await deps.showForm()) }
      }
    } catch {
      // the answer is still owed, which `info` already says
    }
    publish(info)
    await syncTikTok(info.status)
    return { canRequestAds: info.canRequestAds }
  }

  return {
    /** Collects consent once per launch; every caller shares the same answer. */
    gather(): Promise<AdPermission> {
      pending ??= run()
      return pending
    },
    /** Lets the player change their answer. Never throws. */
    async openPrivacyOptions(): Promise<void> {
      try {
        await deps.showPrivacyOptions()
        const info = await deps.requestInfo()
        pending = Promise.resolve({ canRequestAds: info.canRequestAds })
        publish(info)
        await syncTikTok(info.status)
      } catch {
        // the previous answer stands
      }
    },
    getState: () => state,
    subscribe(listener: () => void): () => void {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

export const consent = createConsent()
