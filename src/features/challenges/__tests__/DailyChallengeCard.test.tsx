import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import type { ChallengesState, ChallengeView } from '../store'

const view = (over: Partial<ChallengeView> = {}): ChallengeView => ({
  def: { id: 'answer_15', goal: 15, reward: 5 },
  progress: 6,
  complete: false,
  claimed: false,
  ...over,
})

let state: ChallengesState
const claim = vi.fn(async (_id: string) => true)
const refresh = vi.fn()
vi.mock('../store', () => ({
  challengesStore: {
    getState: () => state,
    subscribe: () => () => {},
    claim: (id: string) => claim(id),
    refresh: () => refresh(),
  },
}))

// The account popup drags in friends, stats and the shop; only that it opens on
// the Daily tab matters here.
vi.mock('../../friends/components/FriendsPopup', () => ({
  FriendsPopup: ({ initialTab }: { initialTab?: string }) => <div role="dialog">tab:{initialTab}</div>,
}))

import { DailyChallengeCard } from '../components/DailyChallengeCard'

const set = (...challenges: ChallengeView[]) => {
  state = { dayKey: '2026-12-18', challenges, claiming: null }
}

beforeEach(() => {
  set(view())
  claim.mockClear()
  refresh.mockClear()
})

describe('DailyChallengeCard', () => {
  it('shows the objective, progress and reward of the featured challenge', () => {
    render(<DailyChallengeCard />)
    expect(screen.getByText('Answer 15 questions correctly')).toBeDefined()
    expect(screen.getByText('6/15')).toBeDefined()
    expect(screen.getByText('+5')).toBeDefined()
    expect(screen.getByRole('progressbar').getAttribute('value')).toBe('6')
    expect(screen.getByText(/(H|M) LEFT/)).toBeDefined()
    expect(screen.queryByRole('button', { name: /claim/i })).toBeNull()
  })

  it('re-checks the calendar day when it appears', () => {
    render(<DailyChallengeCard />)
    expect(refresh).toHaveBeenCalled()
  })

  it('opens the challenges tab when tapped', () => {
    render(<DailyChallengeCard />)
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /today's challenge/i }))
    expect(screen.getByRole('dialog').textContent).toBe('tab:daily')
  })

  it('claims a finished challenge straight from the card', () => {
    set(view({ progress: 15, complete: true }))
    render(<DailyChallengeCard />)
    fireEvent.click(screen.getByRole('button', { name: /claim/i }))
    expect(claim).toHaveBeenCalledWith('answer_15')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('says the day is done once everything is claimed', () => {
    set(view({ progress: 15, complete: true, claimed: true }))
    render(<DailyChallengeCard />)
    expect(screen.getByText('ALL DONE FOR TODAY')).toBeDefined()
    expect(screen.queryByRole('progressbar')).toBeNull()
    expect(screen.queryByRole('button', { name: /claim/i })).toBeNull()
  })
})
