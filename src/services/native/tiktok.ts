import { registerPlugin } from '@capacitor/core'
import type { TcfConsent } from '../../types/consent'

/** Mirrors TikTokPlugin.java. Android-only; call only when native. */
export interface TikTokPlugin {
  /** The IAB TCF values Google's consent form saved on this device. */
  readConsent(): Promise<TcfConsent>
  /** Starts the TikTok SDK. A no-op without an app secret or if already running. */
  start(): Promise<void>
  /** Drops queued events and shuts the SDK down. A no-op if it never started. */
  stop(): Promise<void>
}

export const TikTok = registerPlugin<TikTokPlugin>('TikTok')
