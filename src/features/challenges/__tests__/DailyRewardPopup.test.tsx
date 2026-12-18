import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { dailyKey } from '../../../services/dailyChallenges'

let auth = { status: 'signedOut', dailyRewardStreak: 0, lastDailyRewardDate: null as string | null }
let local = { dailyRewardStreak: 0, lastDailyRewardDate: null as string | null }
vi.mock('../../auth/store', () => ({
  authStore: { getState: () => auth, subscribe: () => () => {} },
}))
vi.mock('../../progress/store', () => ({
  localProgressStore: { getState: () => local, subscribe: () => () => {} },
}))

import { DailyRewardPopup } from '../components/DailyRewardPopup'

const yesterday = () => {
  const d = new Date()
  d.setDate(d.getDate() - 1)
  return dailyKey(d)
}

beforeEach(() => {
  local = { dailyRewardStreak: 0, lastDailyRewardDate: null }
})

describe('DailyRewardPopup', () => {
  it('greets a first-time player with a streak to start, not a welcome back', () => {
    render(<DailyRewardPopup onClose={() => {}} />)
    expect(screen.getByRole('heading', { name: 'START A STREAK' })).toBeDefined()
    expect(screen.queryByText(/welcome back/i)).toBeNull()
    expect(screen.getByRole('button', { name: 'CLAIM +5' })).toBeDefined()
    expect(screen.getByText('COME BACK TOMORROW FOR +10')).toBeDefined()
  })

  it('names the streak and the bigger amounts on a later day', () => {
    local = { dailyRewardStreak: 2, lastDailyRewardDate: yesterday() }
    render(<DailyRewardPopup onClose={() => {}} />)
    expect(screen.getByRole('heading', { name: '3-DAY STREAK' })).toBeDefined()
    expect(screen.getByRole('button', { name: 'CLAIM +15' })).toBeDefined()
    expect(screen.getByText('COME BACK TOMORROW FOR +25')).toBeDefined()
  })
})
