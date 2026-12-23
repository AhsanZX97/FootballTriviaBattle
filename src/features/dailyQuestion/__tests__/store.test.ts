import { describe, expect, it, vi } from 'vitest'
import { dailyQuestion, type DailyQuestionApi } from '../../../services/dailyQuestion'
import { createDailyQuestionStore } from '../store'

const DAY = '2026-12-23'
const NEXT_DAY = '2026-12-24'
const question = dailyQuestion(DAY)
const right = question.correctAnswer
const wrong = question.answers.find((a) => a !== right)!
const answered = (answer: string, day = DAY) => ({ day, questionId: dailyQuestion(day).id, answer })

function memoryStorage() {
  const data: Record<string, string> = {}
  return {
    data,
    getItem: (k: string) => data[k] ?? null,
    setItem: (k: string, v: string) => {
      data[k] = v
    },
  }
}

function setup(opts: { status?: string; api?: Partial<DailyQuestionApi>; storage?: ReturnType<typeof memoryStorage> } = {}) {
  const auth = { status: opts.status ?? 'signedOut' }
  const tasks: Array<() => Promise<void>> = []
  const api: DailyQuestionApi = {
    submit: vi.fn(async (answer, { correct, pay }) => ({
      answer,
      coinsPaid: correct && pay ? 25 : 0,
      coins: correct && pay ? 125 : 100,
    })),
    load: vi.fn(async () => null),
    ...opts.api,
  }
  const storage = opts.storage ?? memoryStorage()
  const addCoins = vi.fn()
  const applyCoinsUpdate = vi.fn()
  const recordAnswer = vi.fn()
  const track = vi.fn()
  const store = createDailyQuestionStore({
    api,
    storage,
    auth: {
      getState: () => auth,
      applyCoinsUpdate,
      addSignInTask: (task) => void tasks.push(task),
    },
    progress: { addCoins },
    challenges: { recordAnswer },
    track,
  })
  const signIn = async () => {
    auth.status = 'signedIn'
    for (const task of tasks) await task()
  }
  return { store, api, storage, addCoins, applyCoinsUpdate, recordAnswer, track, signIn }
}

describe('daily question store, signed out', () => {
  it('pays 25 local coins for the right answer', async () => {
    const { store, addCoins, recordAnswer, track } = setup()
    expect(await store.answer(DAY, right)).toEqual({ kind: 'answered', coins: 25 })
    expect(addCoins).toHaveBeenCalledExactlyOnceWith(25)
    expect(recordAnswer).toHaveBeenCalledWith(true, false)
    expect(track).toHaveBeenCalledWith('daily_question_answered', { correct: true })
    expect(store.answerFor(DAY)).toEqual(answered(right))
  })

  it('uses up the one try on a wrong answer and pays nothing', async () => {
    const { store, addCoins } = setup()
    expect(await store.answer(DAY, wrong)).toEqual({ kind: 'answered', coins: 0 })
    expect(await store.answer(DAY, right)).toEqual({ kind: 'answered', coins: 0 })
    expect(addCoins).not.toHaveBeenCalled()
    expect(store.answerFor(DAY)).toEqual(answered(wrong))
  })

  it('remembers the answer after a restart', async () => {
    const storage = memoryStorage()
    await setup({ storage }).store.answer(DAY, right)
    const { store, addCoins } = setup({ storage })
    expect(store.answerFor(DAY)).toEqual(answered(right))
    await store.answer(DAY, right)
    expect(addCoins).not.toHaveBeenCalled()
  })

  it('offers a new question the next day, and not again if the clock goes back', async () => {
    const { store } = setup()
    await store.answer(DAY, right)
    expect(store.answerFor(NEXT_DAY)).toBeNull()
    await store.answer(NEXT_DAY, 'x')
    expect(store.answerFor(DAY)).not.toBeNull()
  })

  it('starts fresh when the stored answer is corrupt', () => {
    const storage = memoryStorage()
    storage.data['ftb.dailyQuestion'] = '{nope'
    expect(setup({ storage }).store.answerFor(DAY)).toBeNull()
  })
})

describe('daily question store, signed in', () => {
  it('lets the server pay and takes its balance', async () => {
    const { store, api, addCoins, applyCoinsUpdate } = setup({ status: 'signedIn' })
    expect(await store.answer(DAY, right)).toEqual({ kind: 'answered', coins: 25 })
    expect(api.submit).toHaveBeenCalledWith(answered(right), { correct: true, pay: true })
    expect(applyCoinsUpdate).toHaveBeenCalledWith(125)
    expect(addCoins).not.toHaveBeenCalled()
  })

  it('keeps the try when the save fails', async () => {
    const { store } = setup({ status: 'signedIn', api: { submit: async () => null } })
    expect(await store.answer(DAY, right)).toEqual({ kind: 'error' })
    expect(store.answerFor(DAY)).toBeNull()
    expect(store.getState().saving).toBe(false)
  })

  it('shows the earlier answer when another device already used the try', async () => {
    const { store } = setup({
      status: 'signedIn',
      api: { submit: async () => ({ answer: answered(wrong), coinsPaid: 0, coins: 100 }) },
    })
    expect(await store.answer(DAY, right)).toEqual({ kind: 'answered', coins: 0 })
    expect(store.answerFor(DAY)).toEqual(answered(wrong))
  })

  it('submits once when two answers are tapped together', async () => {
    const { store, api } = setup({ status: 'signedIn' })
    await Promise.all([store.answer(DAY, wrong), store.answer(DAY, right)])
    expect(api.submit).toHaveBeenCalledTimes(1)
  })

  it('will not take an answer while the session is still loading', async () => {
    const { store, addCoins } = setup({ status: 'loading' })
    expect(await store.answer(DAY, right)).toEqual({ kind: 'error' })
    expect(addCoins).not.toHaveBeenCalled()
  })
})

describe('daily question store, signing in', () => {
  it('records a signed-out answer on the account without paying again', async () => {
    const { store, api, signIn } = setup()
    await store.answer(DAY, right)
    await signIn()
    expect(api.submit).toHaveBeenCalledExactlyOnceWith(answered(right), { correct: true, pay: false })
    expect(store.answerFor(DAY)).toEqual(answered(right))
  })

  it("picks up the account's answer on a fresh device", async () => {
    const { store, signIn } = setup({ api: { load: async () => answered(wrong) } })
    await signIn()
    expect(store.answerFor(DAY)).toEqual(answered(wrong))
  })

  it('keeps the device answer when the account cannot be reached', async () => {
    const { store, signIn } = setup({
      api: {
        submit: async () => {
          throw new Error('offline')
        },
      },
    })
    await store.answer(DAY, right)
    await signIn()
    expect(store.answerFor(DAY)).toEqual(answered(right))
  })
})
