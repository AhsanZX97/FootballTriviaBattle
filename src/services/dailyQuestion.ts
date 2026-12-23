import type { DailyAnswer } from '../types/dailyQuestion'
import type { Question } from '../types/trivia'
import { seededRandom } from './dailyChallenges'
import { supabase } from './supabase'
import { footballBank } from './trivia/bank'
import { sampleQuestions } from './trivia/sampler'

/** The whole bank in a random order, dealt out one question a day. Reshuffled
 * each time it runs out, so nothing repeats until every question has had a day. */
let deck: { cycle: number; questions: Question[] } | null = null

function deckFor(cycle: number): Question[] {
  if (deck?.cycle !== cycle) {
    const rng = seededRandom(`daily-question-${cycle}`)
    deck = { cycle, questions: sampleQuestions(footballBank, footballBank.length, { rng }) }
  }
  return deck.questions
}

/**
 * The question for a calendar day (YYYY-MM-DD), the same for every player, with
 * its answers in a fixed order. `answeredId` is the question the player already
 * answered that day: an app update can grow the bank and move the day on to a
 * different one.
 */
export function dailyQuestion(day: string, answeredId?: string): Question {
  const dayNumber = Math.floor(Date.parse(day) / 86_400_000)
  const questions = deckFor(Math.floor(dayNumber / footballBank.length))
  return (
    questions.find((question) => question.id === answeredId) ??
    questions[dayNumber % footballBank.length]
  )
}

export interface SubmitResult {
  /** The answer on record: an earlier one if the try was already used. */
  answer: DailyAnswer
  /** 0 for a wrong answer or a try that was already used. */
  coinsPaid: number
  /** The resulting balance. */
  coins: number
}

/** What the store needs from the network. An interface so its tests can inject
 * a fake. Both resolve null for every failure. */
export interface DailyQuestionApi {
  /** `pay: false` records an answer whose coins were already paid on-device. */
  submit(answer: DailyAnswer, opts: { correct: boolean; pay: boolean }): Promise<SubmitResult | null>
  /** The account's latest answer; null also when it has none. */
  load(): Promise<DailyAnswer | null>
}

export function parseDailyAnswer(value: unknown): DailyAnswer | null {
  if (typeof value !== 'object' || value === null) return null
  const { day, questionId, answer } = value as Record<string, unknown>
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null
  if (typeof questionId !== 'string' || typeof answer !== 'string') return null
  return { day, questionId, answer }
}

async function submit(
  { day, questionId, answer }: DailyAnswer,
  { correct, pay }: { correct: boolean; pay: boolean },
): Promise<SubmitResult | null> {
  const { data, error } = await supabase.rpc('answer_daily_question', {
    p_day: day,
    p_question_id: questionId,
    p_answer: answer,
    p_correct: correct,
    p_pay: pay,
  })
  if (error) {
    console.error('[dailyQuestion] answer_daily_question failed', error)
    return null
  }
  const row = data as { day?: string; question_id?: string; answer?: string; coins_paid?: number; coins?: number } | null
  const recorded = parseDailyAnswer({ day: row?.day, questionId: row?.question_id, answer: row?.answer })
  if (!recorded || typeof row?.coins !== 'number') return null
  return { answer: recorded, coinsPaid: row.coins_paid ?? 0, coins: row.coins }
}

async function load(): Promise<DailyAnswer | null> {
  // Row-level security limits this to the player's own row.
  const { data, error } = await supabase
    .from('daily_question_answers')
    .select('day, questionId:question_id, answer')
    .maybeSingle()
  if (error) {
    console.error('[dailyQuestion] load failed', error)
    return null
  }
  return parseDailyAnswer(data)
}

export const dailyQuestionApi: DailyQuestionApi = { submit, load }
