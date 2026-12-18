import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import type { AuthState } from '../../../../types/auth'
import { defaultCustomization } from '../../../../types/customization'

const signedOut = (): AuthState => ({
  status: 'signedOut',
  userId: null,
  username: null,
  email: null,
  coins: 0,
  customization: defaultCustomization(),
  dailyRewardStreak: 0,
  lastDailyRewardDate: null,
  isPlayGamesAccount: false,
  welcomeCoins: null,
  error: null,
})

let authState: AuthState = signedOut()
const signOut = vi.fn(async () => {})
vi.mock('../../../auth/store', () => ({
  authStore: {
    getState: () => authState,
    subscribe: () => () => {},
    signOut: () => signOut(),
  },
}))

let privacy = { privacyOptionsRequired: false }
const openPrivacyOptions = vi.fn(async () => {})
vi.mock('../../../../services/consent', () => ({
  consent: {
    getState: () => privacy,
    subscribe: () => () => {},
    openPrivacyOptions: () => openPrivacyOptions(),
  },
}))

import { SettingsPopup } from '../SettingsPopup'

const signedIn = (): AuthState => ({
  ...signedOut(),
  status: 'signedIn',
  userId: 'u1',
  username: 'Ahsan',
  email: 'a@b.com',
})

beforeEach(() => {
  authState = signedOut()
  privacy = { privacyOptionsRequired: false }
  signOut.mockClear()
  openPrivacyOptions.mockClear()
})

describe('SettingsPopup', () => {
  it('offers Sign In when signed out, then closes and hands over to the auth screen', () => {
    const onSignIn = vi.fn()
    const onClose = vi.fn()
    render(<SettingsPopup onClose={onClose} onSignIn={onSignIn} />)
    expect(screen.queryByRole('button', { name: /sign out/i })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /sign in/i }))
    expect(onSignIn).toHaveBeenCalled()
    expect(onClose).toHaveBeenCalled()
  })

  it('offers Sign Out instead when signed in, and signs out on tap', () => {
    authState = signedIn()
    render(<SettingsPopup onClose={() => {}} onSignIn={() => {}} />)
    expect(screen.queryByRole('button', { name: /^sign in$/i })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /sign out/i }))
    expect(signOut).toHaveBeenCalled()
  })

  it('offers neither Sign In nor Sign Out to a Play Games account', () => {
    authState = { ...signedIn(), email: 'pgs-a_1@players.invalid', isPlayGamesAccount: true }
    render(<SettingsPopup onClose={() => {}} onSignIn={() => {}} />)
    expect(screen.queryByRole('button', { name: /sign (in|out)/i })).toBeNull()
  })

  it('offers no privacy button where consent does not apply', () => {
    render(<SettingsPopup onClose={() => {}} onSignIn={() => {}} />)
    expect(screen.queryByRole('button', { name: 'PRIVACY' })).toBeNull()
  })

  it('reopens the consent choices from the privacy button where required', () => {
    privacy = { privacyOptionsRequired: true }
    render(<SettingsPopup onClose={() => {}} onSignIn={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'PRIVACY' }))
    expect(openPrivacyOptions).toHaveBeenCalledOnce()
  })

  it('offers the dev test mode only when the app wires it up', () => {
    const onTestMode = vi.fn()
    const { unmount } = render(<SettingsPopup onClose={() => {}} onSignIn={() => {}} />)
    expect(screen.queryByRole('button', { name: /test mode/i })).toBeNull()
    unmount()
    render(<SettingsPopup onClose={() => {}} onSignIn={() => {}} onTestMode={onTestMode} />)
    fireEvent.click(screen.getByRole('button', { name: /test mode/i }))
    expect(onTestMode).toHaveBeenCalled()
  })

  it('closes from the close button', () => {
    const onClose = vi.fn()
    render(<SettingsPopup onClose={onClose} onSignIn={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: /close/i }))
    expect(onClose).toHaveBeenCalled()
  })
})
