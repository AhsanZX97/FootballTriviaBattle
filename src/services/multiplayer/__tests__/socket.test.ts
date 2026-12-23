import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ServerMessage } from '../../../types/multiplayer'
import { connect, connectWithAuth } from '../socket'
import { supabase } from '../../supabase'

// Only touched by the connectWithAuth describe block below — every plain
// connect() test never imports this module at all (the real import is lazy,
// inside connectWithAuth), so mocking it here can't affect them.
vi.mock('../../supabase', () => ({
  supabase: { auth: { getSession: vi.fn() } },
}))

/** Minimal fake standing in for the browser WebSocket — the system boundary. */
class FakeWebSocket {
  static readonly CONNECTING = 0
  static readonly OPEN = 1
  static readonly CLOSED = 3

  readyState = FakeWebSocket.CONNECTING
  sent: string[] = []
  url: string
  private listeners: Record<string, Array<(event: unknown) => void>> = {}

  constructor(url: string) {
    this.url = url
  }

  addEventListener(type: string, handler: (event: unknown) => void) {
    ;(this.listeners[type] ??= []).push(handler)
  }

  send(data: string) {
    this.sent.push(data)
  }

  close() {
    this.readyState = FakeWebSocket.CLOSED
    this.emit('close', {})
  }

  open() {
    this.readyState = FakeWebSocket.OPEN
    this.emit('open', {})
  }

  receive(message: ServerMessage) {
    this.emit('message', { data: JSON.stringify(message) })
  }

  private emit(type: string, event: unknown) {
    this.listeners[type]?.forEach((h) => h(event))
  }
}

let lastSocket: FakeWebSocket

beforeEach(() => {
  vi.stubGlobal(
    'WebSocket',
    class extends FakeWebSocket {
      constructor(url: string) {
        super(url)
        lastSocket = this
      }
    },
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('connect', () => {
  it('queues a message sent before open and flushes it once open fires', () => {
    const socket = connect('ws://test')
    socket.send({ type: 'queue', name: 'Alice' })
    expect(lastSocket.sent).toEqual([])

    lastSocket.open()
    expect(lastSocket.sent).toEqual([JSON.stringify({ type: 'queue', name: 'Alice' })])
  })

  it('sends immediately once the socket is already open', () => {
    const socket = connect('ws://test')
    lastSocket.open()
    socket.send({ type: 'cancel' })
    expect(lastSocket.sent).toEqual([JSON.stringify({ type: 'cancel' })])
  })

  it('delivers parsed messages to onMessage subscribers', () => {
    const socket = connect('ws://test')
    const received: ServerMessage[] = []
    socket.onMessage((m) => received.push(m))

    lastSocket.receive({ type: 'queued' })
    expect(received).toEqual([{ type: 'queued' }])
  })

  it('stops delivering messages after unsubscribing', () => {
    const socket = connect('ws://test')
    const received: ServerMessage[] = []
    const unsubscribe = socket.onMessage((m) => received.push(m))
    unsubscribe()

    lastSocket.receive({ type: 'queued' })
    expect(received).toEqual([])
  })

  it('calls onClose handlers when the socket closes', () => {
    const socket = connect('ws://test')
    const onClose = vi.fn()
    socket.onClose(onClose)

    lastSocket.close()
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('fires an onClose handler registered after the socket already closed', () => {
    // The lobby detaches its close handler at handoff, so a drop during the
    // pre-match countdown lands with no handler; the match must still learn of
    // it when start1v1 attaches its own. Otherwise the match screen freezes.
    const socket = connect('ws://test')
    lastSocket.close()

    const onClose = vi.fn()
    socket.onClose(onClose)
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('appends the token as a query param when one is given', () => {
    connect('ws://test', 'jwt-abc')
    expect(lastSocket.url).toBe('ws://test?pictures=1&crests=1&kicks=1&token=jwt-abc')
  })

  it('declares picture-question support so the server may send them', () => {
    connect('ws://test')
    expect(lastSocket.url).toBe('ws://test?pictures=1&crests=1&kicks=1')
  })

  it('adds to a url that already has a query string', () => {
    connect('ws://test?x=1')
    expect(lastSocket.url).toBe('ws://test?x=1&pictures=1&crests=1&kicks=1')
  })
})

describe('connectWithAuth', () => {
  it('attaches the session access token when a session exists', async () => {
    vi.mocked(supabase.auth.getSession).mockResolvedValue({
      data: { session: { access_token: 'jwt-abc' } },
      error: null,
    } as never)

    await connectWithAuth('ws://test')

    expect(lastSocket.url).toBe('ws://test?pictures=1&crests=1&kicks=1&token=jwt-abc')
  })

  it('connects anonymously when there is no session', async () => {
    vi.mocked(supabase.auth.getSession).mockResolvedValue({
      data: { session: null },
      error: null,
    } as never)

    await connectWithAuth('ws://test')

    expect(lastSocket.url).toBe('ws://test?pictures=1&crests=1&kicks=1')
  })

  it('falls back to an anonymous connection if the session lookup throws', async () => {
    vi.mocked(supabase.auth.getSession).mockRejectedValue(new Error('boom'))

    await connectWithAuth('ws://test')

    expect(lastSocket.url).toBe('ws://test?pictures=1&crests=1&kicks=1')
  })
})

