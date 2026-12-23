import { useState, useSyncExternalStore } from 'react'
import { useBottomBanner } from '../../services/ads'
import bg from '../../assets/bg.jpg'
import logo from '../../assets/logo.png'
import ball from '../../assets/ball.png'
import coinSprite from '../../assets/sprites/coin.png'
import playVsHuman from '../../assets/levels/play-vs-human.png'
import { LEVELS, type LevelDef } from '../../game/levels/manifest'
import { isUnlocked, levelFocus, levelProgress } from '../../game/levels/progress'
import { unlockAt } from '../../game/levels/rewards'
import { authStore } from '../auth/store'
import { levelStore } from '../levels/store'
import { levelUnlockStore } from '../levels/unlockStore'
import { PrizeBadge } from '../levels/PrizeBadge'
import { DailyChallengeCard } from '../challenges/components/DailyChallengeCard'
import { DailyQuestionCard } from '../dailyQuestion/DailyQuestionCard'
import { prizeArt } from '../levels/prizeArt'
import './IntroScreen.css'
import '../levels/LevelScreen.css'
import { useT } from '../../services/i18n/store'
import { useDevMode } from '../../services/devMode'

type Props = {
  /** Called when the player picks Play vs Human, taking them to the multiplayer lobby. */
  onPlayNow?: () => void
  /** Opens a level's card grid. */
  onOpenLevel?: (level: number) => void
  /** A locked level was tapped: offers to unlock it. */
  onLockedLevel?: (level: number) => void
  /** Opens the question of the day. */
  onDailyQuestion?: () => void
  /** Opens the shop popup (skins, balls, goal sounds). */
  onShop?: () => void
}

export function IntroScreen({ onPlayNow, onOpenLevel, onLockedLevel, onDailyQuestion, onShop }: Props) {
  const t = useT()
  useBottomBanner(true) // ad banner sits under the menu for as long as it's open
  const auth = useSyncExternalStore(authStore.subscribe, authStore.getState)
  const levels = useSyncExternalStore(levelStore.subscribe, levelStore.getState)
  const unlocks = useSyncExternalStore(levelUnlockStore.subscribe, levelUnlockStore.getState)
  const signedIn = auth.status === 'signedIn'
  const dev = useDevMode()
  const [showAll, setShowAll] = useState(false)

  // Home features the level you are on plus a teaser for the next one; the
  // whole ladder is one tap away.
  const { current, next } = levelFocus(LEVELS, levels.solved)
  const featured = showAll ? LEVELS : [current, next].filter((l): l is LevelDef => l !== undefined)

  return (
    <main className="intro home">
      <img className="intro__bg" src={bg} alt="" aria-hidden />
      <div className="intro__overlay" aria-hidden />
      <div className="intro__vignette" aria-hidden />
      <div className="intro__scanlines" aria-hidden />
      <div className="home__fixed">
        <img className="intro__logo home__logo" src={logo} alt={t('intro.logoAlt')} />

        {/* The payoff, shown once after the claim lands. Tapping dismisses it. */}
        {signedIn && auth.welcomeCoins !== null && (
          <button
            type="button"
            className="intro__claimed"
            onClick={() => authStore.clearWelcomeNotice()}
          >
            <img className="intro__local-coins-icon" src={coinSprite} alt="" aria-hidden />
            {t('intro.claimed', { coins: auth.welcomeCoins })}
          </button>
        )}
      </div>

      <div className="home__modes">
        <DailyQuestionCard onOpen={onDailyQuestion} />
        <DailyChallengeCard />

        <section className="home__levels" aria-label="Levels">
          {featured.map((def) => {
            const { solved, total } = levelProgress(def, levels.solved)
            const claimed = levels.prizes.includes(def.level)
            const open = dev || isUnlocked(def.level, levels.solved, unlocks.owned)
            if (!open) {
              const price = unlocks.prices[def.level]
              return (
                <button
                  key={def.level}
                  type="button"
                  className="pixel-card pixel-card--locked"
                  aria-label={`Level ${def.level}, locked`}
                  onClick={() => onLockedLevel?.(def.level)}
                >
                  <span className="pixel-card__plate" aria-hidden>
                    <span className="pixel-card__plate-label">LV</span>
                    <span className="pixel-card__plate-num">{def.level}</span>
                  </span>
                  <span className="pixel-card__text">
                    <span className="pixel-card__title">{def.title}</span>
                    <span className="pixel-card__sub">
                      {`NEEDS ${unlockAt(def.level)} SOLVED${price ? ` OR ${price}` : ''}`}
                    </span>
                  </span>
                  <PrizeBadge prize={def.prize} claimed={false} decorative />
                </button>
              )
            }
            const prize = `Prize: ${prizeArt(def.prize).name}${claimed ? ', claimed' : ''}`
            return (
              <button
                key={def.level}
                type="button"
                className={`pixel-card${solved === total ? ' pixel-card--done' : ''}`}
                aria-label={`${t('levels.levelAria', { level: def.level, solved, total })}. ${prize}`}
                onClick={() => onOpenLevel?.(def.level)}
              >
                <span className="pixel-card__plate" aria-hidden>
                  <span className="pixel-card__plate-label">LV</span>
                  <span className="pixel-card__plate-num">{def.level}</span>
                </span>
                <span className="pixel-card__text" aria-hidden>
                  <span className="pixel-card__title">{def.title}</span>
                  <span className="pixel-card__bar">
                    <progress className="pixel-progress" max={total} value={solved} />
                    <span className="pixel-card__count">
                      {solved}/{total}
                    </span>
                  </span>
                </span>
                <PrizeBadge prize={def.prize} claimed={claimed} decorative />
              </button>
            )
          })}
          {LEVELS.length > 2 && (
            <button
              type="button"
              className="home__all-levels"
              aria-expanded={showAll}
              onClick={() => setShowAll((v) => !v)}
            >
              {showAll ? 'SHOW LESS' : 'ALL LEVELS'}
            </button>
          )}
        </section>
      </div>

      {/* Pinned to the thumb zone, above the ad banner. */}
      <div className="home__dock">
        <button type="button" className="home-dock__shop" onClick={onShop}>
          <img className="home-dock__shop-ball" src={ball} alt="" aria-hidden />
          <span>{t('intro.shop')}</span>
        </button>
        <button type="button" className="home-dock__play" onClick={onPlayNow}>
          <img className="home-dock__play-art" src={playVsHuman} alt="" aria-hidden />
          <span className="home-dock__play-text">
            <span className="home-dock__play-title">PLAY 1V1</span>
            <span className="home-dock__play-sub">PENALTY SHOOTOUT</span>
          </span>
        </button>
      </div>
    </main>
  )
}
