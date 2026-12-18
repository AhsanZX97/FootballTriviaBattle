/** The daily challenges the game can offer (see pickDailyChallenges). Ids and
 * reward amounts are mirrored server-side by claim_daily_challenge in
 * 0008_daily_rewards.sql — keep the two in step. The retired 'win_2_cpu' id is
 * still handled there; it is simply never offered now that 1 v CPU is gone. */
export type DailyChallengeId = 'answer_15' | 'score_5_pens' | 'win_1v1'

/** A challenge's static definition: what it asks, how far, and the coin payout.
 * `reward` is display-only — the server owns the amount actually granted. */
export interface DailyChallengeDef {
  id: DailyChallengeId
  /** Target count that marks the challenge complete. Also interpolated into
   * the localised objective line, so the number is never hardcoded in prose. */
  goal: number
  /** Coins awarded on claim (must match the server's case statement). */
  reward: number
}

/** How many challenges are active on any given day. */
export const DAILY_CHALLENGE_COUNT = 3

/** Coins for each day of the login-reward streak; day 7 is the chest. Mirrored
 * server-side by claim_daily_reward in 0025_streak_ladder.sql — keep the two in
 * step. */
export const DAILY_REWARD_LADDER: readonly number[] = [5, 10, 15, 25, 40, 60, 100]
/** Length of the login-reward cycle before it repeats. */
export const DAILY_REWARD_CYCLE = DAILY_REWARD_LADDER.length

/** The reward for a given day-in-cycle (1..7). */
export function dailyRewardFor(day: number): number {
  return DAILY_REWARD_LADDER[day - 1] ?? DAILY_REWARD_LADDER[0]
}
