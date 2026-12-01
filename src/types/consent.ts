import type { AdmobConsentInfo } from '@capacitor-community/admob'

/** What Google's consent form recorded, in the IAB TCF format it writes to the device. */
export type TcfConsent = {
  gdprApplies: boolean
  /** One '0'/'1' per TCF purpose; the first character is purpose 1. */
  purposeConsents: string
  /** One '0'/'1' per vendor id; the first character is vendor 1. */
  vendorConsents: string
}

export type ConsentInfo = Pick<
  AdmobConsentInfo,
  'status' | 'isConsentFormAvailable' | 'canRequestAds' | 'privacyOptionsRequirementStatus'
>

export type ConsentState = {
  /** True where the player must be offered a way to change their answer. */
  privacyOptionsRequired: boolean
}
