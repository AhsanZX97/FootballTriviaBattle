import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import type { IncomingMessage } from 'node:http'
import { WebSocket, WebSocketServer } from 'ws'
import { createQueue, dequeue, enqueue } from './matchmaking'
import type { Queue } from './matchmaking'
import { createChallengeStore } from './challenges'
import { activeSlot, applyKick, createRoom, forfeit, voteRematch } from './room'
import type { PlayerSlot, Room } from './room'
import { MAX_NAME_LENGTH } from '../src/types/multiplayer'
import type { ClientMessage, ServerMessage } from '../src/types/multiplayer'
import { isMatchOver, KICKS_PER_SIDE, LEGACY_KICKS_PER_SIDE } from '../src/game/shootout'
import { bankForMatch, footballBank } from '../src/services/trivia/bank'
import { sampleQuestions } from '../src/services/trivia/sampler'
import { refsForQuestions } from '../src/services/trivia/bank/localised'
import { createJwtVerifier } from './auth'
import type { VerifiedToken } from './auth'
import { settleMatch } from './awards'
import type { SettleReason } from './awards'
import {
  BOT_QUEUE_TIMEOUT_MS,
  botKickDelayMs,
  botRematchDelayMs,
  botScores,
  createBotProfile,
  OPENING_KICK_DELAY_MS,
  REMATCH_OPENING_KICK_DELAY_MS,
} from './bot'
import type { BotProfile } from './bot'

const PORT = Number(process.env.PORT ?? 8787)
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS ?? 'http://localhost:5173')
  .split(',')
  .map((origin) => origin.trim())

// Coin-award authority. Both are optional: unset in local dev means no coin
// awards happen, but the server keeps working (matches still play out).
const SUPABASE_URL = process.env.SUPABASE_URL
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY
const jwtVerifier = SUPABASE_URL ? createJwtVerifier(SUPABASE_URL) : null

// Boot-time visibility into why coin awards might silently do nothing.
console.log(
  SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY
    ? '[config] coin awards ENABLED (Supabase URL + service role key present)'
    : `[config] coin awards DISABLED — SUPABASE_URL ${SUPABASE_URL ? 'set' : 'MISSING'}, SUPABASE_SERVICE_ROLE_KEY ${SUPABASE_SERVICE_ROLE_KEY ? 'set' : 'MISSING'}`,
)

// Grace window for a stalled kick (dropped connection, closed tab).
//
// This clock starts when `kickResolved` goes out, but the client cannot answer
// for most of it: it replays the opponent's kick (~2.6s), *then* shows the 10s
// question, *then* animates my own kick (~2.6s) before `kickResult` is sent.
// That is 15.2s of unavoidable spend, and the question countdown re-arms a
// setTimeout per tick so it drifts long on a loaded device. The old 20s left
// under 5s of slack; a hitch or a slow link overran it and the player's kick
// was timed out from under them. Budget the full client turn plus real margin.
const KICK_TIMEOUT_MS = 30_000

// How long a friend challenge stays live before it auto-expires (the target
// never answered). Kept short so a stale invite doesn't linger on either side.
const CHALLENGE_TIMEOUT_MS = 30_000

// Heartbeat: ping every connection on this interval and terminate any that
// didn't pong since the previous tick. A dirty disconnect (network drop,
// killed app) sends no close frame, so without this the connection — and the
// friend's green "online" dot — would linger until the OS TCP timeout, which
// can be minutes. This bounds it to at most two intervals.
const HEARTBEAT_INTERVAL_MS = 30_000

// Kill switch for bot fill (the wait is BOT_QUEUE_TIMEOUT_MS): set
// BOT_FILL_ENABLED=false to make quick match pair real players only.
const BOT_FILL_ENABLED = (process.env.BOT_FILL_ENABLED ?? 'true') !== 'false'

interface Connection {
  id: string
  name: string
  ws: WebSocket
  roomId: string | null
  /** Identity captured at handshake from a verified `?token=`. Null for anonymous play. */
  userId: string | null
  /** Server-fetched profile username for an authed connection; overrides any client-sent name. */
  username: string | null
  /** Server-fetched equipped gkSkin item id ('default' or a catalogue id).
   * Null for anonymous connections — shown to the opponent as the stock keeper. */
  gkSkin: string | null
  /**
   * Resolves once an authed connection's profile-username fetch has settled
   * (immediately for anonymous connections). `handleQueue` awaits this so a
   * 'queue' message that arrives right after the socket opens can't race
   * ahead of the profile fetch and fall back to a blank/spoofable name.
   */
  profileReady: Promise<void>
  /** Client declared `?pictures=1` at handshake: its build can render picture questions. */
  supportsPictures: boolean
  /** Client declared `?crests=1`: its bank has the `pt-` club-crest questions. */
  supportsCrests: boolean
  /** Client declared `?kicks=1`: it follows `matched.kicksPerSide`. Builds
   * without it always count to LEGACY_KICKS_PER_SIDE. */
  supportsKickCount: boolean
  /** userIds this connection watches for online/offline pushes (their friends).
   * Null until the client sends 'watchPresence'. */
  presenceWatch: Set<string> | null
  /** Heartbeat liveness: cleared on each ping, set again by the pong. Still
   * false at the next tick means the peer is gone — terminate. */
  isAlive: boolean
}

interface RoomEntry {
  room: Room
  connections: Record<PlayerSlot, Connection>
  kickTimer: ReturnType<typeof setTimeout> | null
  /** Guards against awarding coins twice (e.g. a kick and a same-tick leave). Reset on rematch. */
  settled: boolean
}

interface BotRuntime {
  profile: BotProfile
  /** The bot's one pending action (a kick, or a rematch vote). The two can
   * never be outstanding at once — a rematch is only votable once the match is
   * over, which is exactly when no kick is pending. */
  timer: ReturnType<typeof setTimeout> | null
}

let queue: Queue = createQueue()
const connectionsByWs = new Map<WebSocket, Connection>()
const connectionsById = new Map<string, Connection>()
const rooms = new Map<string, RoomEntry>()
// Presence: every live authed connection, grouped by userId (a user may have
// several tabs/devices open). Used to locate a friend to deliver a challenge to.
const connectionsByUser = new Map<string, Set<Connection>>()
// Live bots, keyed by their (synthetic) connection id — see the bot fill
// section. `botFillTimers` is keyed by the *waiting player's* connection id and
// holds the countdown to giving up on a real opponent.
const bots = new Map<string, BotRuntime>()
const botFillTimers = new Map<string, ReturnType<typeof setTimeout>>()
// In-flight friend challenges + their expiry timers (parallel maps keyed by
// challenge id). See challenges.ts for the pure bookkeeping.
const challenges = createChallengeStore()
const challengeTimers = new Map<string, ReturnType<typeof setTimeout>>()
// Handshake-time identity, stashed against the upgrade request so the
// 'connection' handler (which shares the same IncomingMessage) can pick it
// up — ws doesn't otherwise thread verifyClient's result through to it.
const pendingAuth = new WeakMap<IncomingMessage, VerifiedToken | null>()

function send(ws: WebSocket, message: ServerMessage) {
  // Guard the readyState: relaying to a socket that's already closing (both
  // tabs closing at once, a network drop) otherwise throws inside a handler.
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message))
}

function slotOf(entry: RoomEntry, connection: Connection): PlayerSlot {
  return entry.connections.a === connection ? 'a' : 'b'
}

function otherSlot(slot: PlayerSlot): PlayerSlot {
  return slot === 'a' ? 'b' : 'a'
}

function supabaseHeaders(): Record<string, string> {
  return {
    apikey: SUPABASE_SERVICE_ROLE_KEY!,
    Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
  }
}

/**
 * Server-authoritative profile lookup — an authed connection's queue name
 * (and equipped keeper skin, shown to their opponent) comes from here, never
 * from the client, so neither can be spoofed. Returns null (never throws) if
 * Supabase isn't configured or the request fails; callers fall back to
 * treating the player as if anonymous.
 */
async function fetchProfile(userId: string): Promise<{ username: string; gkSkin: string | null } | null> {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) return null
  try {
    const res = await fetch(
      `${SUPABASE_URL}/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}&select=username,gk_skin`,
      { headers: supabaseHeaders() },
    )
    if (!res.ok) return null
    const rows = (await res.json()) as Array<{ username: string; gk_skin: string | null }>
    const row = rows[0]
    return row ? { username: row.username, gkSkin: row.gk_skin } : null
  } catch (err) {
    console.error('[auth] failed to fetch profile', err)
    return null
  }
}

/**
 * Server-authoritative coin write via the service-role-only `increment_coins`
 * RPC. Returns null (never throws) on any failure — a coin write failing
 * must never block or crash the match it's rewarding.
 */
async function incrementCoins(userId: string, amount: number): Promise<number | null> {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) return null
  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/increment_coins`, {
      method: 'POST',
      headers: { ...supabaseHeaders(), 'content-type': 'application/json' },
      body: JSON.stringify({ p_user_id: userId, p_amount: amount }),
    })
    if (!res.ok) {
      console.error(`[awards] increment_coins RPC rejected: HTTP ${res.status} ${await res.text()}`)
      return null
    }
    return (await res.json()) as number
  } catch (err) {
    console.error('[awards] increment_coins RPC failed', err)
    return null
  }
}

/**
 * Server-authoritative match-history write via the service-role-only
 * `record_1v1_match` RPC. One row per authed player, scores/outcome already
 * framed from that player's perspective. Never throws — a failed history write
 * must never block or crash the match it's logging.
 */
async function recordMatchHistory(
  userId: string,
  opponentName: string,
  outcome: 'win' | 'loss',
  userScore: number,
  opponentScore: number,
  byDisconnect: boolean,
): Promise<void> {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) return
  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/record_1v1_match`, {
      method: 'POST',
      headers: { ...supabaseHeaders(), 'content-type': 'application/json' },
      body: JSON.stringify({
        p_user_id: userId,
        p_opponent_name: opponentName,
        p_outcome: outcome,
        p_user_score: userScore,
        p_opponent_score: opponentScore,
        p_by_disconnect: byDisconnect,
      }),
    })
    if (!res.ok) {
      console.error(`[history] record_1v1_match RPC rejected: HTTP ${res.status} ${await res.text()}`)
    }
  } catch (err) {
    console.error('[history] record_1v1_match RPC failed', err)
  }
}

/**
 * Log a finished 1v1 to each authed player's match history. `shootoutStatus`
 * is relative to slot 'a' (already flipped for a forfeit by room.ts), so slot
 * 'a' wins iff status === 'won'; slot 'b' gets the mirror. A non-'completed'
 * reason means the match ended by disconnect/quit. Anonymous players (null
 * userId) are skipped. Fire-and-forget alongside the coin award.
 */
function recordMatchOutcomes(entry: RoomEntry, reason: SettleReason) {
  const status = entry.room.shootout.status
  if (status === 'playing') return
  const aWon = status === 'won'
  const byDisconnect = reason !== 'completed'
  const aScore = entry.room.shootout.userScore
  const bScore = entry.room.shootout.cpuScore
  const a = entry.connections.a
  const b = entry.connections.b
  if (a.userId) {
    void recordMatchHistory(a.userId, b.name, aWon ? 'win' : 'loss', aScore, bScore, byDisconnect)
  }
  if (b.userId) {
    void recordMatchHistory(b.userId, a.name, aWon ? 'loss' : 'win', bScore, aScore, byDisconnect)
  }
}

/**
 * Settles a finished match exactly once (guarded by `entry.settled`) and
 * pushes `coinsAwarded` to whichever authed player(s) earned a non-zero
 * amount. Fire-and-forget from callers: never throws, and runs after the
 * match-ending message (`kickResolved`/`opponentLeft`) has already been sent.
 */
async function settleAndAward(entry: RoomEntry, reason: SettleReason) {
  if (entry.settled) return
  entry.settled = true
  try {
    const status = entry.room.shootout.status
    if (status === 'playing') return
    // Log the result to both players' history regardless of the coin payout
    // (an early forfeit pays nobody but still counts as a win/loss).
    recordMatchOutcomes(entry, reason)
    const awards = settleMatch(
      status,
      { aUserId: entry.connections.a.userId, bUserId: entry.connections.b.userId },
      reason,
      entry.room.shootout.kicks.length,
      { a: entry.room.shootout.userScore, b: entry.room.shootout.cpuScore },
      entry.room.shootout.kicksPerSide,
    )
    console.log(
      `[awards] settling reason=${reason} status=${status}` +
        ` a=${entry.connections.a.userId ?? 'anonymous'} b=${entry.connections.b.userId ?? 'anonymous'}` +
        ` awards=${JSON.stringify(awards)}`,
    )
    for (const award of awards) {
      if (award.amount <= 0) continue
      const connection =
        entry.connections.a.userId === award.userId ? entry.connections.a : entry.connections.b
      const balance = await incrementCoins(award.userId, award.amount)
      if (balance === null) continue
      console.log(`[awards] +${award.amount} coins -> ${award.userId} (new balance ${balance})`)
      send(connection.ws, { type: 'coinsAwarded', amount: award.amount, balance })
    }
  } catch (err) {
    console.error('[awards] failed to settle match', err)
  }
}

// Enough for the longest standard phase (5 kicks each) plus a long sudden death.
const QUESTIONS_PER_MATCH = 30

// Both players must see the same questions, so the server draws one shared
// sample per room from the bundled football bank (Node-safe: no DOM APIs).
//
// Two forms of the same draw go out together. `refs` (ids + answer order) is
// what current clients use: each renders the questions from its own locale's
// bank, so two players in different languages still get the same question with
// the correct answer in the same slot. `questions` is the English text, kept
// because clients built before localisation only understand that field —
// dropping it would break every already-installed app.
//
// Picture questions are only drawn when both players' builds declared support
// (`?pictures=1`): a build whose bank lacks a `pp-` id drops it, so the two
// players would be asked different numbers of questions.
function questionsForRoom(a: Connection, b: Connection) {
  const bank = bankForMatch(
    footballBank,
    a.supportsPictures && b.supportsPictures,
    a.supportsCrests && b.supportsCrests,
  )
  const questions = sampleQuestions(bank, QUESTIONS_PER_MATCH)
  return { questions, refs: refsForQuestions(questions) }
}

function armKickTimer(roomId: string, entry: RoomEntry) {
  if (entry.kickTimer) clearTimeout(entry.kickTimer)
  if (isMatchOver(entry.room.shootout)) {
    entry.kickTimer = null
    return
  }
  const slot = activeSlot(entry.room.shootout)
  entry.kickTimer = setTimeout(() => resolveKick(roomId, entry, slot, false), KICK_TIMEOUT_MS)
}

function resolveKick(roomId: string, entry: RoomEntry, slot: PlayerSlot, scored: boolean) {
  entry.room = applyKick(entry.room, slot, scored)
  send(entry.connections[slot].ws, { type: 'kickResolved', by: 'you', scored })
  send(entry.connections[otherSlot(slot)].ws, { type: 'kickResolved', by: 'opponent', scored })
  if (isMatchOver(entry.room.shootout)) {
    void settleAndAward(entry, 'completed')
  }
  armKickTimer(roomId, entry)
}

/** Shared by an explicit 'leave' and a socket close: forfeits an in-progress
 * match, tells the other player, and tears the room down either way. */
function handleLeave(roomId: string, entry: RoomEntry, leaver: Connection) {
  const slot = slotOf(entry, leaver)
  const opponent = entry.connections[otherSlot(slot)]
  if (!isMatchOver(entry.room.shootout)) {
    entry.room = forfeit(entry.room, slot)
    if (entry.kickTimer) clearTimeout(entry.kickTimer)
    void settleAndAward(entry, slot === 'a' ? 'forfeitA' : 'forfeitB')
  }
  send(opponent.ws, { type: 'opponentLeft' })
  opponent.roomId = null
  leaver.roomId = null
  rooms.delete(roomId)
}

/**
 * Put two live connections into a fresh match: build the room, notify both
 * with `matched`, and arm the first kick timer. Shared by quick-match pairing
 * (handleQueue) and friend challenges (handleChallengeAccept). `xGoesFirst`
 * decides which of the two takes slot 'a' (kicks first).
 */
function startMatch(x: Connection, y: Connection, xGoesFirst: boolean) {
  // Each client counts the kicks itself, so one that can't be told the length
  // has to get the length it assumes.
  const kicksPerSide =
    x.supportsKickCount && y.supportsKickCount ? KICKS_PER_SIDE : LEGACY_KICKS_PER_SIDE
  const room = createRoom(
    { id: x.id, name: x.name },
    { id: y.id, name: y.name },
    xGoesFirst,
    kicksPerSide,
  )
  const roomConnections: Record<PlayerSlot, Connection> = {
    a: connectionsById.get(room.players.a.id)!,
    b: connectionsById.get(room.players.b.id)!,
  }
  const roomId = randomUUID()
  roomConnections.a.roomId = roomId
  roomConnections.b.roomId = roomId

  const { questions, refs } = questionsForRoom(roomConnections.a, roomConnections.b)
  send(roomConnections.a.ws, {
    type: 'matched',
    opponentName: roomConnections.b.name,
    opponentGkSkin: roomConnections.b.gkSkin ?? undefined,
    youGoFirst: true,
    kicksPerSide,
    questions,
    questionRefs: refs,
  })
  send(roomConnections.b.ws, {
    type: 'matched',
    opponentName: roomConnections.a.name,
    opponentGkSkin: roomConnections.a.gkSkin ?? undefined,
    youGoFirst: false,
    kicksPerSide,
    questions,
    questionRefs: refs,
  })

  const entry: RoomEntry = { room, connections: roomConnections, kickTimer: null, settled: false }
  rooms.set(roomId, entry)
  armKickTimer(roomId, entry)
}

async function handleQueue(connection: Connection, name: string) {
  // For an authed connection, wait for the profile-username fetch (kicked
  // off at handshake) so we never fall through to the client-sent name —
  // that name is only trustworthy for anonymous players.
  await connection.profileReady
  const effectiveName = connection.userId ? (connection.username ?? name) : name

  const trimmed = effectiveName.trim().slice(0, MAX_NAME_LENGTH)
  if (!trimmed) {
    send(connection.ws, { type: 'error', reason: 'name required' })
    return
  }
  connection.name = trimmed
  const result = enqueue(queue, {
    id: connection.id,
    name: trimmed,
    userId: connection.userId ?? undefined,
  })
  queue = result.queue
  if (!result.pair) {
    send(connection.ws, { type: 'queued' })
    if (BOT_FILL_ENABLED) scheduleBotFill(connection)
    return
  }

  const [x, y] = result.pair
  // A real opponent turned up first — whoever was counting down to a bot no
  // longer needs one.
  clearBotFill(x.id)
  clearBotFill(y.id)
  startMatch(connectionsById.get(x.id)!, connectionsById.get(y.id)!, Math.random() < 0.5)
}

function handleKickResult(connection: Connection, scored: boolean) {
  const entry = connection.roomId ? rooms.get(connection.roomId) : undefined
  if (!entry) return
  const slot = slotOf(entry, connection)
  if (isMatchOver(entry.room.shootout) || activeSlot(entry.room.shootout) !== slot) return
  resolveKick(connection.roomId!, entry, slot, scored)
}

function handleRematchVote(connection: Connection) {
  const entry = connection.roomId ? rooms.get(connection.roomId) : undefined
  if (!entry || !isMatchOver(entry.room.shootout)) return
  const slot = slotOf(entry, connection)
  const { room, outcome } = voteRematch(entry.room, slot)
  entry.room = room
  if (outcome === 'waiting') {
    send(entry.connections.a.ws, { type: 'rematchVotes', count: 1 })
    send(entry.connections.b.ws, { type: 'rematchVotes', count: 1 })
    return
  }
  // Fresh shootout state means a fresh match to award — let it settle again.
  entry.settled = false
  const { questions, refs } = questionsForRoom(entry.connections.a, entry.connections.b)
  send(entry.connections.a.ws, {
    type: 'rematchStart',
    youGoFirst: true,
    questions,
    questionRefs: refs,
  })
  send(entry.connections.b.ws, {
    type: 'rematchStart',
    youGoFirst: false,
    questions,
    questionRefs: refs,
  })
  armKickTimer(connection.roomId!, entry)
}

// --- bot fill (quick match with nobody else queueing) ---
//
// A bot is a `Connection` like any other, minus the socket: it goes through
// startMatch, occupies a room slot, and takes its kicks via the same
// resolveKick the real player's `kickResult` uses. Nothing in the match rules,
// the awards, or the client knows the difference. The only synthetic part is
// the `ws` stub below, which turns "the server sent this player a message"
// into "the bot decides what to do next".

/** Cancel a waiting player's countdown to being given a bot. */
function clearBotFill(connectionId: string) {
  const timer = botFillTimers.get(connectionId)
  if (timer) {
    clearTimeout(timer)
    botFillTimers.delete(connectionId)
  }
}

function scheduleBotFill(connection: Connection) {
  clearBotFill(connection.id)
  botFillTimers.set(
    connection.id,
    setTimeout(() => {
      botFillTimers.delete(connection.id)
      fillWithBot(connection)
    }, BOT_QUEUE_TIMEOUT_MS),
  )
}

/** The wait ran out: pair the still-queueing player with a fresh bot. */
function fillWithBot(connection: Connection) {
  // They may have been paired, cancelled, or dropped while the timer ran.
  if (connection.roomId || connectionsById.get(connection.id) !== connection) return
  if (!queue.waiting.some((player) => player.id === connection.id)) return
  queue = dequeue(queue, connection.id)
  const bot = spawnBot()
  console.log(`[bot] no opponent for ${connection.id} — filling with "${bot.name}"`)
  startMatch(connection, bot, Math.random() < 0.5)
}

function spawnBot(): Connection {
  const profile = createBotProfile()
  const bot: Connection = {
    id: randomUUID(),
    name: profile.name,
    // No real socket: everything the server "sends" the bot is fed straight
    // back into its own handler. Stringify/parse keeps this identical to what
    // a real client would have received off the wire.
    ws: {
      readyState: WebSocket.OPEN,
      send: (data: string) => handleBotMessage(bot, JSON.parse(data) as ServerMessage),
    } as unknown as WebSocket,
    roomId: null,
    // Anonymous by construction: no userId means no coin award, no match
    // history row, and no presence entry for the bot.
    userId: null,
    username: null,
    gkSkin: profile.gkSkin,
    profileReady: Promise.resolve(),
    // The bot just kicks; it never renders a question, so it never blocks them.
    supportsPictures: true,
    supportsCrests: true,
    supportsKickCount: true,
    presenceWatch: null,
    isAlive: true,
  }
  bots.set(bot.id, { profile, timer: null })
  // startMatch resolves room slots through this map, so the bot has to be in it.
  connectionsById.set(bot.id, bot)
  return bot
}

function disposeBot(bot: Connection) {
  const runtime = bots.get(bot.id)
  if (!runtime) return
  if (runtime.timer) clearTimeout(runtime.timer)
  bots.delete(bot.id)
  connectionsById.delete(bot.id)
  bot.roomId = null
}

function handleBotMessage(bot: Connection, message: ServerMessage) {
  switch (message.type) {
    // Opening kicks wait out the player's countdown: until it ends their
    // client isn't listening, and a kick it misses freezes the match.
    case 'matched':
      if (message.youGoFirst) scheduleBotKick(bot, OPENING_KICK_DELAY_MS)
      return
    case 'rematchStart':
      if (message.youGoFirst) scheduleBotKick(bot, REMATCH_OPENING_KICK_DELAY_MS)
      return
    case 'kickResolved':
      // The opponent's kick just landed, so the next one is the bot's.
      if (message.by === 'opponent') scheduleBotKick(bot)
      return
    case 'rematchVotes':
      // The player wants another match; bots always take it.
      scheduleBotAction(bot, botRematchDelayMs(), () => handleRematchVote(bot))
      return
    case 'opponentLeft':
      disposeBot(bot)
      return
    default:
      return
  }
}

/** Queue the bot's single pending action, replacing any earlier one. */
function scheduleBotAction(bot: Connection, delayMs: number, act: () => void) {
  const runtime = bots.get(bot.id)
  if (!runtime) return
  if (runtime.timer) clearTimeout(runtime.timer)
  runtime.timer = setTimeout(() => {
    runtime.timer = null
    // Re-check against live room state rather than trusting the message that
    // triggered this: the match can end or be torn down mid-delay.
    if (!bots.has(bot.id)) return
    act()
  }, delayMs)
}

function scheduleBotKick(bot: Connection, extraDelayMs = 0) {
  const runtime = bots.get(bot.id)
  if (!runtime) return
  scheduleBotAction(bot, extraDelayMs + botKickDelayMs(), () => {
    const entry = bot.roomId ? rooms.get(bot.roomId) : undefined
    if (!entry) return
    const slot = slotOf(entry, bot)
    if (isMatchOver(entry.room.shootout) || activeSlot(entry.room.shootout) !== slot) return
    resolveKick(bot.roomId!, entry, slot, botScores(runtime.profile))
  })
}

// --- presence (authed connections grouped by userId) ---

function addPresence(connection: Connection) {
  if (!connection.userId) return
  let set = connectionsByUser.get(connection.userId)
  if (!set) {
    set = new Set()
    connectionsByUser.set(connection.userId, set)
    // first connection for this user — they just came online
    broadcastPresence(connection.userId, true)
  }
  set.add(connection)
}

function removePresence(connection: Connection) {
  if (!connection.userId) return
  const set = connectionsByUser.get(connection.userId)
  if (!set) return
  set.delete(connection)
  if (set.size === 0) {
    connectionsByUser.delete(connection.userId)
    // last connection gone — they're fully offline
    broadcastPresence(connection.userId, false)
  }
}

/** Push an online/offline transition to every connection watching this user. */
function broadcastPresence(userId: string, online: boolean) {
  for (const connection of connectionsById.values()) {
    if (connection.presenceWatch?.has(userId)) {
      send(connection.ws, { type: 'presenceChanged', userId, online })
    }
  }
}

/** Replace the connection's watch list and answer with who's online right now.
 * Like notifyFriends this trusts the client's ids (they're the caller's own
 * friends); it only ever reveals online-ness, and the list is capped so one
 * message can't register an unbounded watch set. */
function handleWatchPresence(connection: Connection, userIds: string[]) {
  if (!connection.userId || !Array.isArray(userIds)) return
  const ids = userIds.filter((id): id is string => typeof id === 'string').slice(0, 100)
  connection.presenceWatch = new Set(ids)
  send(connection.ws, {
    type: 'presenceSnapshot',
    online: ids.filter((id) => connectionsByUser.has(id)),
  })
}

// --- friend challenges ---

function clearChallengeTimer(id: string) {
  const timer = challengeTimers.get(id)
  if (timer) {
    clearTimeout(timer)
    challengeTimers.delete(id)
  }
}

/** No answer within CHALLENGE_TIMEOUT_MS: drop the invite and tell both sides. */
function expireChallenge(id: string) {
  challengeTimers.delete(id)
  const challenge = challenges.remove(id)
  if (!challenge) return
  const challenger = connectionsById.get(challenge.challengerConnId)
  if (challenger) send(challenger.ws, { type: 'challengeFailed', reason: 'expired' })
  const target = connectionsById.get(challenge.targetConnId)
  if (target) send(target.ws, { type: 'challengeCanceled', challengeId: id })
}

/** A player challenges a friend by userId. Requires an authed challenger and a
 * friend who is online and not already in a match. */
async function handleChallenge(connection: Connection, targetUserId: string) {
  if (!connection.userId || connection.roomId || targetUserId === connection.userId) return
  // Username (== display name for challenges) is fetched at handshake; wait for
  // it so the invite carries a real name, not a blank.
  await connection.profileReady

  // Only one outstanding outgoing challenge at a time — replace any prior one,
  // telling its target the invite is gone.
  const existing = challenges.outgoingFor(connection.id)
  if (existing) {
    challenges.remove(existing.id)
    clearChallengeTimer(existing.id)
    const oldTarget = connectionsById.get(existing.targetConnId)
    if (oldTarget) send(oldTarget.ws, { type: 'challengeCanceled', challengeId: existing.id })
  }

  const candidates = connectionsByUser.get(targetUserId)
  if (!candidates || candidates.size === 0) {
    send(connection.ws, { type: 'challengeFailed', reason: 'offline' })
    return
  }
  const target = [...candidates].find((c) => !c.roomId)
  if (!target) {
    send(connection.ws, { type: 'challengeFailed', reason: 'busy' })
    return
  }

  const id = randomUUID()
  challenges.add({
    id,
    challengerConnId: connection.id,
    targetConnId: target.id,
    createdAt: Date.now(),
  })
  challengeTimers.set(id, setTimeout(() => expireChallenge(id), CHALLENGE_TIMEOUT_MS))
  send(connection.ws, { type: 'challengeSent', challengeId: id })
  send(target.ws, {
    type: 'challengeReceived',
    challengeId: id,
    fromUserId: connection.userId,
    fromName: connection.name || 'A friend',
  })
}

async function handleChallengeAccept(connection: Connection, challengeId: string) {
  const challenge = challenges.get(challengeId)
  if (!challenge || challenge.targetConnId !== connection.id) return
  challenges.remove(challengeId)
  clearChallengeTimer(challengeId)
  if (connection.roomId) return
  const challenger = connectionsById.get(challenge.challengerConnId)
  if (!challenger || challenger.roomId) {
    // Challenger disconnected or got into another match while we deliberated.
    send(connection.ws, { type: 'challengeCanceled', challengeId })
    return
  }
  // The target never goes through handleQueue, so their profile (name + gkSkin)
  // may still be in flight from the handshake — settle it before matching.
  await connection.profileReady
  if (connection.roomId || !connectionsById.has(challenger.id) || challenger.roomId) {
    // Either side got claimed while the profile settled.
    send(connection.ws, { type: 'challengeCanceled', challengeId })
    return
  }
  startMatch(challenger, connection, Math.random() < 0.5)
}

function handleChallengeDecline(connection: Connection, challengeId: string) {
  const challenge = challenges.get(challengeId)
  if (!challenge || challenge.targetConnId !== connection.id) return
  challenges.remove(challengeId)
  clearChallengeTimer(challengeId)
  const challenger = connectionsById.get(challenge.challengerConnId)
  if (challenger) send(challenger.ws, { type: 'challengeFailed', reason: 'declined' })
}

/** The challenger withdraws before the target answers. */
function handleChallengeCancel(connection: Connection, challengeId: string) {
  const challenge = challenges.get(challengeId)
  if (!challenge || challenge.challengerConnId !== connection.id) return
  challenges.remove(challengeId)
  clearChallengeTimer(challengeId)
  const target = connectionsById.get(challenge.targetConnId)
  if (target) send(target.ws, { type: 'challengeCanceled', challengeId })
}

/** Relay a "your friends changed" nudge to the named users' live connections
 * (all but the sender), so their client re-fetches and the request badge
 * updates instantly. The nudge only triggers a read the target is already
 * entitled to (their own friends, via RLS), so it can't leak anything; capped
 * to keep a single message from fanning out unboundedly. */
function handleNotifyFriends(connection: Connection, userIds: string[]) {
  if (!connection.userId || !Array.isArray(userIds)) return
  for (const userId of userIds.slice(0, 20)) {
    const set = connectionsByUser.get(userId)
    if (!set) continue
    for (const target of set) {
      if (target !== connection) send(target.ws, { type: 'friendsChanged' })
    }
  }
}

/** Drop every challenge a disconnecting connection was part of, notifying the
 * still-connected other side. */
function cleanUpChallenges(connection: Connection) {
  for (const challenge of challenges.removeInvolving(connection.id)) {
    clearChallengeTimer(challenge.id)
    const isChallenger = challenge.challengerConnId === connection.id
    const otherId = isChallenger ? challenge.targetConnId : challenge.challengerConnId
    const other = connectionsById.get(otherId)
    if (!other) continue
    if (isChallenger) {
      // the target loses an invite that's no longer answerable
      send(other.ws, { type: 'challengeCanceled', challengeId: challenge.id })
    } else {
      // the challenger's target vanished
      send(other.ws, { type: 'challengeFailed', reason: 'gone' })
    }
  }
}

function handleMessage(connection: Connection, message: ClientMessage) {
  switch (message.type) {
    case 'queue':
      void handleQueue(connection, message.name)
      return
    case 'cancel':
      queue = dequeue(queue, connection.id)
      clearBotFill(connection.id)
      return
    case 'kickResult':
      handleKickResult(connection, message.scored)
      return
    case 'rematchVote':
      handleRematchVote(connection)
      return
    case 'leave': {
      if (!connection.roomId) return
      const entry = rooms.get(connection.roomId)
      if (entry) handleLeave(connection.roomId, entry, connection)
      return
    }
    case 'challenge':
      void handleChallenge(connection, message.targetUserId)
      return
    case 'challengeAccept':
      void handleChallengeAccept(connection, message.challengeId)
      return
    case 'challengeDecline':
      handleChallengeDecline(connection, message.challengeId)
      return
    case 'challengeCancel':
      handleChallengeCancel(connection, message.challengeId)
      return
    case 'notifyFriends':
      handleNotifyFriends(connection, message.userIds)
      return
    case 'watchPresence':
      handleWatchPresence(connection, message.userIds)
      return
  }
}

// Hosts (Render etc.) health-check with plain HTTP, which a bare ws server
// rejects — so the socket server rides on a minimal http server instead.
const httpServer = createServer((req, res) => {
  if (req.url === '/healthz') {
    // `coinAwards: false` in prod means the Supabase env vars are missing on
    // the host — the #1 silent cause of "won but got no coins".
    res.writeHead(200, { 'content-type': 'application/json' }).end(
      JSON.stringify({
        ok: true,
        coinAwards: Boolean(SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY),
      }),
    )
    return
  }
  res.writeHead(426, { 'content-type': 'text/plain' }).end('upgrade required')
})

const wss = new WebSocketServer({
  server: httpServer,
  verifyClient: (info, done) => {
    const originAllowed = !info.origin || ALLOWED_ORIGINS.includes(info.origin)
    if (!originAllowed) {
      done(false)
      return
    }
    const token = new URL(info.req.url ?? '', 'http://localhost').searchParams.get('token')
    if (!token || !jwtVerifier) {
      // No token (anonymous) or no Supabase configured (dev without env
      // vars): still allow the connection through as anonymous.
      if (token && !jwtVerifier) {
        console.log('[auth] client sent a token but SUPABASE_URL is unset — treating as anonymous')
      }
      done(true)
      return
    }
    jwtVerifier(token)
      .then((result) => {
        if (!result) {
          console.log('[auth] token failed verification (bad signature / expired / no sub) — anonymous')
        }
        pendingAuth.set(info.req, result)
        done(true)
      })
      .catch(() => {
        // A stale/invalid token must degrade to anonymous, never block the handshake.
        console.log('[auth] token verification threw (JWKS unreachable?) — anonymous')
        done(true)
      })
  },
})

wss.on('connection', (ws, req) => {
  const auth = pendingAuth.get(req) ?? null
  pendingAuth.delete(req)

  const connection: Connection = {
    id: randomUUID(),
    name: '',
    ws,
    roomId: null,
    userId: auth?.userId ?? null,
    username: null,
    gkSkin: null,
    profileReady: Promise.resolve(),
    supportsPictures: new URL(req.url ?? '', 'http://localhost').searchParams.get('pictures') === '1',
    supportsCrests: new URL(req.url ?? '', 'http://localhost').searchParams.get('crests') === '1',
    supportsKickCount: new URL(req.url ?? '', 'http://localhost').searchParams.get('kicks') === '1',
    presenceWatch: null,
    isAlive: true,
  }
  console.log(
    `[auth] connection ${connection.id} ${connection.userId ? `authed as ${connection.userId}` : 'anonymous'}`,
  )
  if (connection.userId) {
    connection.profileReady = fetchProfile(connection.userId).then((profile) => {
      connection.username = profile?.username ?? null
      connection.gkSkin = profile?.gkSkin ?? null
      // Default display name for challenge matches (quick-match overrides it in
      // handleQueue). Lets an invite carry a real name without queueing first.
      if (profile?.username) connection.name = profile.username
    })
  }
  connectionsByWs.set(ws, connection)
  connectionsById.set(connection.id, connection)
  addPresence(connection)

  // Browsers answer pings automatically — no client code involved.
  ws.on('pong', () => {
    connection.isAlive = true
  })

  ws.on('message', (data) => {
    let message: ClientMessage
    try {
      message = JSON.parse(data.toString())
    } catch {
      return
    }
    handleMessage(connection, message)
  })

  ws.on('close', () => {
    connectionsByWs.delete(ws)
    connectionsById.delete(connection.id)
    removePresence(connection)
    cleanUpChallenges(connection)
    queue = dequeue(queue, connection.id)
    clearBotFill(connection.id)
    const entry = connection.roomId ? rooms.get(connection.roomId) : undefined
    if (entry) handleLeave(connection.roomId!, entry, connection)
  })
})

// Sweep for dead peers: anyone who hasn't ponged since the last tick gets
// terminated, which fires their 'close' handler — presence broadcast, room
// forfeit, and challenge cleanup all follow the normal disconnect path.
const heartbeatTimer = setInterval(() => {
  for (const [ws, connection] of connectionsByWs) {
    if (!connection.isAlive) {
      console.log(`[heartbeat] terminating unresponsive connection ${connection.id}`)
      ws.terminate()
      continue
    }
    connection.isAlive = false
    ws.ping()
  }
}, HEARTBEAT_INTERVAL_MS)

wss.on('close', () => clearInterval(heartbeatTimer))

httpServer.listen(PORT, () => {
  console.log(`Multiplayer WS server listening on ws://localhost:${PORT}`)
})
