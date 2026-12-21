import { useEffect, useState, useSyncExternalStore } from 'react'
import { getMasterVolume, setMasterVolume } from '../../../services/sound'
import { consent } from '../../../services/consent'
import { authStore } from '../../auth/store'
import { RemoveAdsOffer } from '../../removeAds/components/RemoveAdsOffer'
import './SettingsPopup.css'
import { useT } from '../../../services/i18n/store'

type Props = {
  onClose: () => void
  /** Takes a signed-out player to the auth screen. */
  onSignIn: () => void
  /** Dev-only animation sandbox; the button is compiled out of release builds. */
  onTestMode?: () => void
}

/** Everything that used to be loose chips and corner icons on the home screen:
 * volume, account, privacy choices and the developer's X link. Shares the
 * ShopPopup panel skin. */
export function SettingsPopup({ onClose, onSignIn, onTestMode }: Props) {
  const t = useT()
  const auth = useSyncExternalStore(authStore.subscribe, authStore.getState)
  const { privacyOptionsRequired } = useSyncExternalStore(consent.subscribe, consent.getState)
  const [volume, setVolume] = useState(getMasterVolume)
  const signedIn = auth.status === 'signedIn'

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div className="settings" role="dialog" aria-modal="true" aria-label="Settings" onClick={onClose}>
      <div className="settings__panel" onClick={(e) => e.stopPropagation()}>
        <div className="settings__head">
          <h2 className="settings__title">SETTINGS</h2>
          <button type="button" className="settings__close" aria-label={t('common.closeAria')} onClick={onClose}>
            ✕
          </button>
        </div>

        <label className="settings__row">
          <span className="settings__label">VOLUME</span>
          <input
            type="range"
            className="settings__slider"
            aria-label={t('sound.masterVolume')}
            min={0}
            max={1}
            step={0.05}
            value={volume}
            onChange={(e) => {
              const v = Number(e.target.value)
              setVolume(v)
              setMasterVolume(v)
            }}
          />
        </label>

        {/* A Play Games account is deliberately given no way out: it has no
            password and an unroutable email, so signing out would strand the
            player on a sign-in screen that cannot let them back in. */}
        {signedIn && auth.isPlayGamesAccount ? null : signedIn ? (
          <button
            type="button"
            className="settings__btn"
            onClick={() => {
              void authStore.signOut()
              onClose()
            }}
          >
            {t('intro.signOut')}
          </button>
        ) : (
          <button
            type="button"
            className="settings__btn"
            onClick={() => {
              onClose()
              onSignIn()
            }}
          >
            {t('intro.signIn')}
          </button>
        )}

        <RemoveAdsOffer />

        {/* Where consent applies, the player must be able to change their answer. */}
        {privacyOptionsRequired && (
          <button type="button" className="settings__btn" onClick={() => void consent.openPrivacyOptions()}>
            PRIVACY
          </button>
        )}

        {__TEST_MODE__ && onTestMode && (
          <button
            type="button"
            className="settings__btn"
            onClick={() => {
              onClose()
              onTestMode()
            }}
          >
            TEST MODE
          </button>
        )}

        <a
          className="settings__link"
          href="https://x.com/RedZX97"
          target="_blank"
          rel="noreferrer noopener"
        >
          FOLLOW THE DEV ON X
        </a>
      </div>
    </div>
  )
}
