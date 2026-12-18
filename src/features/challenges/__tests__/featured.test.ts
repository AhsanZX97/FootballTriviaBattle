import { describe, expect, it } from 'vitest'
import type { DailyChallengeId } from '../../../types/daily'
import type { ChallengeView } from '../store'
import { featuredChallenge, timeLeftLabel } from '../featured'

const view = (id: DailyChallengeId, over: Partial<ChallengeView> = {}): ChallengeView => ({
  def: { id, goal: 5, reward: 5 },
  progress: 0,
  complete: false,
  claimed: false,
  ...over,
})
const done = { progress: 5, complete: true }

describe('featuredChallenge', () => {
  it('features the first challenge on a fresh day', () => {
    expect(featuredChallenge([view('win_1v1'), view('answer_15')])?.def.id).toBe('win_1v1')
  })

  it('puts a reward waiting to be claimed ahead of an unfinished one', () => {
    const picked = featuredChallenge([view('win_1v1'), view('answer_15', done)])
    expect(picked?.def.id).toBe('answer_15')
  })

  it('moves on past a claimed challenge', () => {
    const picked = featuredChallenge([view('win_1v1', { ...done, claimed: true }), view('answer_15')])
    expect(picked?.def.id).toBe('answer_15')
  })

  it('features nothing once every challenge is claimed', () => {
    const claimed = { ...done, claimed: true }
    expect(featuredChallenge([view('win_1v1', claimed), view('answer_15', claimed)])).toBeUndefined()
  })

  it('features nothing when there are no challenges', () => {
    expect(featuredChallenge([])).toBeUndefined()
  })
})

describe('timeLeftLabel', () => {
  it('counts whole hours to local midnight', () => {
    expect(timeLeftLabel(new Date(2026, 11, 18, 9, 30))).toBe('14H LEFT')
  })

  it('switches to minutes in the last hour', () => {
    expect(timeLeftLabel(new Date(2026, 11, 18, 23, 15))).toBe('45M LEFT')
  })

  it('never shows zero minutes', () => {
    expect(timeLeftLabel(new Date(2026, 11, 18, 23, 59, 40))).toBe('1M LEFT')
  })
})
