import { useEffect, useState, useSyncExternalStore } from 'react'
import coinSprite from '../../assets/sprites/coin.png'
import { dailyKey } from '../../services/dailyChallenges'
import { dailyQuestion } from '../../services/dailyQuestion'
import { useT } from '../../services/i18n/store'
import { strikerSkinFor } from '../../services/shopCatalogue'
import { fadeOutCrowd, play, playGoalCelebration } from '../../services/sound'
import { DAILY_QUESTION_COINS } from '../../types/dailyQuestion'
import { timeLeftLabel } from '../challenges/featured'
import { CoinReward } from '../match/components/CoinReward'
import { PitchScene, type SceneFeedback } from '../match/components/PitchScene'
import type { ShotEvent } from '../match/engine/shotTimeline'
import { playerPortrait } from '../match/playerPortrait'
import { useEquipped } from '../shop/useEquipped'
import { dailyQuestionStore, type DailyQuestionStore } from './store'
import '../menu/IntroScreen.css'
import '../levels/LevelScreen.css'
import './DailyQuestion.css'

type Props = {
  onBack: () => void
  /** Defaults to the real singleton; tests inject one. */
  store?: Pick<DailyQuestionStore, 'getState' | 'subscribe' | 'answerFor' | 'answer'>
}

/** The question of the day, played as a penalty like a level card: the result
 * only shows once the kick is over, so it never spoils it. Once answered it is
 * only a readout: the right answer, the player's own pick, and when the next
 * one arrives. */
export function DailyQuestionScreen({ onBack, store = dailyQuestionStore }: Props) {
  const t = useT()
  useSyncExternalStore(store.subscribe, store.getState)
  // Fixed on opening, so midnight can't swap the question mid-read.
  const [day] = useState(() => dailyKey())
  const equipped = useEquipped()
  // From the tap until the kick is over.
  const [busy, setBusy] = useState(false)
  const [shot, setShot] = useState<SceneFeedback | null>(null)
  const [paid, setPaid] = useState(0)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (!shot) return
    return () => fadeOutCrowd()
  }, [shot])

  const given = busy ? null : store.answerFor(day)
  const question = dailyQuestion(given?.day ?? day, given?.questionId)
  const image = playerPortrait(question.image)
  const correct = given?.answer === question.correctAnswer

  async function choose(answer: string) {
    if (busy) return
    setFailed(false)
    setBusy(true)
    const result = await store.answer(day, answer)
    // Already answered on another device: that answer stands, so no kick.
    if (result.kind === 'error' || store.answerFor(day)?.answer !== answer) {
      setFailed(result.kind === 'error')
      setBusy(false)
      return
    }
    setPaid(result.coins)
    if (answer === question.correctAnswer) setShot('goal')
    else setShot(Math.random() < 0.5 ? 'save' : 'miss')
  }

  function onPitchEvent(event: ShotEvent, kicked: SceneFeedback) {
    if (kicked !== shot) return
    if (event === 'kick') play('kick')
    if (event === 'impact') {
      if (kicked === 'goal') {
        play('netRipple')
        playGoalCelebration(equipped.goalSound)
      } else {
        play('shock')
      }
    }
    if (event === 'complete') {
      setShot(null)
      setBusy(false)
    }
  }

  function answerClass(answer: string): string {
    if (!given) return ''
    if (answer === question.correctAnswer) return ' level-q__answer--correct'
    return answer === given.answer ? ' level-q__answer--wrong' : ' daily-question__answer--other'
  }

  return (
    <main className="intro levels">
      <PitchScene
        stage="shoot"
        feedback={shot}
        ballSkin={equipped.ballSkin}
        gkSkin={equipped.gkSkin}
        dimmed={!shot}
        striker
        strikerSkin={strikerSkinFor(equipped.striker)}
        onEvent={onPitchEvent}
      />
      {!shot && <div className="intro__overlay levels__dim" aria-hidden />}

      {!shot && (
        <div className="levels__content level-q">
          <header className="levels__header">
            <button type="button" className="intro__play intro__play--secondary home__chip" onClick={onBack}>
              <span className="intro__play-label">◂ {t('common.back')}</span>
            </button>
            {!given && (
              <span className="level-q__badge" aria-label={`Worth ${DAILY_QUESTION_COINS} coins`}>
                <img className="level-q__badge-coin" src={coinSprite} alt="" aria-hidden />+{DAILY_QUESTION_COINS}
              </span>
            )}
          </header>

          <h1 className="daily-question__heading">QUESTION OF THE DAY</h1>

          <section className="level-q__card">
            <p className="level-q__prompt">{question.prompt}</p>
            {image && <img className="level-q__picture" src={image} alt="" />}
            <div className="level-q__answers">
              {question.answers.map((answer) => (
                <button
                  key={answer}
                  type="button"
                  className={`level-q__answer${answerClass(answer)}`}
                  disabled={busy || given !== null}
                  onClick={() => void choose(answer)}
                >
                  {answer}
                </button>
              ))}
            </div>
          </section>

          <div className="level-q__feedback daily-question__feedback" aria-live="polite">
            {given && (
              <>
                <p className={`level-q__msg level-q__msg--${correct ? 'correct' : 'wrong'}`}>
                  {correct ? 'CORRECT!' : 'WRONG ANSWER'}
                </p>
                <CoinReward amount={paid} />
                <p className="level-q__msg">NEXT QUESTION: {timeLeftLabel(new Date())}</p>
              </>
            )}
            {!given && failed && (
              <p className="level-q__msg level-q__msg--wrong" role="alert">
                COULDN'T SAVE YOUR ANSWER. CHECK YOUR CONNECTION AND TRY AGAIN.
              </p>
            )}
            {!given && !failed && <p className="level-q__msg">ONE TRY ONLY</p>}
          </div>
        </div>
      )}
    </main>
  )
}
