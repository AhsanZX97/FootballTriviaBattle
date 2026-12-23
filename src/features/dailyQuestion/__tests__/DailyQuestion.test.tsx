import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import type { PitchCallbacks, PitchState } from '../../match/engine/contracts'
import type { DailyAnswer } from '../../../types/dailyQuestion'
import { dailyKey } from '../../../services/dailyChallenges'
import { dailyQuestion } from '../../../services/dailyQuestion'

const engine = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn(), destroy: vi.fn() }))
vi.mock('../../match/engine/loadPitchGame', () => ({
  loadPitchGame: async () => ({ createPitchGame: engine.create }),
}))
vi.mock('../../../services/sound')

import { DailyQuestionCard } from '../DailyQuestionCard'
import { DailyQuestionScreen } from '../DailyQuestionScreen'
import { createDailyQuestionStore } from '../store'

const today = dailyKey()
const question = dailyQuestion(today)
const right = question.correctAnswer
const wrong = question.answers.find((a) => a !== right)!

function makeStore(answered?: string, status = 'signedOut') {
  const last: DailyAnswer | null = answered
    ? { day: today, questionId: question.id, answer: answered }
    : null
  const addCoins = vi.fn()
  const store = createDailyQuestionStore({
    api: { submit: async () => null, load: async () => null },
    auth: { getState: () => ({ status }), applyCoinsUpdate: vi.fn() },
    progress: { addCoins },
    challenges: { recordAnswer: vi.fn() },
    track: vi.fn(),
    storage: { getItem: () => JSON.stringify(last), setItem: () => {} },
  })
  return { store, addCoins }
}

const option = (answer: string) => screen.getByRole<HTMLButtonElement>('button', { name: new RegExp(`^${escape(answer)}`) })
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

let pitch: PitchState
let callbacks: PitchCallbacks

beforeEach(() => {
  vi.clearAllMocks()
  engine.create.mockImplementation((_host: HTMLElement, state: PitchState, events: PitchCallbacks) => {
    pitch = state
    callbacks = events
    return { update: engine.update, destroy: engine.destroy }
  })
  engine.update.mockImplementation((state: PitchState) => {
    pitch = state
  })
})

async function mount(store: ReturnType<typeof makeStore>['store']) {
  render(<DailyQuestionScreen onBack={() => {}} store={store} />)
  await act(async () => {})
}

async function pick(answer: string) {
  await act(async () => {
    fireEvent.click(option(answer))
  })
}

const finishShot = () => act(() => callbacks.onEvent('complete', pitch.feedback!))

describe('DailyQuestionCard', () => {
  it('offers the question and its reward until it is answered', () => {
    const onOpen = vi.fn()
    render(<DailyQuestionCard onOpen={onOpen} store={makeStore().store} />)
    fireEvent.click(screen.getByRole('button', { name: 'Question of the day. One try, win 25 coins' }))
    expect(onOpen).toHaveBeenCalled()
  })

  it('still opens once answered, to show the answer', () => {
    const onOpen = vi.fn()
    render(<DailyQuestionCard onOpen={onOpen} store={makeStore(wrong).store} />)
    expect(screen.queryByText('+25')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Question of the day, answered. See the answer' }))
    expect(onOpen).toHaveBeenCalled()
  })
})

describe('DailyQuestionScreen', () => {
  it('scores a goal for the right answer, then pays and locks the question', async () => {
    const { store, addCoins } = makeStore()
    await mount(store)
    expect(screen.getByText(question.prompt)).toBeDefined()

    await pick(right)
    expect(pitch.feedback).toBe('goal')
    expect(screen.queryByText('CORRECT!')).toBeNull()

    finishShot()
    expect(screen.getByText('CORRECT!')).toBeDefined()
    expect(screen.getByRole('status', { name: /25/ })).toBeDefined()
    expect(addCoins).toHaveBeenCalledWith(25)
    question.answers.forEach((a) => expect(option(a).disabled).toBe(true))
  })

  it('reveals the answer after a wrong pick, with no second try', async () => {
    const { store, addCoins } = makeStore()
    await mount(store)

    await pick(wrong)
    expect(['save', 'miss']).toContain(pitch.feedback)
    expect(screen.queryByText('WRONG ANSWER')).toBeNull()

    finishShot()
    expect(screen.getByText('WRONG ANSWER')).toBeDefined()
    expect(option(right).className).toContain('level-q__answer--correct')
    expect(option(wrong).className).toContain('level-q__answer--wrong')
    fireEvent.click(option(right))
    expect(addCoins).not.toHaveBeenCalled()
  })

  it('only shows the answer when reopened, with no kick', async () => {
    await mount(makeStore(right).store)
    expect(pitch.feedback).toBeNull()
    expect(screen.getByText('CORRECT!')).toBeDefined()
    expect(screen.queryByRole('status', { name: /25/ })).toBeNull()
    question.answers.forEach((a) => expect(option(a).disabled).toBe(true))
    expect(screen.getByText(/NEXT QUESTION/)).toBeDefined()
  })

  it('says so when the answer could not be saved, and leaves the try open', async () => {
    await mount(makeStore(undefined, 'signedIn').store)
    await pick(right)
    expect(pitch.feedback).toBeNull()
    expect(screen.getByRole('alert')).toBeDefined()
    expect(screen.queryByText('CORRECT!')).toBeNull()
    expect(option(right).disabled).toBe(false)
  })
})
