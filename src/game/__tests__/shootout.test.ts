import { describe, expect, it } from 'vitest'
import type { ShootoutState } from '../../types/match'
import {
  applyAnswer,
  createInitialState,
  getResult,
  isMatchOver,
  LEGACY_KICKS_PER_SIDE,
  nextStage,
} from '../shootout'

const play = (answers: boolean[]): ShootoutState =>
  answers.reduce<ShootoutState>((s, a) => applyAnswer(s, a), createInitialState())

describe('createInitialState', () => {
  it('starts level, with the user shooting first', () => {
    const s = createInitialState()
    expect(s).toEqual({
      userScore: 0,
      cpuScore: 0,
      stage: 'shoot',
      kicks: [],
      status: 'playing',
      kicksPerSide: 3,
    })
  })
})

describe('nextStage', () => {
  it('alternates shoot and keep', () => {
    expect(nextStage('shoot')).toBe('keep')
    expect(nextStage('keep')).toBe('shoot')
  })
})

describe('applyAnswer', () => {
  it('scores for the user and advances to keeper on a correct shot', () => {
    const s = applyAnswer(createInitialState(), true)
    expect(s.userScore).toBe(1)
    expect(s.stage).toBe('keep')
    expect(s.status).toBe('playing')
  })

  it('lets the CPU score when the user concedes as keeper', () => {
    const s = play([false, false]) // miss shot, then concede as keeper
    expect(s.userScore).toBe(0)
    expect(s.cpuScore).toBe(1)
  })

  it('wins the match after the standard phase when the user leads', () => {
    const s = play(Array(6).fill(true)) // every shot scored, every shot saved
    expect(s.status).toBe('won')
    expect(s.userScore).toBe(3)
    expect(s.cpuScore).toBe(0)
    expect(isMatchOver(s)).toBe(true)
  })

  it('goes to sudden death when level after three kicks each', () => {
    const s = play([true, false, true, false, true, false])
    expect(s.userScore).toBe(3)
    expect(s.cpuScore).toBe(3)
    expect(s.status).toBe('playing') // not over: sudden death
    expect(s.kicks).toHaveLength(6)
  })

  it('wins in sudden death when the user leads after a full round', () => {
    const tie = [true, false, true, false, true, false]
    const s = play([...tie, true, true]) // user scores, then saves
    expect(s.status).toBe('won')
    expect(s.userScore).toBe(4)
    expect(s.cpuScore).toBe(3)
  })

  it('does not end sudden death mid-round (user shoots, CPU yet to kick)', () => {
    const tie = [true, false, true, false, true, false]
    const s = play([...tie, true]) // only the user has kicked in this SD round
    expect(s.status).toBe('playing')
  })

  it('loses in sudden death when the user trails after a full round', () => {
    const tie = [true, false, true, false, true, false]
    const s = play([...tie, false, false]) // miss, then concede
    expect(s.status).toBe('lost')
    expect(s.userScore).toBe(3)
    expect(s.cpuScore).toBe(4)
  })

  it('still plays five kicks each when the match was created that long', () => {
    let s = createInitialState(LEGACY_KICKS_PER_SIDE)
    for (let i = 0; i < 6; i++) s = applyAnswer(s, true)
    expect(s.status).toBe('playing')
    for (let i = 0; i < 4; i++) s = applyAnswer(s, true)
    expect(s.status).toBe('won')
  })

  it('is a no-op once the match is over', () => {
    const won = play(Array(6).fill(true))
    expect(applyAnswer(won, false)).toBe(won)
  })
})

describe('getResult', () => {
  it('returns null while the match is still playing', () => {
    expect(getResult(createInitialState())).toBe(null)
  })

  it('reports a completed win with its scores', () => {
    const s = play(Array(6).fill(true))
    expect(getResult(s)).toEqual({ outcome: 'win', userScore: 3, cpuScore: 0 })
  })

  it('is a win when a forfeit sets status won on level scores', () => {
    // opponent left mid-match: status flips to 'won' but the 1-1 score stands
    const s: ShootoutState = { ...createInitialState(), userScore: 1, cpuScore: 1, status: 'won' }
    expect(getResult(s)).toEqual({ outcome: 'win', userScore: 1, cpuScore: 1 })
  })

  it('is a loss when a forfeit sets status lost even while leading', () => {
    const s: ShootoutState = { ...createInitialState(), userScore: 2, cpuScore: 1, status: 'lost' }
    expect(getResult(s)?.outcome).toBe('lose')
  })
})
