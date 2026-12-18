import type { ChallengeView } from './store'

/** The one challenge the home screen shows: a finished, unclaimed one first (so
 * the reward is never hidden behind another), else the first still in progress.
 * Undefined once the whole day is claimed. */
export function featuredChallenge(challenges: readonly ChallengeView[]): ChallengeView | undefined {
  return challenges.find((c) => c.complete && !c.claimed) ?? challenges.find((c) => !c.claimed)
}

/** Time until the player's own midnight, when the challenges reset. */
export function timeLeftLabel(now: Date): string {
  const midnight = new Date(now)
  midnight.setHours(24, 0, 0, 0)
  const minutes = Math.floor((midnight.getTime() - now.getTime()) / 60_000)
  if (minutes >= 60) return `${Math.floor(minutes / 60)}H LEFT`
  return `${Math.max(minutes, 1)}M LEFT`
}
