import { describe, expect, it } from 'vitest'
import { levelFocus } from '../progress'

const lv = (level: number, n = 24) => ({
  level,
  questionIds: Array.from({ length: n }, (_, i) => `l${level}q${i}`),
})
const LEVELS = [lv(1), lv(2), lv(3)]
const solvedOf = (...ids: string[]) => Object.fromEntries(ids.map((id) => [id, 0]))

describe('levelFocus', () => {
  it('points a new player at Level 1, with Level 2 as the teaser', () => {
    const f = levelFocus(LEVELS, {})
    expect(f.current?.level).toBe(1)
    expect(f.next?.level).toBe(2)
  })

  it('stays on Level 1 while it still has unsolved questions', () => {
    const f = levelFocus(LEVELS, solvedOf('l1q0', 'l1q1'))
    expect(f.current?.level).toBe(1)
  })

  it('moves to Level 2 once Level 1 is complete and Level 2 is unlocked', () => {
    const l1 = LEVELS[0].questionIds
    const f = levelFocus(LEVELS, solvedOf(...l1))
    expect(f.current?.level).toBe(2)
    expect(f.next?.level).toBe(3)
  })

  it('skips past a completed level even if a later one is still locked', () => {
    // 18 solved opens Level 2; Level 1 left unfinished keeps it current.
    const eighteen = LEVELS[0].questionIds.slice(0, 18)
    expect(levelFocus(LEVELS, solvedOf(...eighteen)).current?.level).toBe(1)
  })

  it('has no teaser after the last level', () => {
    const all = LEVELS.flatMap((l) => l.questionIds)
    const f = levelFocus(LEVELS, solvedOf(...all))
    expect(f.current?.level).toBe(3)
    expect(f.next).toBeUndefined()
  })

  it('returns nothing for an empty ladder', () => {
    expect(levelFocus([], {})).toEqual({ current: undefined, next: undefined })
  })
})
