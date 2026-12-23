import { useEffect, useState, useSyncExternalStore } from 'react'
import coinSprite from '../../assets/sprites/coin.png'
import { dailyKey } from '../../services/dailyChallenges'
import { DAILY_QUESTION_COINS } from '../../types/dailyQuestion'
import { timeLeftLabel } from '../challenges/featured'
import { dailyQuestionStore, type DailyQuestionStore } from './store'
import '../menu/IntroScreen.css'
import './DailyQuestion.css'

type Props = {
  onOpen?: () => void
  /** Defaults to the real singleton; tests inject one. */
  store?: Pick<DailyQuestionStore, 'getState' | 'subscribe' | 'answerFor'>
}

/** Question of the day on the home screen. Stands out until it's answered. */
export function DailyQuestionCard({ onOpen, store = dailyQuestionStore }: Props) {
  useSyncExternalStore(store.subscribe, store.getState)
  const [now, setNow] = useState(() => new Date())

  // Keeps the countdown honest and brings in the new question at midnight.
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60_000)
    return () => clearInterval(timer)
  }, [])

  const answered = store.answerFor(dailyKey(now)) !== null

  return (
    <button
      type="button"
      className={`pixel-card daily-question${answered ? ' daily-question--answered' : ''}`}
      aria-label={
        answered
          ? 'Question of the day, answered. See the answer'
          : `Question of the day. One try, win ${DAILY_QUESTION_COINS} coins`
      }
      onClick={onOpen}
    >
      <span className="pixel-card__plate" aria-hidden>
        <span className="pixel-card__plate-num">?</span>
      </span>
      <span className="pixel-card__text" aria-hidden>
        <span className="pixel-card__title">QUESTION OF THE DAY</span>
        <span className="pixel-card__sub">
          {answered ? `SEE ANSWER · ${timeLeftLabel(now)}` : 'ONE TRY ONLY'}
        </span>
      </span>
      {!answered && (
        <span className="daily-question__reward" aria-hidden>
          <img className="daily-question__coin" src={coinSprite} alt="" />
          <span>+{DAILY_QUESTION_COINS}</span>
        </span>
      )}
    </button>
  )
}
