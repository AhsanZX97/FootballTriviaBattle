import { useEffect, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { challengesStore } from '../store'
import { featuredChallenge, timeLeftLabel } from '../featured'
import { FriendsPopup } from '../../friends/components/FriendsPopup'
import { presenceStore } from '../../friends/presenceStore'
import coinSprite from '../../../assets/sprites/coin.png'
import './DailyChallengeCard.css'
import { useT } from '../../../services/i18n/store'

/** Today's challenge on the home screen. Tapping it opens the full set in the
 * account popup; a finished one can be claimed without leaving the card. */
export function DailyChallengeCard() {
  const t = useT()
  const state = useSyncExternalStore(challengesStore.subscribe, challengesStore.getState)
  const [open, setOpen] = useState(false)
  const [now, setNow] = useState(() => new Date())

  // Keeps the countdown honest, and swaps in the new set if midnight passes
  // while the menu is sitting open.
  useEffect(() => {
    const tick = () => {
      setNow(new Date())
      challengesStore.refresh()
    }
    tick()
    const timer = setInterval(tick, 60_000)
    return () => clearInterval(timer)
  }, [])

  const featured = featuredChallenge(state.challenges)
  const claimable = featured?.complete === true

  return (
    <div className={`home-daily${claimable ? ' home-daily--ready' : ''}`}>
      <button type="button" className="home-daily__open" onClick={() => setOpen(true)}>
        <span className="home-daily__head">
          <span className="home-daily__label">TODAY'S CHALLENGE</span>
          <span className="home-daily__time">{timeLeftLabel(now)}</span>
        </span>
        {featured ? (
          <>
            <span className="home-daily__row">
              <span className="home-daily__objective">
                {t(`daily.${featured.def.id}.desc`, { goal: featured.def.goal })}
              </span>
              {!claimable && (
                <span className="home-daily__reward">
                  <img className="home-daily__coin" src={coinSprite} alt="" aria-hidden />
                  <span>+{featured.def.reward}</span>
                </span>
              )}
            </span>
            <span className="home-daily__row">
              <progress
                className="pixel-progress"
                max={featured.def.goal}
                value={featured.progress}
              />
              <span className="home-daily__count">
                {featured.progress}/{featured.def.goal}
              </span>
            </span>
          </>
        ) : (
          <span className="home-daily__done">ALL DONE FOR TODAY</span>
        )}
      </button>

      {featured && claimable && (
        <button
          type="button"
          className="home-daily__claim"
          disabled={state.claiming === featured.def.id}
          onClick={() => void challengesStore.claim(featured.def.id)}
        >
          <img className="home-daily__coin" src={coinSprite} alt="" aria-hidden />
          {t('daily.claim')} +{featured.def.reward}
        </button>
      )}

      {/* Portalled: the home list is its own stacking context, which would leave
          the popup underneath the top bar and the dock. */}
      {open &&
        createPortal(
          <FriendsPopup
            initialTab="daily"
            onClose={() => setOpen(false)}
            onChallenge={(friendId, username) => {
              void presenceStore.challenge(friendId, username)
              setOpen(false)
            }}
          />,
          document.body,
        )}
    </div>
  )
}
