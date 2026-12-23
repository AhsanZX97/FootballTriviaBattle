import { describe, expect, it } from 'vitest'
import { footballBank } from '../trivia/bank'
import { dailyQuestion, parseDailyAnswer } from '../dailyQuestion'

const dayAt = (offset: number) =>
  new Date(Date.UTC(2026, 11, 23) + offset * 86_400_000).toISOString().slice(0, 10)

describe('dailyQuestion', () => {
  it('gives the same question and answer order all day', () => {
    const first = structuredClone(dailyQuestion('2026-12-23'))
    dailyQuestion('2026-12-24')
    expect(dailyQuestion('2026-12-23')).toEqual(first)
  })

  it('draws a real bank question with its four answers', () => {
    const question = dailyQuestion('2026-12-23')
    const entry = footballBank.find((q) => q.id === question.id)!
    expect(question.correctAnswer).toBe(entry.correctAnswer)
    expect([...question.answers].sort()).toEqual([entry.correctAnswer, ...entry.wrongAnswers].sort())
  })

  it('does not repeat a question within a month', () => {
    // Starts right after a cycle boundary, so the 30 days share one shuffle.
    const today = Math.floor(Date.UTC(2026, 11, 23) / 86_400_000)
    const toBoundary = footballBank.length - (today % footballBank.length)
    const ids = Array.from({ length: 30 }, (_, i) => dailyQuestion(dayAt(toBoundary + i)).id)
    expect(new Set(ids).size).toBe(30)
  })

  it('shows the question that was answered, even if the bank has since moved on', () => {
    const other = dailyQuestion('2026-12-24').id
    expect(dailyQuestion('2026-12-23', other).id).toBe(other)
  })

  it("falls back to the day's question when the answered one is unknown", () => {
    expect(dailyQuestion('2026-12-23', 'zz-1').id).toBe(dailyQuestion('2026-12-23').id)
  })
})

describe('parseDailyAnswer', () => {
  it('reads a well-formed answer', () => {
    const answer = { day: '2026-12-23', questionId: 'wc-1', answer: 'Brazil' }
    expect(parseDailyAnswer(answer)).toEqual(answer)
  })

  it('rejects anything malformed', () => {
    expect(parseDailyAnswer(null)).toBeNull()
    expect(parseDailyAnswer('x')).toBeNull()
    expect(parseDailyAnswer({ day: 'soon', questionId: 'wc-1', answer: 'Brazil' })).toBeNull()
    expect(parseDailyAnswer({ day: '2026-12-23', questionId: 1, answer: 'Brazil' })).toBeNull()
  })
})
