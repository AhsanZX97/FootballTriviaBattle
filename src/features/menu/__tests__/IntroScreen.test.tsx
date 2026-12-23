import { describe, expect, it, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import type { AuthState } from '../../../types/auth'
import { defaultCustomization } from '../../../types/customization'

const signedOut = (): AuthState => ({
  status: 'signedOut',
  userId: null,
  username: null,
  email: null,
  coins: 0,
  customization: defaultCustomization(),
  dailyRewardStreak: 0,
  lastDailyRewardDate: null,
  isPlayGamesAccount: false,
  welcomeCoins: null,
  error: null,
})

let authState: AuthState = signedOut()
const clearWelcomeNotice = vi.fn()
vi.mock('../../auth/store', () => ({
  authStore: {
    getState: () => authState,
    subscribe: () => () => {},
    clearWelcomeNotice: () => clearWelcomeNotice(),
  },
}))

// getState must return a stable reference — useSyncExternalStore treats a new
// object as a new snapshot and re-renders forever. The real store only swaps
// this object on an actual change, so the mock has to behave the same way.
let localProgress = { coins: 0, matches: [] }
vi.mock('../../progress/store', () => ({
  localProgressStore: {
    getState: () => localProgress,
    subscribe: () => () => {},
  },
}))

const emptyLevels = () => ({
  solved: {} as Record<string, number>,
  tries: {} as Record<string, number>,
  prizes: [] as number[],
})
let levelState = emptyLevels()
vi.mock('../../levels/store', () => ({
  levelStore: {
    getState: () => levelState,
    subscribe: () => () => {},
  },
}))

vi.mock('../../challenges/components/DailyChallengeCard', () => ({
  DailyChallengeCard: () => <div data-testid="daily-card" />,
}))

import { LEVELS } from '../../../game/levels/manifest'
import { IntroScreen } from '../IntroScreen'

beforeEach(() => {
  authState = signedOut()
  localProgress = { coins: 0, matches: [] }
  levelState = emptyLevels()
  clearWelcomeNotice.mockClear()
})

describe('IntroScreen', () => {
  it('offers Play 1v1, the current level, Shop and an all-levels toggle', () => {
    render(<IntroScreen />)
    expect(screen.getByRole('button', { name: /play 1v1/i })).toBeDefined()
    expect(screen.getByRole('button', { name: /^level 1,/i })).toBeDefined()
    expect(screen.getByRole('button', { name: /shop/i })).toBeDefined()
    expect(screen.getByRole('button', { name: 'ALL LEVELS' })).toBeDefined()
    expect(screen.getByRole('button', { name: 'Level 2, locked' })).toBeDefined()
    expect(screen.getAllByRole('button')).toHaveLength(6)
    expect(screen.queryByRole('button', { name: /cpu/i })).toBeNull()
  })

  it('no longer carries Sign In, language or privacy chips on the home screen', () => {
    render(<IntroScreen />)
    expect(screen.queryByRole('button', { name: /sign (in|out)/i })).toBeNull()
    expect(screen.queryByRole('button', { name: 'PRIVACY' })).toBeNull()
  })

  it('carries today\'s challenge above the levels', () => {
    render(<IntroScreen />)
    const levels = screen.getByRole('region', { name: 'Levels' })
    expect(screen.getByTestId('daily-card').nextElementSibling).toBe(levels)
  })

  it('puts the question of the day at the top and opens it', () => {
    const onDailyQuestion = vi.fn()
    render(<IntroScreen onDailyQuestion={onDailyQuestion} />)
    const card = screen.getByRole('button', { name: /^question of the day/i })
    expect(card.nextElementSibling).toBe(screen.getByTestId('daily-card'))
    fireEvent.click(card)
    expect(onDailyQuestion).toHaveBeenCalled()
  })

  it('calls onPlayNow when Play 1v1 is clicked', () => {
    const onPlayNow = vi.fn()
    render(<IntroScreen onPlayNow={onPlayNow} />)
    fireEvent.click(screen.getByRole('button', { name: /play 1v1/i }))
    expect(onPlayNow).toHaveBeenCalled()
  })

  it('shows Level 1 progress and prize, and opens it', () => {
    const onOpenLevel = vi.fn()
    render(<IntroScreen onOpenLevel={onOpenLevel} />)
    const row = screen.getByRole('button', { name: 'Level 1, 0 of 24 solved. Prize: goal + horn' })
    expect(screen.getByText('SUNDAY LEAGUE')).toBeDefined()
    fireEvent.click(row)
    expect(onOpenLevel).toHaveBeenCalledWith(1)
  })

  it('teases only the next level, locked, with the solve count it needs', () => {
    render(<IntroScreen />)
    const locked = screen.getByRole('button', { name: 'Level 2, locked' })
    expect(screen.getByText('ACADEMY')).toBeDefined()
    expect(screen.getByText('NEEDS 18 SOLVED')).toBeDefined()
    expect(locked.querySelector('img')?.getAttribute('src')).toMatch(/chest-closed/)
    expect(screen.getAllByRole('button', { name: /locked/i })).toHaveLength(1)
    expect(screen.queryByText('NEEDS 36 SOLVED')).toBeNull()
  })

  it('reveals the whole ladder from ALL LEVELS, and folds it back', () => {
    render(<IntroScreen />)
    fireEvent.click(screen.getByRole('button', { name: 'ALL LEVELS' }))
    expect(screen.getAllByRole('button', { name: /locked/i })).toHaveLength(LEVELS.length - 1)
    expect(screen.getByText('NEEDS 36 SOLVED')).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: 'SHOW LESS' }))
    expect(screen.getAllByRole('button', { name: /locked/i })).toHaveLength(1)
  })

  it('moves the spotlight to Level 2 once Level 1 is complete, chest and all', () => {
    const onOpenLevel = vi.fn()
    levelState = {
      solved: Object.fromEntries(LEVELS[0].questionIds.map((id) => [id, 0])),
      tries: {},
      prizes: [],
    }
    render(<IntroScreen onOpenLevel={onOpenLevel} />)
    const row = screen.getByRole('button', { name: 'Level 2, 0 of 24 solved. Prize: 50 coins' })
    expect(row.querySelector('img')?.getAttribute('src')).toMatch(/chest-closed/)
    fireEvent.click(row)
    expect(onOpenLevel).toHaveBeenCalledWith(2)
    expect(screen.getByRole('button', { name: 'Level 3, locked' })).toBeDefined()
    expect(screen.queryByRole('button', { name: /^level 1,/i })).toBeNull()
  })

  it('calls onShop when the Shop button is clicked', () => {
    const onShop = vi.fn()
    render(<IntroScreen onShop={onShop} />)
    const shopButton = screen.getByRole('button', { name: /shop/i })
    expect(shopButton.hasAttribute('disabled')).toBe(false)
    fireEvent.click(shopButton)
    expect(onShop).toHaveBeenCalled()
  })

  it('docks Shop and Play together at the bottom of the screen', () => {
    render(<IntroScreen />)
    const dock = screen.getByRole('button', { name: /shop/i }).parentElement
    expect(dock?.contains(screen.getByRole('button', { name: /play 1v1/i }))).toBe(true)
  })
})

describe('IntroScreen — on-device progress', () => {
  it('shows no coins-earned banner or levels heading', () => {
    localProgress = { coins: 47, matches: [] }
    render(<IntroScreen />)

    expect(screen.queryByText(/COINS EARNED/i)).toBeNull()
    expect(screen.queryByText('LEVELS')).toBeNull()
  })

  it('announces the welcome coins once signed in, and dismisses on tap', () => {
    authState = { ...signedOut(), status: 'signedIn', userId: 'u1', welcomeCoins: 42 }
    render(<IntroScreen />)

    const notice = screen.getByRole('button', { name: /\+42 COINS/i })
    fireEvent.click(notice)
    expect(clearWelcomeNotice).toHaveBeenCalled()
  })

  it('shows no notice when there were no welcome coins', () => {
    authState = { ...signedOut(), status: 'signedIn', userId: 'u1', welcomeCoins: null }
    render(<IntroScreen />)

    expect(screen.queryByRole('button', { name: /\+\d+ COINS/i })).toBeNull()
  })
})
