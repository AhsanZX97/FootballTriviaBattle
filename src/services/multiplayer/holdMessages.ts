import type { ServerMessage } from '../../types/multiplayer'
import type { MultiplayerSocket } from './socket'

/**
 * Collect everything `socket` receives until the match is ready to listen.
 *
 * A room is live from the moment `matched` goes out, but the match store only
 * attaches after the ~5s pre-match countdown. Anything the server says in that
 * gap — an opponent's opening kick, `opponentLeft` — used to vanish, leaving
 * the two sides a kick apart and the match stuck on "waiting for…".
 *
 * Returns a take-once function: it stops holding and hands over the backlog.
 */
export function holdMessages(socket: MultiplayerSocket): () => ServerMessage[] {
  const held: ServerMessage[] = []
  const stop = socket.onMessage((message) => void held.push(message))
  return () => {
    stop()
    return held.splice(0)
  }
}
