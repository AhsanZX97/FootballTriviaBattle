import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useEquipped } from '../shop/useEquipped'
import { strikerSkinFor } from '../../services/shopCatalogue'
import type { ShootoutState, Stage } from '../../types/match'
import { getResult } from '../../game/shootout'
import { matchStore, QUESTION_TIME_SECONDS } from './store'
import { PitchScene, type SceneFeedback } from './components/PitchScene'
import { playerPortrait } from './playerPortrait'
import type { ShotEvent } from './engine/shotTimeline'
import { CoinReward } from './components/CoinReward'
import { AdBonusButton } from '../coins/components/AdBonusButton'
import { PreMatchCountdown } from '../lobby/components/PreMatchCountdown'
import { fadeOutCrowd, play, playGoalCelebration } from '../../services/sound'
import { useBottomBanner } from '../../services/ads'
import { Sprite } from '../../components/Sprite'
import './MatchScreen.css'
import { useT } from '../../services/i18n/store'

function feedbackOf(stage: Stage, correct: boolean): SceneFeedback {
  if (stage === 'shoot') return correct ? 'goal' : 'miss'
  return correct ? 'save' : 'concede'
}

type Props = {
  /** Called from the connection-lost screen and the result screen's Lobby (1v1) button. */
  onExit?: () => void
  /** Called from the result screens' Main Menu button — returns to the intro screen. */
  onMainMenu?: () => void
}

// ponytail: sub-components live in this file; split into components/ when
// they grow (PitchScene already graduated there).

function KickDots({ shootout, side }: { shootout: ShootoutState; side: 'user' | 'cpu' }) {
  const t = useT()
  const own = shootout.kicks.filter((k) => k.stage === (side === 'user' ? 'shoot' : 'keep'))
  const slots = Math.max(shootout.kicksPerSide, own.length)
  return (
    <div className="match__dots" aria-label={t('match.kicksAria', { side })}>
      {Array.from({ length: slots }, (_, i) => {
        const kick = own[i]
        return (
          <span key={i} className="match__dot">
            {kick ? <Sprite name={kick.scoredBy === side ? 'ball' : 'miss'} /> : '·'}
          </span>
        )
      })}
    </div>
  )
}

export function MatchScreen({ onExit, onMainMenu }: Props) {
  const t = useT()
  const state = useSyncExternalStore(matchStore.subscribe, matchStore.getState)
  const equipped = useEquipped()
  const [feedback, setFeedback] = useState<SceneFeedback | null>(null)
  const [feedbackIsMine, setFeedbackIsMine] = useState(false)
  // stage the animating kick happened in — the store's shootout.stage has
  // already flipped to the next kicker by the time an opponent kick animates
  const [feedbackStage, setFeedbackStage] = useState<Stage>('shoot')
  const [timeLeft, setTimeLeft] = useState(QUESTION_TIME_SECONDS)
  // An opening kick taken during the countdown is already applied by the time
  // we mount, so a lone kick counts as unseen and still gets its replay.
  const kicksSeenRef = useRef(state.shootout.kicks.length === 1 ? 0 : state.shootout.kicks.length)

  const question = matchStore.getCurrentQuestion()
  const result = getResult(state.shootout)
  const myTurn = state.shootout.stage === 'shoot'
  const opponentLabel = state.opponentName ?? t('match.opponent')
  const goalSound = equipped.goalSound
  // the keeper we shoot against wears the opponent's equipped skin
  const opponentGkSkin = state.opponentGkSkin ?? undefined

  // countdown — paused while feedback plays and once the match is over. During
  // an opponent's turn it just ticks cosmetically: the server owns their real timeout.
  useEffect(() => {
    if (state.phase !== 'active' || feedback || result) return
    if (timeLeft <= 0) {
      if (myTurn) {
        setFeedbackIsMine(true)
        setFeedbackStage(state.shootout.stage)
        setFeedback(feedbackOf(state.shootout.stage, false)) // timeout = miss/concede
      }
      return
    }
    const t = setTimeout(() => setTimeLeft((s) => s - 1), 1000)
    return () => clearTimeout(t)
  }, [state.phase, state.shootout.stage, timeLeft, feedback, result, myTurn])

  // Phaser cues audio and completion from the same clock as its sprites.
  useEffect(() => {
    if (!feedback) return
    return () => fadeOutCrowd()
  }, [feedback])

  function onPitchEvent(event: ShotEvent, outcome: SceneFeedback) {
    if (feedback !== outcome || state.connectionLost) return
    if (event === 'kick') play('kick')
    if (event === 'impact') {
      if (outcome === 'goal' || outcome === 'concede') play('netRipple')
      if (outcome === 'goal') playGoalCelebration(goalSound)
      else play(outcome === 'save' ? 'cheer' : 'shock')
    }
    if (event === 'complete') {
      // Spectated kicks were already applied by the server. Only send our own.
      if (feedbackIsMine) matchStore.submitAnswer1v1(outcome === 'goal' || outcome === 'save')
      setFeedback(null)
      setTimeLeft(QUESTION_TIME_SECONDS)
    }
  }

  // kickoff / full-time whistles. phase re-enters 'active' after each rematch,
  // so both matches get a kickoff whistle; `!!result` flips exactly once per match.
  useEffect(() => {
    if (state.phase === 'active') play('startWhistle')
  }, [state.phase])
  const matchOver = result !== null && (!feedback || state.opponentLeft)
  useEffect(() => {
    if (matchOver) play('finalWhistle')
  }, [matchOver])

  // ad banner joins the result screen; a rematch (result gone) or the
  // connection-lost screen takes it back down
  useBottomBanner(matchOver && !state.connectionLost)

  // Replay the opponent's resolved kick as a feedback animation — their side
  // of the match store already applied it via kickResolved. Layout
  // effect, not useEffect: the store has already flipped stage to 'shoot' by
  // the time this runs, so a passive effect would let the question screen
  // paint for a frame before the feedback scene replaces it.
  useLayoutEffect(() => {
    const kicks = state.shootout.kicks
    const prevSeen = kicksSeenRef.current
    kicksSeenRef.current = kicks.length
    if (kicks.length <= prevSeen || state.lastKickBy !== 'opponent') return
    const kick = kicks[kicks.length - 1]
    setFeedbackIsMine(false)
    setFeedbackStage(kick.stage)
    setFeedback(feedbackOf(kick.stage, kick.correct))
  }, [state.shootout.kicks, state.lastKickBy])

  // Server or our own link dropped mid-match (opponent-initiated drops arrive
  // as opponentLeft instead). Takes priority so the screen never just freezes.
  if (state.connectionLost) {
    return (
      <main className="match match--message">
        <p className="match__result">
          <Sprite name="disconnect" /> {t('match.connectionLost')}
        </p>
        <button
          type="button"
          className="match__answer"
          onClick={() => {
            matchStore.reset()
            onExit?.()
          }}
        >
          {t('match.lobby')}
        </button>
      </main>
    )
  }

  if (result && (!feedback || state.opponentLeft)) {
    return (
      <main className="match match--message">
        <CoinReward amount={state.coinsAwarded} />
        <p className="match__result">
          {state.matchAbandoned
            ? t('match.abandoned')
            : result.outcome === 'win'
              ? t('match.youWin')
              : t('match.youLose')}
        </p>
        <p className="match__final-score">
          {result.userScore} – {result.cpuScore}
        </p>
        {!state.matchAbandoned && <AdBonusButton />}
        {state.opponentLeft ? (
          <p className="match__status">{t('match.opponentLeft', { name: opponentLabel })}</p>
        ) : (
          <button
            type="button"
            className="match__answer"
            disabled={state.rematchIVoted}
            onClick={() => matchStore.voteRematch1v1()}
          >
            {t('match.rematch', { votes: state.rematchVotes })}
          </button>
        )}
        <button
          type="button"
          className="match__answer"
          onClick={() => {
            matchStore.leaveMatch1v1()
            onExit?.()
          }}
        >
          {t('match.lobby')}
        </button>
        <button
          type="button"
          className="match__answer"
          onClick={() => {
            matchStore.leaveMatch1v1()
            onMainMenu?.()
          }}
        >
          {t('match.mainMenu')}
        </button>
      </main>
    )
  }

  if (state.phase === 'rematchStarting') {
    return (
      <main className="match match--message">
        <PreMatchCountdown
          opponentName={opponentLabel}
          youGoFirst={state.shootout.stage === 'shoot'}
          skipFoundBeat
          onDone={() => matchStore.finishRematchStart()}
        />
      </main>
    )
  }

  // The session always arrives with its questions, so this is a "should never
  // happen" guard rather than a load state — it just offers a way out.
  if (!question) {
    return (
      <main className="match match--message">
        <p className="match__status">{t('match.loadFailed')}</p>
        <button
          type="button"
          className="match__answer"
          onClick={() => {
            matchStore.leaveMatch1v1()
            onExit?.()
          }}
        >
          {t('match.lobby')}
        </button>
      </main>
    )
  }

  const { shootout } = state
  const showQuestion = myTurn && !state.pendingKick
  // the pitch scene is on screen whenever the question isn't — full brightness
  const showScene = Boolean(feedback) || !showQuestion

  return (
    <main className={`match${showScene ? ' match--scene' : ''}`}>
      <PitchScene
        stage={feedback ? feedbackStage : shootout.stage}
        feedback={feedback}
        opponentLabel={opponentLabel}
        ballSkin={equipped.ballSkin}
        gkSkin={equipped.gkSkin}
        opponentGkSkin={opponentGkSkin}
        dimmed={!showScene}
        striker
        strikerSkin={strikerSkinFor(equipped.striker)}
        onEvent={onPitchEvent}
      />
      <section className="match__scoreboard" aria-label={t('match.scoreboardAria')}>
        <div className="match__team">
          <span className="match__team-name">{t('match.you')}</span>
          {/* key remounts the span so the pop animation replays on each score */}
          <span key={shootout.userScore} className="match__score">
            {shootout.userScore}
          </span>
          <KickDots shootout={shootout} side="user" />
        </div>
        <span className="match__vs">–</span>
        <div className="match__team">
          <span className="match__team-name">{opponentLabel}</span>
          <span key={shootout.cpuScore} className="match__score">
            {shootout.cpuScore}
          </span>
          <KickDots shootout={shootout} side="cpu" />
        </div>
      </section>

      <p className="match__stage">
        {myTurn ? (
          <>
            <Sprite name="ball" /> {t('match.yourKick')}
          </>
        ) : (
          <>⏳ {t('match.opponentKick', { name: opponentLabel })}</>
        )}
      </p>

      {!feedback && showQuestion ? (
        <>
          <div className={`match__timer${timeLeft <= 3 ? ' match__timer--low' : ''}`}>
            <span className="match__timer-count">{timeLeft}</span>
            <progress className="match__timer-bar" max={QUESTION_TIME_SECONDS} value={timeLeft} />
          </div>

          <section className="match__card" aria-label={t('match.questionAria')}>
            <p className="match__prompt">{question.prompt}</p>
            {playerPortrait(question.image) && (
              <img
                className="match__picture"
                src={playerPortrait(question.image)}
                alt={question.prompt}
              />
            )}
            <div className="match__answers">
              {question.answers.map((answer) => (
                <button
                  key={answer}
                  type="button"
                  className="match__answer"
                  onClick={() => {
                    setFeedbackIsMine(true)
                    setFeedbackStage(shootout.stage)
                    setFeedback(feedbackOf(shootout.stage, answer === question.correctAnswer))
                  }}
                >
                  {answer}
                </button>
              ))}
            </div>
          </section>
        </>
      ) : !feedback && !myTurn ? (
        <p className="match__waiting">{t('match.waitingFor', { name: opponentLabel })}</p>
      ) : null}
    </main>
  )
}
