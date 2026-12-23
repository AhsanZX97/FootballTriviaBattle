import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ServerMessage } from '../types/multiplayer'

// System boundaries only: the native shell, its plugins, and the WebSocket.
const native = vi.hoisted(() => ({ pressBack: null as null | (() => void), exitApp: vi.fn() }))
vi.mock('../services/platform', () => ({ isNative: true }))
vi.mock('@capacitor/app', () => ({
  App: {
    addListener: async (_event: string, handler: () => void) => {
      native.pressBack = handler
      return { remove: () => {} }
    },
    exitApp: native.exitApp,
  },
}))
vi.mock('../services/ads')
vi.mock('../services/sound')
vi.mock('../services/billing', async (original) => ({
  ...(await original<typeof import('../services/billing')>()),
  ownsRemoveAds: async () => false,
  fetchPrices: async () => ({}),
  ownedLevelUnlocks: async () => [],
  fetchLevelUnlockPrices: async () => ({}),
}))
vi.mock('@capacitor-community/keep-awake', () => ({
  KeepAwake: { keepAwake: async () => {}, allowSleep: async () => {} },
}))
vi.mock('../services/native/playGames')

class FakeWebSocket {
  static readonly OPEN = 1
  static last: FakeWebSocket | null = null
  readyState = 1
  sent: unknown[] = []
  closed = false
  private listeners: Record<string, Array<(event: unknown) => void>> = {}

  constructor() {
    FakeWebSocket.last = this
  }
  addEventListener(type: string, handler: (event: unknown) => void) {
    ;(this.listeners[type] ??= []).push(handler)
  }
  send(data: string) {
    this.sent.push(JSON.parse(data))
  }
  close() {
    this.closed = true
    this.listeners.close?.forEach((h) => h({}))
  }
  receive(message: ServerMessage) {
    this.listeners.message?.forEach((h) => h({ data: JSON.stringify(message) }))
  }
}

import App from '../App'
import { lobbyStore } from '../features/lobby/store'

/** Open the lobby and start searching, as a player would. */
async function searchForMatch() {
  const { container } = render(<App />)
  fireEvent.click(container.querySelector('.home-dock__play')!)
  fireEvent.click(screen.getByRole('button', { name: /quick match/i }))
  await waitFor(() => expect(FakeWebSocket.last?.sent).toHaveLength(1))
  await waitFor(() => expect(native.pressBack).not.toBeNull())
  return { container, socket: FakeWebSocket.last! }
}

const pressBack = () => act(() => native.pressBack!())

beforeEach(() => {
  FakeWebSocket.last = null
  native.pressBack = null
  vi.stubGlobal('WebSocket', FakeWebSocket)
})

afterEach(() => {
  cleanup()
  lobbyStore.cancel()
  vi.unstubAllGlobals()
})

describe('Android back button in the lobby', () => {
  it('cancels the search and returns to the main menu', async () => {
    const { container, socket } = await searchForMatch()

    pressBack()

    expect(socket.sent).toContainEqual({ type: 'cancel' })
    expect(socket.closed).toBe(true)
    expect(lobbyStore.getState().phase).toBe('idle')
    expect(container.querySelector('.home-dock__play')).not.toBeNull()
  })

  it('drops a found match during the countdown instead of leaving it running', async () => {
    const { container, socket } = await searchForMatch()
    act(() =>
      socket.receive({ type: 'matched', opponentName: 'Bob', youGoFirst: false, questions: [] }),
    )
    expect(lobbyStore.getState().phase).toBe('found')

    pressBack()

    expect(socket.closed).toBe(true)
    expect(lobbyStore.getState().phase).toBe('idle')
    // reopening the lobby offers a fresh search, not the old countdown
    fireEvent.click(container.querySelector('.home-dock__play')!)
    expect(screen.getByRole('button', { name: /quick match/i })).toBeTruthy()
  })
})
