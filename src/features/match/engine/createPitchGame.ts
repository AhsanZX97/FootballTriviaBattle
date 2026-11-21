import Phaser from 'phaser'
import type { PitchCallbacks, PitchGame, PitchState } from './contracts'
import { PITCH_BANDS, pitchLayout, resolvePitchArt, type Sheet } from './pitchArt'
import {
  BALL_START, FEEDBACK_MS, KICK_MS, PENALTY_SPOT, STRIKER_SPOT, ShotTimeline, impactTime, shotPose, strikerKickFrame, strikerRunPose,
  type KeeperReaction,
} from './shotTimeline'
import backgroundSrc from '../../../assets/bg.jpg'
import strikerSrc from '../../../assets/striker-idle-strip.png'
import strikerShootSrc from '../../../assets/striker-shoot-strip.png'
import strikerShootFrames from '../../../assets/striker-shoot-strip.json'
import ronaldoSrc from '../../../assets/ronaldo-idle-strip.png'
import ronaldoShootSrc from '../../../assets/ronaldo-shoot-strip.png'
import neymarSrc from '../../../assets/neymar-idle-strip.png'
import neymarShootSrc from '../../../assets/neymar-shoot-strip.png'
import mbappeSrc from '../../../assets/mbappe-idle-strip.png'
import mbappeShootSrc from '../../../assets/mbappe-shoot-strip.png'
import opponentSrc from '../../../assets/opponent-idle-strip.png'
import opponentShootSrc from '../../../assets/opponent-shoot-strip.png'

const strikerSheet: Sheet = { src: strikerSrc, columns: 4, rows: 1 }
const strikerShootSheet: Sheet = { src: strikerShootSrc, columns: 6, rows: 1, frames: strikerShootFrames.frames }
// The opponent's kit is a recolour on the identical grid, so it shares the frame data.
const opponentSheet: Sheet = { src: opponentSrc, columns: 4, rows: 1 }
const opponentShootSheet: Sheet = { src: opponentShootSrc, columns: 6, rows: 1, frames: strikerShootFrames.frames }
/** Nine cells of 188px, played at the source GIF's 180ms per frame. */
const ronaldoSheet: Sheet = { src: ronaldoSrc, columns: 9, rows: 1 }
const RONALDO_IDLE_MS = 180
/** Neymar's idle: nine 188px cells at the source GIF's 220ms. His kick strip is cell-for-cell the default striker's. */
const neymarSheet: Sheet = { src: neymarSrc, columns: 9, rows: 1 }
const neymarShootSheet: Sheet = { src: neymarShootSrc, columns: 6, rows: 1, frames: strikerShootFrames.frames }
const NEYMAR_IDLE_MS = 220
/** Mbappé's idle: eight 188px cells at the source GIF's 180ms. His kick strip is laid out cell-for-cell like the default striker's, so it shares the frame data. */
const mbappeSheet: Sheet = { src: mbappeSrc, columns: 8, rows: 1 }
const mbappeShootSheet: Sheet = { src: mbappeShootSrc, columns: 6, rows: 1, frames: strikerShootFrames.frames }
const MBAPPE_IDLE_MS = 180
// His kick strip is laid out cell-for-cell like the default striker's, so it shares the frame data.
const ronaldoShootSheet: Sheet = { src: ronaldoShootSrc, columns: 6, rows: 1, frames: strikerShootFrames.frames }
/** The kick cells leave room below the feet for the follow-through step. */
const SHOOT_FEET = 0.9388
/** Idle cell aspect (485 tall / 187.5 wide): passing this as the body
 * height keeps the striker the same on-screen size as the idle pose at scale 1. */
const IDLE_BODY_HEIGHT_SCALE = 485 / 187.5

/** Phaser owns the display list and clock; React supplies match snapshots only.
 * The scoring rules remain shared with the authoritative multiplayer server. */
export function createPitchGame(parent: HTMLElement, initial: PitchState, callbacks: PitchCallbacks): PitchGame {
  let state = initial
  let disposed = false
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
  // Phaser 3 sizes the canvas in CSS pixels; draw at device pixels and zoom back
  // down, otherwise a 3x phone stretches every frame. Capped for fill-rate.
  const pixelRatio = Math.min(3, Math.max(1, window.devicePixelRatio || 1))
  const deviceSize = () => [
    Math.round((parent.clientWidth || 844) * pixelRatio), Math.round((parent.clientHeight || 390) * pixelRatio),
  ] as const
  const sheets = new Map<string, Sheet>()
  const stock = resolvePitchArt({ stage: 'shoot' })
  for (const art of [stock, resolvePitchArt({ ...initial, stage: 'shoot' }), resolvePitchArt({ ...initial, stage: 'keep' })]) {
    for (const sheet of [art.idle, art.dive, art.ball, art.spin]) sheets.set(sheet.src, sheet)
  }
  for (const sheet of [strikerSheet, strikerShootSheet, opponentSheet, opponentShootSheet, ronaldoSheet, ronaldoShootSheet, neymarSheet, neymarShootSheet, mbappeSheet, mbappeShootSheet]) sheets.set(sheet.src, sheet)

  class MatchPitch extends Phaser.Scene {
    private pitch!: Phaser.GameObjects.Image
    private keeper!: Phaser.GameObjects.Sprite
    private ball!: Phaser.GameObjects.Sprite
    private striker!: Phaser.GameObjects.Sprite
    private label!: Phaser.GameObjects.Text
    private shade!: Phaser.GameObjects.Rectangle
    private fills: Phaser.GameObjects.Image[] = []
    private shot: ShotTimeline | null = null
    private reaction: KeeperReaction = 'wrong-way'
    private mirror = false
    private idleElapsed = 0
    private ready = false

    constructor() { super('match-pitch') }

    preload() {
      this.load.on('loaderror', () => { if (!disposed) callbacks.onError() })
      this.load.image('pitch', backgroundSrc)
      for (const sheet of sheets.values()) this.load.image(sheet.src, sheet.src)
    }

    create() {
      if (disposed) return
      // The authored grids include fractional cell widths. Slice from the actual
      // dimensions rather than rounding each frame and drifting across the sheet.
      for (const sheet of sheets.values()) {
        if (!this.textures.exists(sheet.src)) continue
        const texture = this.textures.get(sheet.src)
        // Actor art is painted at high resolution and shrunk on screen; nearest
        // sampling turns that into stair-stepped edges. The stadium stays pixelated.
        texture.setFilter(Phaser.Textures.FilterMode.LINEAR)
        const source = texture.getSourceImage()
        const width = source.width / sheet.columns
        const height = source.height / sheet.rows
        const frames = sheet.frames ?? []
        for (let frame = 0; frame < (frames.length || sheet.columns * sheet.rows); frame++) {
          const rect = frames[frame]
          texture.add(frame, 0, rect ? rect.x : (frame % sheet.columns) * width,
            rect ? rect.y : Math.floor(frame / sheet.columns) * height, rect ? rect.w : width, rect ? rect.h : height)
        }
      }
      const pitchTexture = this.textures.get('pitch')
      for (const [name, band] of Object.entries(PITCH_BANDS)) pitchTexture.add(name, 0, band.x, band.y, band.width, band.height)
      // Adding frames makes the first one the texture's default, so ask for the whole image.
      this.pitch = this.add.image(0, 0, 'pitch', '__BASE').setOrigin(0)
      this.keeper = this.add.sprite(0, 0, stock.idle.src, 0).setOrigin(0.5, 1)
      this.ball = this.add.sprite(0, 0, stock.ball.src, 0)
      // Created after the ball so the taker, nearer the camera, draws over it.
      this.striker = this.add.sprite(0, 0, strikerSheet.src, 0).setOrigin(0.5, 1)
      this.label = this.add.text(0, 0, '', {
        fontFamily: '"Press Start 2P", monospace', fontSize: `${16 * pixelRatio}px`,
        color: '#ffcf1a', stroke: '#0a0a0a', strokeThickness: 4 * pixelRatio, align: 'center',
      }).setOrigin(0.5).setDepth(2)
      this.shade = this.add.rectangle(0, 0, 1, 1, 0x020a06, 0.72).setOrigin(0).setDepth(3)
      this.ready = true
      this.startShot()
      this.paint()
      callbacks.onReady()
    }

    startShot() {
      this.shot = state.feedback ? new ShotTimeline(state.feedback) : null
      const reactions: KeeperReaction[] = ['wrong-way', 'frozen', 'late']
      this.reaction = state.reaction ?? reactions[Math.floor(Math.random() * reactions.length)]
      this.mirror = state.mirror ?? Math.random() < 0.5
    }

    receive(next: PitchState) {
      const newShot = next.feedback !== state.feedback
      state = next
      if (!this.ready || disposed) return
      if (newShot) this.startShot()
      this.paint()
    }

    update(_time: number, delta: number) {
      if (!this.ready || disposed) return
      this.idleElapsed += delta
      const outcome = state.feedback
      const events = this.shot?.advance(delta) ?? []
      this.paint()
      // Paint impact before notifying React; completion may unmount this scene.
      for (const event of events) {
        if (!disposed && outcome) callbacks.onEvent(event, outcome)
      }
    }

    private actor(sprite: Phaser.GameObjects.Sprite, sheet: Sheet, fallback: Sheet, frame: number, width: number) {
      const selected = this.textures.exists(sheet.src) ? sheet : fallback
      if (!this.textures.exists(selected.src)) { sprite.setVisible(false); return }
      const source = this.textures.get(selected.src).getSourceImage()
      const index = frame % (selected.frames?.length ?? selected.columns * selected.rows)
      const rect = selected.frames?.[index]
      sprite.setVisible(true).setTexture(selected.src, index)
      if (rect) {
        // Per-frame content rect: keep the body height at `width` and size
        // the width to the content's natural aspect, so the character doesn't
        // jump when the strip switches from idle (narrow) to kick (wide).
        sprite.setDisplaySize(width * rect.w / rect.h, width)
      } else {
        sprite.setDisplaySize(width, width * (source.height / selected.rows) / (source.width / selected.columns))
      }
    }

    private paint() {
      const { width, height } = this.scale
      const layout = pitchLayout(width, height)
      const art = resolvePitchArt(state)
      const elapsed = this.shot?.elapsed ?? 0
      const visualTime = reducedMotion && state.feedback ? FEEDBACK_MS : elapsed
      const ballStart = state.striker ? PENALTY_SPOT : BALL_START
      const pose = state.feedback ? shotPose(state.feedback, visualTime, this.reaction, this.mirror, ballStart) : null
      const ball = pose?.ball ?? ballStart
      const keeper = pose?.keeper ?? { x: 0.5, y: 0.51 }
      const position = (point: { x: number; y: number }) => [
        Math.round(layout.x + point.x * layout.width), Math.round(layout.y + point.y * layout.height),
      ] as const
      this.pitch.setPosition(layout.x, layout.y).setDisplaySize(layout.width, layout.height)
      this.paintFills(layout)
      const diving = pose?.diving ?? false
      const keeperSheet = diving ? art.dive : art.idle
      const keeperFrame = diving
        ? Math.min(keeperSheet.columns - 1, Math.floor((pose?.diveElapsed ?? 0) / 120))
        : reducedMotion ? 0 : Math.floor(this.idleElapsed / 130)
      this.actor(this.keeper, keeperSheet, diving ? stock.dive : stock.idle, keeperFrame, layout.width * 0.049 * (diving ? art.diveScale : 1))
      this.keeper.setPosition(...position(keeper)).setFlipX(diving && !!pose?.flipKeeper)
      const spinning = !!state.feedback && visualTime >= KICK_MS
      const ballFrame = reducedMotion ? 0 : Math.floor(Math.min(Math.max(0, elapsed - KICK_MS), state.feedback ? impactTime(state.feedback) - KICK_MS : 0) / 50) % 4
      this.actor(this.ball, spinning ? art.spin : art.ball, spinning ? stock.spin : stock.ball, ballFrame,
        layout.width * 0.049 * 0.45 * (spinning ? art.spinScale : 1) * (pose?.ballScale ?? 1))
      this.ball.setPosition(...position(ball)).setFlipX(pose?.flipBall ?? false)
      if (state.striker) {
        // When we are defending, the opponent is the one taking the kick: his kit, same moves.
        const ronaldo = state.strikerSkin === 'ronaldo' && state.stage !== 'keep'
        const neymar = state.strikerSkin === 'neymar' && state.stage !== 'keep'
        const mbappe = state.strikerSkin === 'mbappe' && state.stage !== 'keep'
        const [idleSheet, shootSheet] = state.stage === 'keep'
          ? [opponentSheet, opponentShootSheet]
          : mbappe ? [mbappeSheet, mbappeShootSheet] : neymar ? [neymarSheet, neymarShootSheet] : ronaldo ? [ronaldoSheet, ronaldoShootSheet] : [strikerSheet, strikerShootSheet]
        const kicking = !!state.feedback && this.textures.exists(shootSheet.src)
        const idleWidth = layout.width * 0.043
        if (kicking) {
          const bodyHeight = idleWidth * IDLE_BODY_HEIGHT_SCALE
          const run = strikerRunPose(visualTime)
          this.actor(this.striker, shootSheet, idleSheet, strikerKickFrame(visualTime), bodyHeight * run.scale)
          // The kick cells leave room below the feet for the follow-through step.
          this.striker.setOrigin(0.5, SHOOT_FEET)
            .setPosition(...position({ x: run.x, y: run.y }))
            .setFlipX(false)
        } else {
          const strikerFrame = reducedMotion ? 0 : Math.floor(this.idleElapsed / (mbappe ? MBAPPE_IDLE_MS : neymar ? NEYMAR_IDLE_MS : ronaldo ? RONALDO_IDLE_MS : 250))
          this.actor(this.striker, idleSheet, idleSheet, strikerFrame, idleWidth)
          this.striker.setOrigin(0.5, 1).setPosition(...position(STRIKER_SPOT))
        }
      } else {
        this.striker.setVisible(false)
      }
      this.label.setText(state.label ?? '').setPosition(width / 2, layout.y + layout.height * 0.61)
        .setFontSize(Math.max(10 * pixelRatio, Math.min(24 * pixelRatio, width / Math.max(26, (state.label?.length ?? 0) + 4))))
        .setVisible(!!state.feedback && visualTime >= impactTime(state.feedback))
      this.shade.setDisplaySize(width, height).setVisible(state.dimmed)
      // Question UI stays accessible above the canvas; actors keep idling behind it.
    }

    /** Extend the stadium past its edges when a tall phone outgrows the 16:9 art. */
    private paintFills(layout: ReturnType<typeof pitchLayout>) {
      const { width, height } = this.scale
      const scale = layout.width / this.textures.get('pitch').getSourceImage().width
      let used = 0
      const tile = (frame: keyof typeof PITCH_BANDS, x: number, y: number) => {
        const band = PITCH_BANDS[frame]
        // The crowd replaces the art's roof strip; grass only ever sits below the actors.
        const image = this.fills[used++] ??= this.add.image(0, 0, 'pitch', frame).setOrigin(0)
        // Overlap by a pixel so rounding never opens a seam between tiles.
        image.setTexture('pitch', frame).setDepth(frame === 'crowd' ? 1 : -1).setVisible(true)
          .setPosition(Math.floor(x), Math.floor(y))
          .setDisplaySize(Math.ceil(band.width * scale) + 1, Math.ceil(band.height * scale) + 1)
      }
      const crowd = PITCH_BANDS.crowd.height * scale
      for (let y = layout.y + PITCH_BANDS.crowd.y * scale - crowd; y + crowd > 0; y -= crowd) tile('crowd', layout.x, y)
      const grass = PITCH_BANDS.grass
      const [grassWidth, grassHeight] = [grass.width * scale, grass.height * scale]
      const left = layout.x + grass.x * scale
      const startX = left - Math.ceil(left / grassWidth) * grassWidth
      for (let y = layout.y + layout.height; y < height; y += grassHeight) {
        for (let x = startX; x < width; x += grassWidth) tile('grass', x, y)
      }
      for (let index = used; index < this.fills.length; index++) this.fills[index].setVisible(false)
    }
  }

  const scene = new MatchPitch()
  const game = new Phaser.Game({
    type: Phaser.AUTO, parent, backgroundColor: '#163e25',
    pixelArt: true, roundPixels: true, antialias: false,
    audio: { noAudio: true }, input: { mouse: false, touch: false, keyboard: false },
    scale: { mode: Phaser.Scale.NONE, width: deviceSize()[0], height: deviceSize()[1], zoom: 1 / pixelRatio },
    scene: [scene], banner: false,
  })
  const resizer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => {
    if (!disposed) game.scale.resize(...deviceSize())
  })
  resizer?.observe(parent)
  return {
    update: (next) => scene.receive(next),
    destroy: () => {
      if (disposed) return
      disposed = true
      resizer?.disconnect()
      game.destroy(true)
    },
  }
}
