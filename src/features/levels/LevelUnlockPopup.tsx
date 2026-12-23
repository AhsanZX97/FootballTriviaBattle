import { useEffect, useRef, useSyncExternalStore } from 'react'
import { levelOf } from '../../game/levels/manifest'
import { totalSolved } from '../../game/levels/progress'
import { unlockAt } from '../../game/levels/rewards'
import { useSuppressBanner } from '../../services/ads'
import { PrizeBadge } from './PrizeBadge'
import { levelStore } from './store'
import { levelUnlockStore, type LevelUnlockStore } from './unlockStore'
import '../challenges/components/DailyRewardPopup.css'
import './LevelScreen.css'

type Props = {
  level: number
  onClose: () => void
  /** The level is now the player's: called once, right after it opens. */
  onUnlocked: () => void
  /** Defaults to the real singleton; tests inject a fake. */
  store?: LevelUnlockStore
}

/** Offered when a locked level is tapped: keep solving, or buy it now. */
export function LevelUnlockPopup({ level, onClose, onUnlocked, store = levelUnlockStore }: Props) {
  useSuppressBanner()
  const { owned, prices, buying, error } = useSyncExternalStore(store.subscribe, store.getState)
  const { solved } = useSyncExternalStore(levelStore.subscribe, levelStore.getState)
  const def = levelOf(level)
  const price = prices[level]
  const isOwned = owned.includes(level)
  const left = Math.max(0, unlockAt(level) - totalSolved(solved))
  const title = `UNLOCK LEVEL ${level}`

  const onUnlockedRef = useRef(onUnlocked)
  useEffect(() => {
    onUnlockedRef.current = onUnlocked
  })
  useEffect(() => {
    if (isOwned) onUnlockedRef.current()
  }, [isOwned])

  useEffect(() => {
    store.clearError()
    void store.refresh()
  }, [store])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div className="daily-popup" role="dialog" aria-modal="true" aria-label={title} onClick={onClose}>
      <div className="daily-popup__panel level-prize-popup" onClick={(e) => e.stopPropagation()}>
        <div className="daily-popup__head">
          <h2 className="daily-popup__title">{title}</h2>
        </div>
        <div className="daily-popup__body level-prize-popup__body">
          {def && <p className="level-prize-popup__name">{def.title}</p>}
          {def && <PrizeBadge prize={def.prize} claimed={false} decorative />}
          <p className="level-prize-popup__label">
            Solve {left} more {left === 1 ? 'question' : 'questions'} to open it free
            {price ? ', or unlock it now.' : '.'}
          </p>
          <div className="level-prize-popup__actions">
            {price && (
              <button
                type="button"
                className="pixel-card pixel-card--center"
                disabled={buying}
                onClick={() => void store.buy(level)}
              >
                <span className="pixel-card__title">{buying ? '...' : `UNLOCK ${price}`}</span>
              </button>
            )}
            {error && <p className="level-unlock__error">{error}</p>}
            <button type="button" className="intro__play intro__play--secondary home__chip" onClick={onClose}>
              <span className="intro__play-label">CLOSE</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
