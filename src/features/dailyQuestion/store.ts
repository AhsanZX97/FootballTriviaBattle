import { DAILY_QUESTION_COINS, type DailyAnswer } from '../../types/dailyQuestion'
import {
  dailyQuestion,
  dailyQuestionApi,
  parseDailyAnswer,
  type DailyQuestionApi,
} from '../../services/dailyQuestion'
import { analytics } from '../../services/analytics'
import { getItem, setItem } from '../../services/storage'
import { authStore } from '../auth/store'
import { challengesStore } from '../challenges/store'
import { localProgressStore } from '../progress/store'

const STORAGE_KEY = 'ftb.dailyQuestion'

export interface DailyQuestionState {
  /** The latest answer given, from this device or the account. */
  last: DailyAnswer | null
  saving: boolean
}

/** `coins` is what this call paid: 0 when wrong or already answered. */
export type DailyAnswerResult = { kind: 'answered'; coins: number } | { kind: 'error' }

/**
 * Question of the day: one try per calendar day, paid only when right.
 *
 * Signed in, the server enforces the one try and pays; signed out, the device
 * does both. The answer deliberately survives signing out, so switching
 * accounts on one phone doesn't earn a second try.
 */
export function createDailyQuestionStore(
  deps: {
    api?: DailyQuestionApi
    auth?: {
      getState(): { status: string }
      applyCoinsUpdate(balance: number): void
      addSignInTask?(task: () => Promise<void>): void
    }
    progress?: { addCoins(amount: number): void }
    challenges?: { recordAnswer(correct: boolean, wasShoot: boolean): void }
    track?: (name: 'daily_question_answered', props: { correct: boolean }) => void
    storage?: { getItem(key: string): string | null; setItem(key: string, value: string): void }
  } = {},
) {
  const api = deps.api ?? dailyQuestionApi
  const auth = deps.auth ?? authStore
  const progress = deps.progress ?? localProgressStore
  const challenges = deps.challenges ?? challengesStore
  const track = deps.track ?? analytics.track
  const storage = deps.storage ?? { getItem, setItem }

  let state: DailyQuestionState = { last: load(), saving: false }
  const listeners = new Set<() => void>()

  function load(): DailyAnswer | null {
    try {
      return parseDailyAnswer(JSON.parse(storage.getItem(STORAGE_KEY) ?? 'null'))
    } catch {
      return null
    }
  }

  function set(patch: Partial<DailyQuestionState>): void {
    state = { ...state, ...patch }
    listeners.forEach((l) => l())
  }

  function remember(answer: DailyAnswer): void {
    // A slow sign-in sync must not undo a newer answer.
    if (state.last && state.last.day > answer.day) return
    storage.setItem(STORAGE_KEY, JSON.stringify(answer))
    set({ last: answer })
  }

  /** The answer that used up `day`'s try, or null while it's still open. A
   * later day counts too, so winding the clock back earns nothing. */
  const answerFor = (day: string): DailyAnswer | null =>
    state.last && state.last.day >= day ? state.last : null

  async function answer(day: string, choice: string): Promise<DailyAnswerResult> {
    if (answerFor(day)) return { kind: 'answered', coins: 0 }
    const { status } = auth.getState()
    // While loading, it isn't known yet who to pay.
    if (state.saving || status === 'loading') return { kind: 'error' }

    const question = dailyQuestion(day)
    const correct = choice === question.correctAnswer
    const given: DailyAnswer = { day, questionId: question.id, answer: choice }
    let coins = correct ? DAILY_QUESTION_COINS : 0

    if (status === 'signedIn') {
      set({ saving: true })
      const result = await api.submit(given, { correct, pay: true }).catch(() => null)
      set({ saving: false })
      if (!result) return { kind: 'error' }
      coins = result.coinsPaid
      auth.applyCoinsUpdate(result.coins)
      remember(result.answer)
    } else {
      remember(given)
      if (coins > 0) progress.addCoins(coins)
    }

    if (correct) challenges.recordAnswer(true, false)
    track('daily_question_answered', { correct })
    return { kind: 'answered', coins }
  }

  /** Puts this device's answer on the account (its coins arrive through the
   * local-progress claim), or picks up one given on another device. */
  async function syncOnSignIn(): Promise<void> {
    const { last } = state
    try {
      if (last) {
        const correct = dailyQuestion(last.day, last.questionId).correctAnswer === last.answer
        const result = await api.submit(last, { correct, pay: false })
        if (result) return remember(result.answer)
      }
      const recorded = await api.load()
      if (recorded) remember(recorded)
    } catch (err) {
      console.error('[dailyQuestion] sign-in sync failed', err)
    }
  }
  auth.addSignInTask?.(syncOnSignIn)

  return {
    getState: () => state,
    subscribe(listener: () => void): () => void {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    answerFor,
    answer,
  }
}

export type DailyQuestionStore = ReturnType<typeof createDailyQuestionStore>

export const dailyQuestionStore = createDailyQuestionStore()
