import { useEffect, useState } from 'react'
import { useSuppressBanner } from '../../../services/ads'
import { AdBonusButton } from '../../coins/components/AdBonusButton'
import { DailyRewardCard } from './DailyRewardCard'
import './DailyRewardPopup.css'
import { useT } from '../../../services/i18n/store'
import { useRewardStatus } from '../useRewardStatus'
import { Flame } from '../../../components/Flame'

type Props = {
  onClose: () => void
}

/** Bottom sheet auto-shown once per day on the intro when a login reward is
 * waiting, a player's very first launch included. After a successful claim it
 * stays up with an ad bonus on offer, until the player moves on. */
export function DailyRewardPopup({ onClose }: Props) {
  const t = useT()
  useSuppressBanner()
  const { status } = useRewardStatus()
  const [claimed, setClaimed] = useState(false)

  // Escape / backdrop dismiss, matching the app's other overlays.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div
      className="daily-popup daily-popup--sheet"
      role="dialog"
      aria-modal="true"
      aria-label={t('dailyReward.popupAria')}
      onClick={onClose}
    >
      <div className="daily-popup__panel" onClick={(e) => e.stopPropagation()}>
        <div className="daily-popup__head">
          <Flame className="daily-popup__flame" />
          <h2 className="daily-popup__title">
            {status.day > 1 ? `${status.day}-DAY STREAK` : 'START A STREAK'}
          </h2>
          <button
            type="button"
            className="daily-popup__close"
            aria-label={t('common.closeAria')}
            onClick={onClose}
          >
            ✕
          </button>
        </div>
        <div className="daily-popup__body">
          <DailyRewardCard onClaimed={() => setClaimed(true)} />
          {claimed && (
            <div className="daily-popup__after">
              <AdBonusButton />
              <button type="button" className="daily-reward__claim" onClick={onClose}>
                CONTINUE
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
