// BIPLANES: a 2-player peer-to-peer dogfight. One phone hosts (runs the game), the other joins by QR/link.
import '@fontsource/press-start-2p/latin-400.css'
import QRCode from 'qrcode'
import type { ClientMsg, Phase, PlaneView, ServerEvent, Side, Snapshot } from '../shared/protocol'
import { clonePlane, spawnPoint, stepPlane } from '../shared/physics'
import { SIDE_COLORS } from './art'
import { Sfx } from './audio'
import { Fx } from './fx'
import { Controls } from './input'
import { Net } from './net'
import { isHost, roomCode } from './room'
import { Renderer, type ViewState } from './render'

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T

const ID_KEY = 'biplanes.id'
function deviceId() {
  let id = localStorage.getItem(ID_KEY)
  if (!id || !/^[\w-]{6,40}$/.test(id)) {
    const b = crypto.getRandomValues(new Uint8Array(14))
    id = 'd-' + Array.from(b, (x) => (x % 36).toString(36)).join('')
    localStorage.setItem(ID_KEY, id)
  }
  return id
}

const localSide: Side = isHost ? 0 : 1
const canvas = $<HTMLCanvasElement>('game')
const renderer = new Renderer(canvas)
const fx = new Fx()
const sfx = new Sfx()
const controls = new Controls()

const panels = {
  lobby: $<HTMLDivElement>('panel-lobby'),
  connect: $<HTMLDivElement>('panel-connect'),
  result: $<HTMLDivElement>('panel-result'),
  pause: $<HTMLDivElement>('panel-pause'),
}
const qr = $<HTMLCanvasElement>('qr')
const qr2 = $<HTMLCanvasElement>('qr2')
const shareBtn = $<HTMLButtonElement>('share')
const rematchBtn = $<HTMLButtonElement>('rematch')
const muteBtn = $<HTMLButtonElement>('mute')
const joinStatus = $<HTMLDivElement>('join-status')
const joinHint = $<HTMLDivElement>('join-hint')
const resultTitle = $<HTMLDivElement>('result-title')
const resultScore = $<HTMLDivElement>('result-score')
const resultNote = $<HTMLDivElement>('result-note')

for (const el of [$('code'), $('code2'), $('join-code')]) el.textContent = roomCode

// ---- network state ----

let snaps: { s: Snapshot; at: number }[] = []
let latest: Snapshot | null = null
let pred: PlaneView | null = null
let netOnline = false
let everOnline = false
let errMsg = ''
let lastPhase: Phase | null = null
let joinedAt = performance.now()

function onState(s: Snapshot) {
  const at = performance.now()
  snaps.push({ s, at })
  if (snaps.length > 10) snaps.splice(0, snaps.length - 10)
  latest = s
  if (!isHost) {
    everOnline = true
    errMsg = ''
  }

  // local prediction for our own plane
  const own = s.planes[localSide]
  if (s.phase !== 'play' || !own.alive) {
    pred = clonePlane(own)
  } else if (!pred || !pred.alive) {
    pred = clonePlane(own)
  } else {
    const err = Math.hypot(pred.x - own.x, pred.y - own.y)
    if (err > 26) {
      pred = clonePlane(own)
    } else {
      pred.x += (own.x - pred.x) * 0.22
      pred.y += (own.y - pred.y) * 0.22
      pred.vx += (own.vx - pred.vx) * 0.25
      pred.vy += (own.vy - pred.vy) * 0.25
      pred.hp = own.hp
      pred.alive = own.alive
      pred.invuln = own.invuln
      pred.respawn = own.respawn
      pred.fire = own.fire
    }
  }

  if (s.phase !== lastPhase) {
    if (s.phase === 'over' && s.winner !== null) {
      if (s.winner === localSide) sfx.win()
      else sfx.lose()
    }
    lastPhase = s.phase
  }
}

const EV_DELAY = isHost ? 0 : 55

function applyEvent(e: ServerEvent) {
  switch (e.t) {
    case 'shoot': {
      sfx.shoot()
      const dir = latest?.planes[e.side]?.dir ?? (e.side === 0 ? 1 : -1)
      fx.muzzle(e.x, e.y, dir, SIDE_COLORS[e.side].main)
      break
    }
    case 'hit':
      if (e.hp > 0) {
        sfx.hit()
        fx.hit(e.x, e.y)
      }
      break
    case 'boom':
      sfx.boom()
      fx.boom(e.x, e.y)
      break
    case 'spawn':
      sfx.spawn()
      {
        const sp = spawnPoint(e.side)
        fx.spawn(sp.x, sp.y)
      }
      break
    case 'go':
      sfx.go()
      break
    case 'win':
      break
  }
}

const net = new Net({
  state: onState,
  event: (e) => {
    if (EV_DELAY > 0) setTimeout(() => applyEvent(e), EV_DELAY)
    else applyEvent(e)
  },
  err: (msg) => {
    errMsg = msg
  },
  status: (online) => {
    netOnline = online
  },
})
if (!isHost) net.join(deviceId())

// ---- panels / QR ----

let joinUrlCache: string | null = null
async function joinUrl(): Promise<string> {
  if (joinUrlCache) return joinUrlCache
  const local = /^(localhost|127\.0\.0\.1|\[?::1\]?|0\.0\.0\.0)$/.test(location.hostname)
  if (!local) {
    joinUrlCache = `${location.origin}/?r=${roomCode}`
    return joinUrlCache
  }
  try {
    const r = await fetch('/api/lan')
    const j = (await r.json()) as { ips: string[]; port: number }
    if (j.ips[0]) {
      joinUrlCache = `http://${j.ips[0]}:${j.port}/?r=${roomCode}`
      return joinUrlCache
    }
  } catch {}
  joinUrlCache = `${location.origin}/?r=${roomCode}`
  return joinUrlCache
}

function qrSize(pause: boolean) {
  const w = innerWidth
  const h = innerHeight
  const portrait = h > w
  if (pause) return Math.round(Math.max(110, Math.min(w * 0.44, h * 0.26, 170)))
  if (portrait) return Math.round(Math.max(130, Math.min(w * 0.52, h * 0.23, 210)))
  return Math.round(Math.max(110, Math.min(w * 0.4, h * 0.36, 200)))
}

let qrToken = 0
async function drawQR(pause: boolean) {
  const token = ++qrToken
  const url = await joinUrl()
  if (token !== qrToken) return
  const target = pause ? qr2 : qr
  const size = qrSize(pause)
  const dpr = Math.min(2, window.devicePixelRatio || 1)
  try {
    await QRCode.toCanvas(target, url, {
      width: Math.round(size * dpr),
      margin: 1,
      errorCorrectionLevel: 'M',
      color: { dark: '#101018', light: '#fcfcfc' },
    })
  } catch {}
  target.style.width = `${size}px`
  target.style.height = `${size}px`
}

function setText(el: HTMLElement, text: string) {
  if (el.textContent !== text) el.textContent = text
}

let currentPanel: keyof typeof panels | null = null
function showPanel(name: keyof typeof panels | null) {
  if (name === currentPanel) return
  currentPanel = name
  for (const k of Object.keys(panels) as (keyof typeof panels)[]) panels[k].hidden = k !== name
  document.body.classList.toggle('overlay-on', name !== null)
  if (name === 'lobby') drawQR(false)
  else if (name === 'pause') drawQR(true)
}

function updateOverlay(now: number) {
  const s = latest
  let panel: keyof typeof panels | null = null
  if (isHost) {
    if (!s || s.phase === 'wait') panel = 'lobby'
    else if (s.phase === 'over' && s.connected[1]) panel = 'result'
    else if (s.phase === 'over' && !s.connected[1]) panel = 'pause'
    else if (!s.connected[1]) panel = 'pause'
  } else {
    if (!netOnline || !s) panel = 'connect'
    else if (s.phase === 'over') panel = 'result'
    else if (s.phase === 'wait') panel = 'connect'
  }
  showPanel(panel)

  if (panel === 'connect') {
    const full = errMsg === 'ROOM FULL'
    setText(joinStatus, full ? 'ROOM IS FULL' : everOnline ? 'RECONNECTING...' : 'CONNECTING...')
    const slow = !full && !netOnline && now - joinedAt > 6000
    joinHint.hidden = !slow
    if (slow) joinHint.innerHTML = 'CANT REACH HOST.<br>SAME WIFI, THEN REOPEN THE LINK.'
  }

  if (panel === 'result' && s) {
    const win = s.winner === localSide
    setText(resultTitle, win ? 'YOU WIN!' : 'YOU LOSE')
    resultTitle.className = `big ${win ? 'win' : 'lose'}`
    setText(resultScore, `${s.scores[0]} - ${s.scores[1]}`)
    const myReady = s.ready[localSide]
    const otherReady = s.ready[1 - localSide]
    rematchBtn.disabled = myReady || !s.connected[1]
    setText(rematchBtn, myReady ? (isHost ? 'WAITING FOR P2...' : 'WAITING FOR P1...') : otherReady ? 'REMATCH!' : 'REMATCH')
    resultNote.hidden = !(otherReady && !myReady)
    if (otherReady && !myReady) resultNote.textContent = 'P2 IS READY!'
  }
}

// ---- buttons ----

function updateMuteIcon() {
  const m = sfx.muted
  muteBtn.innerHTML = m
    ? `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9v6h4l5 4V5L8 9H4z" fill="currentColor" stroke="none"/><path d="M16 9l5 6M21 9l-5 6"/></svg>`
    : `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9v6h4l5 4V5L8 9H4z" fill="currentColor" stroke="none"/><path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a7.5 7.5 0 0 1 0 11"/></svg>`
  muteBtn.setAttribute('aria-label', m ? 'unmute sound' : 'mute sound')
  muteBtn.setAttribute('aria-pressed', String(m))
}
updateMuteIcon()

muteBtn.addEventListener('click', (e) => {
  e.stopPropagation()
  sfx.unlock()
  sfx.toggleMute()
  updateMuteIcon()
  if (!sfx.muted) sfx.ui()
})

shareBtn.addEventListener('click', async () => {
  sfx.unlock()
  sfx.ui()
  const url = await joinUrl()
  const nav = navigator as Navigator & { share?: (d: { title?: string; text?: string; url?: string }) => Promise<void> }
  if (nav.share) {
    try {
      await nav.share({ title: 'BIPLANES', text: 'Join my dogfight!', url })
      return
    } catch {
      /* cancelled: fall through to copy */
    }
  }
  try {
    await navigator.clipboard.writeText(url)
    shareBtn.textContent = 'LINK COPIED!'
    setTimeout(() => (shareBtn.textContent = 'SHARE LINK'), 1600)
  } catch {
    shareBtn.textContent = 'LONG-PRESS URL'
    setTimeout(() => (shareBtn.textContent = 'SHARE LINK'), 1600)
  }
})

rematchBtn.addEventListener('click', () => {
  sfx.unlock()
  sfx.ui()
  net.send({ t: 'ready', on: true })
})

// unlock audio on the first touch / key
const unlock = () => sfx.unlock()
addEventListener('pointerdown', unlock)
addEventListener('keydown', unlock)

addEventListener('resize', () => {
  if (currentPanel === 'lobby') drawQR(false)
  else if (currentPanel === 'pause') drawQR(true)
})

// ---- input sending ----

let seq = 0
let lastSend = 0
let lastSent = ''
controls.onChange = () => {
  lastSend = 0
}

function tickInput(now: number) {
  const s = latest
  if (!s) return
  if (s.phase !== 'count' && s.phase !== 'play') return
  if (!isHost && !netOnline) return
  const inp = controls.get()
  const key = `${inp.l}${inp.r}${inp.u}${inp.d}${inp.f}`
  if (key !== lastSent || now - lastSend >= 50) {
    lastSent = key
    lastSend = now
    const msg: ClientMsg = { t: 'input', seq: ++seq, input: { ...inp } }
    net.send(msg)
  }
}

// ---- frame ----

function buildView(now: number): ViewState | null {
  const s = latest
  if (!s) return null
  const renderAt = now - (isHost ? 0 : 55)
  let a = snaps[0]!
  let b: (typeof snaps)[number] | null = null
  for (let i = 0; i < snaps.length; i++) {
    if (snaps[i]!.at <= renderAt) {
      a = snaps[i]!
      b = snaps[i + 1] ?? null
    }
  }
  let t = 0
  let extra = 0
  if (b) {
    const span = b.at - a.at
    t = span > 0 ? Math.max(0, Math.min(1, (renderAt - a.at) / span)) : 1
  } else {
    extra = Math.max(0, Math.min(0.05, (renderAt - a.at) / 1000))
  }
  const sa = a.s
  const sb = b?.s ?? null

  const planes: [PlaneView, PlaneView] = [clonePlane(sa.planes[0]), clonePlane(sa.planes[1])]
  for (const side of [0, 1] as const) {
    const pa = sa.planes[side]
    const pb = sb?.planes[side]
    if (pb) {
      if (pa.alive && pb.alive) {
        const x = pa.x + (pb.x - pa.x) * t
        const y = pa.y + (pb.y - pa.y) * t
        const vx = pa.vx + (pb.vx - pa.vx) * t
        const vy = pa.vy + (pb.vy - pa.vy) * t
        planes[side] = { ...pb, x, y, vx, vy }
      } else {
        planes[side] = clonePlane(pb)
      }
    } else {
      const p = clonePlane(pa)
      if (p.alive) {
        p.x += p.vx * extra
        p.y += p.vy * extra
      }
      planes[side] = p
    }
  }

  // own plane: predicted locally so controls feel instant
  if ((s.phase === 'play' || s.phase === 'count') && pred && pred.alive && planes[localSide].alive) {
    const own = clonePlane(pred)
    own.hp = s.planes[localSide].hp
    own.invuln = s.planes[localSide].invuln
    planes[localSide] = own
  }

  const bullets: ViewState['bullets'] = []
  if (sb) {
    const old = new Map(sa.bullets.map((x) => [x.id, x]))
    for (const bb of sb.bullets) {
      const ba = old.get(bb.id)
      if (ba) bullets.push({ ...bb, x: ba.x + (bb.x - ba.x) * t, y: ba.y + (bb.y - ba.y) * t })
      else bullets.push({ ...bb })
    }
  } else {
    for (const ba of sa.bullets) bullets.push({ ...ba, x: ba.x + ba.vx * extra, y: ba.y + ba.vy * extra })
  }

  return {
    phase: s.phase,
    count: s.count,
    planes,
    bullets,
    scores: s.scores,
    winner: s.winner,
    connected: s.connected,
  }
}

let last = performance.now()
let titlePlayed = false
let lastPlaying = false

function syncAudio() {
  const s = latest
  const phase = s?.phase
  if (phase === 'play') {
    sfx.startMusic()
    const own = s!.planes[localSide]
    const alive = own.alive && (pred ? pred.alive : true)
    const speed = pred && pred.alive ? Math.hypot(pred.vx, pred.vy) : 0
    sfx.engine(alive, speed)
  } else {
    sfx.stopMusic()
    sfx.engine(false)
  }
  if (sfx.unlocked && phase === 'wait' && !titlePlayed) {
    titlePlayed = true
    sfx.title()
  }
}

function frame(now: number) {
  const dt = Math.min(0.05, Math.max(0, (now - last) / 1000))
  last = now

  tickInput(now)

  if (latest && latest.phase === 'play' && pred && pred.alive) {
    stepPlane(pred, controls.get(), dt)
  }
  fx.update(dt)
  syncAudio()

  const view = buildView(now)
  renderer.draw(view, localSide, now / 1000, fx)

  updateOverlay(now)
  const playing = !!latest && (latest.phase === 'play' || latest.phase === 'count') && (isHost ? latest.connected[1] : netOnline)
  if (playing !== lastPlaying) {
    lastPlaying = playing
    document.body.classList.toggle('playing', playing)
    if (!playing) controls.reset()
  }

  requestAnimationFrame(frame)
}

// initial render so the title shows before the first snapshot arrives
renderer.draw(null, localSide, performance.now() / 1000, fx)
requestAnimationFrame(frame)
