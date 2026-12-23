/** Coins for a correct question of the day. Display and signed-out payouts
 * only: signed in, answer_daily_question (0026_daily_question.sql) is what
 * pays. Keep the two in step. */
export const DAILY_QUESTION_COINS = 25

/** The one answer a player gave to a day's question, right or wrong. */
export interface DailyAnswer {
  /** The player's own calendar day (YYYY-MM-DD). */
  day: string
  questionId: string
  answer: string
}
