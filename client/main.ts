// BIPLANES: up to 4-player peer-to-peer dogfight. One phone hosts (runs the game), the rest join by QR/link.
import '@fontsource/press-start-2p/latin-400.css'
import QRCode from 'qrcode'
import {
  MAX_PLAYERS,
  PLAY,
  WORLD,
  type ClientMsg,
  type Phase,
  type PilotView,
  type PlaneView,
  type ServerEvent,
  type Side,
  type Snapshot,
} from '../shared/protocol'
import { clonePlane, normAngle, stepPlane, torusDelta, wrapPoint, wrapX } from '../shared/physics'
import { SIDE_COLORS, SIDE_LIST, artReady } from './art'
import { Sfx } from './audio'
import { Fx } from './fx'
import { Controls } from './input'
import { Net } from './net'
import { homeUrl, joinUrlFor, newHostUrl, parseRoom } from './room'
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

let isHost = false
let roomCode = ''
let hasRoom = false
let localSide: Side = 1
const canvas = $<HTMLCanvasElement>('game')
const renderer = new Renderer(canvas)
const fx = new Fx()
const sfx = new Sfx()
const controls = new Controls()

const panels = {
  home: $<HTMLDivElement>('panel-home'),
  join: $<HTMLDivElement>('panel-join'),
  lobby: $<HTMLDivElement>('panel-lobby'),
  wait: $<HTMLDivElement>('panel-wait'),
  connect: $<HTMLDivElement>('panel-connect'),
  result: $<HTMLDivElement>('panel-result'),
  pause: $<HTMLDivElement>('panel-pause'),
  leave: $<HTMLDivElement>('panel-leave'),
}
const qr = $<HTMLCanvasElement>('qr')
const qr2 = $<HTMLCanvasElement>('qr2')
const shareBtn = $<HTMLButtonElement>('share')
const startBtn = $<HTMLButtonElement>('start')
const rematchBtn = $<HTMLButtonElement>('rematch')
const muteBtn = $<HTMLButtonElement>('mute')
const joinStatus = $<HTMLDivElement>('join-status')
const joinHint = $<HTMLDivElement>('join-hint')
const resultTitle = $<HTMLDivElement>('result-title')
const resultScore = $<HTMLDivElement>('result-score')
const resultNote = $<HTMLDivElement>('result-note')
const lobbyPlayers = $<HTMLDivElement>('lobby-players')
const lobbyCount = $<HTMLDivElement>('lobby-count')
const lobbyWait = $<HTMLDivElement>('lobby-wait')
const waitColor = $<HTMLDivElement>('wait-color')
const waitPlayers = $<HTMLDivElement>('wait-players')
const homeHost = $<HTMLButtonElement>('home-host')
const homeJoin = $<HTMLButtonElement>('home-join')
const codeInput = $<HTMLInputElement>('code-input')
const codeErr = $<HTMLDivElement>('code-err')
const codeGo = $<HTMLButtonElement>('code-go')
const codeBack = $<HTMLButtonElement>('code-back')
const lobbyHome = $<HTMLButtonElement>('lobby-home')
const waitHome = $<HTMLButtonElement>('wait-home')
const connectHome = $<HTMLButtonElement>('connect-home')
const pauseHome = $<HTMLButtonElement>('pause-home')
const resultHome = $<HTMLButtonElement>('result-home')
const codeEl = $<HTMLButtonElement>('code')
const leaveBtn = $<HTMLButtonElement>('leave')
const leaveStay = $<HTMLButtonElement>('leave-stay')
const leaveGo = $<HTMLButtonElement>('leave-go')


// ---- network state ----

let snaps: { s: Snapshot; at: number }[] = []
let latest: Snapshot | null = null
let pred: PlaneView | null = null
let netOnline = false
let everOnline = false
let errMsg = ''
let lastPhase: Phase | null = null
let joinedAt = performance.now()

const connectedCount = (s: Snapshot) => s.connected.filter(Boolean).length
const liveCount = (s: Snapshot) => SIDE_LIST.filter((i) => s.active[i] && s.connected[i]).length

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
  if (!own || s.phase !== 'play' || !own.alive || !own.active) {
    pred = own ? clonePlane(own) : null
  } else if (!pred || !pred.alive || !pred.active) {
    pred = clonePlane(own)
  } else {
    const d = torusDelta(pred.x, pred.y, own.x, own.y)
    const err = Math.hypot(d.dx, d.dy)
    const angErr = normAngle(own.angle - pred.angle)
    if (err > 28 || Math.abs(angErr) > 1.4) {
      pred = clonePlane(own)
    } else {
      pred.x = wrapX(pred.x + d.dx * 0.22)
      pred.y += d.dy * 0.22
      pred.vx += (own.vx - pred.vx) * 0.25
      pred.vy += (own.vy - pred.vy) * 0.25
      pred.angle = normAngle(pred.angle + angErr * 0.22)
      pred.hp = own.hp
      pred.alive = own.alive
      pred.active = own.active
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

let evDelay = 55

/** Tiny haptic thump on supported phones; skipped when reduced motion is requested. */
function buzz(pattern: number | number[]) {
  try {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
    navigator.vibrate?.(pattern)
  } catch {}
}

function applyEvent(e: ServerEvent) {
  switch (e.t) {
    case 'shoot': {
      sfx.shoot()
      fx.muzzle(e.x, e.y, e.angle, SIDE_COLORS[e.side].main)
      break
    }
    case 'hit':
      if (e.hp > 0) {
        sfx.hit()
        fx.hit(e.x, e.y)
        if (e.on === localSide) buzz(25)
      }
      break
    case 'boom':
      sfx.boom()
      fx.boom(e.x, e.y)
      if (e.side === localSide) buzz([40, 35, 80])
      break
    case 'pop':
      sfx.pop()
      fx.hit(e.x, e.y)
      if (e.on === localSide || e.side === localSide) buzz(18)
      break
    case 'spawn':
      sfx.spawn()
      break
    case 'go':
      sfx.go()
      break
    case 'win':
      break
  }
}

let net: Net | null = null
const netHandlers = {
  state: onState,
  event: (e: ServerEvent) => {
    if (evDelay > 0) setTimeout(() => applyEvent(e), evDelay)
    else applyEvent(e)
  },
  err: (msg: string) => {
    errMsg = msg
  },
  status: (online: boolean) => {
    netOnline = online
  },
  you: (side: Side) => {
    localSide = side
    pred = null
  },
}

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
  if (pause) return Math.round(Math.max(100, Math.min(w * 0.4, h * 0.2, 150)))
  if (portrait) return Math.round(Math.max(100, Math.min(w * 0.4, h * 0.2, 170)))
  return Math.round(Math.max(100, Math.min(w * 0.32, h * 0.32, 170)))
}

let qrToken = 0
async function drawQR(pause: boolean) {
  const token = ++qrToken
  const url = await joinUrl()
  if (token !== qrToken) return
  const target = pause ? qr2 : qr
  const size = qrSize(pause)
  // Reserve the final size before the async draw so the panel never jumps.
  target.style.width = `${size}px`
  target.style.height = `${size}px`
  const dpr = Math.min(2, window.devicePixelRatio || 1)
  try {
    await QRCode.toCanvas(target, url, {
      width: Math.round(size * dpr),
      margin: 1,
      errorCorrectionLevel: 'M',
      color: { dark: '#101018', light: '#fcfcfc' },
    })
  } catch {}
  // qrcode.toCanvas writes its own CSS size; pin it back to our layout size.
  target.style.width = `${size}px`
  target.style.height = `${size}px`
}

function setText(el: HTMLElement, text: string) {
  if (el.textContent !== text) el.textContent = text
}
function setHTML(el: HTMLElement, html: string) {
  if (el.innerHTML !== html) el.innerHTML = html
}

/** Fixed 4-slot roster: joined pilots light up, empty seats stay dim, your own name is underlined. */
function playersHTML(s: Snapshot): string {
  const out: string[] = []
  for (const side of SIDE_LIST) {
    const c = SIDE_COLORS[side]
    const on = !!s.connected[side]
    const you = on && side === localSide
    out.push(`<span class="pilot${on ? ' on' : ' off'}${you ? ' you' : ''}"${on ? ` style="color:${c.light}"` : ''}>${c.name}</span>`)
  }
  return out.join('')
}

let leaveConfirm = false
let codeCopiedUntil = 0
let codeCopyFailed = false
let currentPanel: keyof typeof panels | null = null
function showPanel(name: keyof typeof panels | null) {
  if (name === currentPanel) return
  const prev = currentPanel
  currentPanel = name
  for (const k of Object.keys(panels) as (keyof typeof panels)[]) panels[k].hidden = k !== name
  document.body.classList.toggle('overlay-on', name !== null)
  if (prev === 'join' && name !== 'join') codeInput.blur()
  if (name === 'join' && prev !== 'join') setTimeout(() => codeInput.focus(), 30)
  if (name === 'lobby') drawQR(false)
  else if (name === 'pause') drawQR(true)
}

let homeMode: 'home' | 'join' = 'home'

function updateOverlay(now: number) {
  const s = latest
  let panel: keyof typeof panels | null = null
  if (!hasRoom) {
    showPanel(homeMode === 'join' ? 'join' : 'home')
    return
  }
  if (isHost) {
    if (!s || s.phase === 'wait') panel = 'lobby'
    else if (s.phase === 'over' && connectedCount(s) >= 2) panel = 'result'
    else if (s.phase === 'over') panel = 'pause'
    else if (liveCount(s) < 2) panel = 'pause'
  } else {
    if (!netOnline || !s) panel = 'connect'
    else if (s.phase === 'wait') panel = 'wait'
    else if (s.phase === 'over') panel = 'result'
  }
  if (leaveConfirm) {
    if (panel === null && s && (s.phase === 'count' || s.phase === 'play')) panel = 'leave'
    else if (panel !== null) leaveConfirm = false
  }
  showPanel(panel)

  if (panel === 'lobby' && s) {
    const n = connectedCount(s)
    setHTML(lobbyPlayers, playersHTML(s))
    setText(lobbyCount, `${n}/${MAX_PLAYERS} PILOTS`)
    startBtn.disabled = n < 2
    setText(startBtn, n < 2 ? 'NEED 2+ PILOTS' : 'START')
    if (now < codeCopiedUntil) {
      setText(lobbyWait, codeCopyFailed ? 'COPY FAILED' : 'CODE COPIED!')
      lobbyWait.classList.remove('blink')
    } else {
      setText(lobbyWait, n < 2 ? 'WAITING...' : 'READY TO START')
      lobbyWait.classList.toggle('blink', n < 2)
    }
  }

  if (panel === 'wait' && s) {
    const c = SIDE_COLORS[localSide]
    setText(waitColor, `YOU ARE ${c.name}`)
    waitColor.style.color = c.light
    setHTML(waitPlayers, playersHTML(s))
  }

  if (panel === 'connect') {
    const full = errMsg === 'ROOM FULL'
    setText(joinStatus, full ? 'ROOM IS FULL' : everOnline ? 'RECONNECTING...' : 'CONNECTING...')
    const slow = !full && !netOnline && now - joinedAt > 6000
    setHTML(joinHint, slow ? 'CANT REACH HOST.<br>SAME WIFI, THEN REOPEN THE LINK.' : '')
  }

  if (panel === 'result' && s && s.winner !== null) {
    const win = s.winner === localSide
    setText(resultTitle, win ? 'YOU WIN!' : `${SIDE_COLORS[s.winner].name} WINS!`)
    resultTitle.className = `big ${win ? 'win' : 'lose'}`
    resultTitle.style.color = win ? 'var(--yellow)' : SIDE_COLORS[s.winner].light
    const scores: string[] = []
    for (const side of SIDE_LIST) {
      if (!s.planes[side]?.active) continue
      const c = SIDE_COLORS[side]
      scores.push(`<span class="sc" style="color:${c.light}">${c.name} ${s.scores[side] ?? 0}</span>`)
    }
    setHTML(resultScore, scores.join(''))
    if (isHost) {
      const ready = SIDE_LIST.filter((side) => side !== 0 && s.connected[side] && s.ready[side]).map((side) => SIDE_COLORS[side].name)
      rematchBtn.disabled = connectedCount(s) < 2
      setText(rematchBtn, 'REMATCH')
      setText(resultNote, ready.length ? `${ready.join(' + ')} READY!` : '')
    } else {
      const myReady = !!s.ready[localSide]
      rematchBtn.disabled = myReady
      setText(rematchBtn, myReady ? 'WAITING FOR HOST...' : 'REMATCH')
      setText(resultNote, '')
    }
  }
}

// ---- buttons ----

function resetRoomState() {
  snaps = []
  latest = null
  pred = null
  netOnline = false
  everOnline = false
  errMsg = ''
  lastPhase = null
  joinedAt = performance.now()
  lastSent = ''
  lastSend = 0
  controls.reset()
  fx.reset()
  sfx.stopMusic()
  sfx.engine(false)
  document.body.classList.remove('playing')
  document.body.classList.remove('inmatch')
  lastPlaying = false
  lastInmatch = false
  joinUrlCache = null
  qrToken++
  titlePlayed = false
  leaveConfirm = false
  codeCopiedUntil = 0
  codeCopyFailed = false
}

function closeNet() {
  net?.destroy()
  net = null
}

function leaveRoom() {
  closeNet()
  resetRoomState()
  isHost = false
  roomCode = ''
  hasRoom = false
  localSide = 1
  evDelay = 55
  codeInput.value = ''
  codeErr.textContent = ''
}

function enterRoom(code: string, host: boolean) {
  closeNet()
  resetRoomState()
  roomCode = code
  isHost = host
  hasRoom = true
  localSide = host ? 0 : 1
  evDelay = host ? 0 : 55
  for (const el of [$('code'), $('code2'), $('join-code')]) el.textContent = code
  codeInput.value = ''
  codeErr.textContent = ''
  codeInput.blur()
  net = new Net(code, host, netHandlers)
  if (!host) net.join(deviceId())
  showPanel(host ? 'lobby' : 'connect')
}

function syncFromLocation() {
  const r = parseRoom()
  if (!r.code) {
    if (hasRoom) leaveRoom()
    homeMode = 'home'
    showPanel('home')
    return
  }
  if (hasRoom && roomCode === r.code && isHost === r.host) return
  enterRoom(r.code, r.host)
}

function navigate(url: string) {
  history.pushState(null, '', url)
  syncFromLocation()
}

addEventListener('popstate', () => syncFromLocation())

function goHome() {
  sfx.ui()
  navigate(homeUrl())
}

/** Accept a typed code or a pasted invite link (…?r=CODE). */
function normalizeCode(raw: string): string {
  const fromLink = raw.match(/[?&]r=([A-Za-z0-9]{3,8})/)
  const code = fromLink ? fromLink[1]! : raw
  return code.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4)
}

function submitCode() {
  const code = normalizeCode(codeInput.value)
  codeInput.value = code
  if (code.length !== 4) {
    codeErr.textContent = 'ENTER THE 4-LETTER ROOM CODE'
    return
  }
  codeErr.textContent = ''
  sfx.unlock()
  sfx.ui()
  navigate(joinUrlFor(code))
}

homeHost.addEventListener('click', () => {
  sfx.unlock()
  sfx.ui()
  navigate(newHostUrl())
})
homeJoin.addEventListener('click', () => {
  sfx.unlock()
  sfx.ui()
  homeMode = 'join'
  showPanel('join')
  codeInput.focus()
})
codeBack.addEventListener('click', () => {
  sfx.ui()
  codeErr.textContent = ''
  homeMode = 'home'
  showPanel('home')
})
codeGo.addEventListener('click', submitCode)
codeInput.addEventListener('input', () => {
  const v = normalizeCode(codeInput.value)
  if (codeInput.value !== v) codeInput.value = v
  codeErr.textContent = ''
})
codeInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') submitCode()
  else if (e.key === 'Escape') codeBack.click()
})
for (const btn of [lobbyHome, waitHome, connectHome, pauseHome, resultHome]) btn.addEventListener('click', goHome)

codeEl.addEventListener('click', async () => {
  if (!roomCode) return
  sfx.unlock()
  sfx.ui()
  try {
    await navigator.clipboard.writeText(roomCode)
    codeCopyFailed = false
  } catch {
    codeCopyFailed = true
  }
  codeCopiedUntil = performance.now() + 1400
})

leaveBtn.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M10 5H6a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h4"/><path d="M15 8l4 4-4 4"/><path d="M19 12H9"/></svg>`
leaveBtn.addEventListener('click', () => {
  sfx.unlock()
  sfx.ui()
  controls.reset()
  leaveConfirm = true
  showPanel('leave')
})
leaveStay.addEventListener('click', () => {
  sfx.ui()
  leaveConfirm = false
  updateOverlay(performance.now())
})
leaveGo.addEventListener('click', () => {
  leaveConfirm = false
  goHome()
})
addEventListener('keydown', (e: KeyboardEvent) => {
  if (e.key === 'Escape' && leaveConfirm) leaveStay.click()
})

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
    } catch {}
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

startBtn.addEventListener('click', () => {
  sfx.unlock()
  sfx.ui()
  if (!startBtn.disabled) net?.send({ t: 'start' })
})

rematchBtn.addEventListener('click', () => {
  sfx.unlock()
  sfx.ui()
  if (rematchBtn.disabled) return
  if (isHost) net?.send({ t: 'start' })
  else net?.send({ t: 'ready', on: true })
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
  if (!s || !net) return
  if (s.phase !== 'count' && s.phase !== 'play') return
  if (!s.active[localSide]) return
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

function lerpWrap(a: number, b: number, t: number, span: number, min: number): number {
  let d = b - a
  if (d > span / 2) d -= span
  else if (d < -span / 2) d += span
  let v = a + d * t
  v = ((v - min) % span + span) % span
  return v + min
}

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

  const planes: PlaneView[] = []
  for (let side = 0; side < MAX_PLAYERS; side++) {
    const pa = sa.planes[side]!
    const pb = sb?.planes[side]
    if (!pa.active) {
      planes.push(clonePlane(pa))
      continue
    }
    if (pb) {
      if (pa.alive && pb.alive) {
        const x = lerpWrap(pa.x, pb.x, t, WORLD.w, 0)
        const y = pa.y + (pb.y - pa.y) * t
        const vx = pa.vx + (pb.vx - pa.vx) * t
        const vy = pa.vy + (pb.vy - pa.vy) * t
        const angle = normAngle(pa.angle + normAngle(pb.angle - pa.angle) * t)
        planes.push({ ...pb, x, y, vx, vy, angle })
      } else {
        planes.push(clonePlane(pb))
      }
    } else {
      const p = clonePlane(pa)
      if (p.alive) {
        p.x += p.vx * extra
        p.y += p.vy * extra
        wrapPoint(p)
      }
      planes.push(p)
    }
  }

  // own plane: predicted locally so controls feel instant
  const ownLatest = s.planes[localSide]
  if ((s.phase === 'play' || s.phase === 'count') && s.active[localSide] && pred && pred.alive && ownLatest?.alive && planes[localSide]?.alive) {
    const own = clonePlane(pred)
    own.hp = ownLatest.hp
    own.invuln = ownLatest.invuln
    planes[localSide] = own
  }

  const bullets: ViewState['bullets'] = []
  if (sb) {
    const old = new Map(sa.bullets.map((x) => [x.id, x]))
    for (const bb of sb.bullets) {
      const ba = old.get(bb.id)
      if (ba) {
        bullets.push({
          ...bb,
          x: lerpWrap(ba.x, bb.x, t, WORLD.w, 0),
          y: ba.y + (bb.y - ba.y) * t,
        })
      } else bullets.push({ ...bb })
    }
  } else {
    for (const ba of sa.bullets) {
      const bb = { ...ba }
      bb.x = wrapX(bb.x + bb.vx * extra)
      bb.y += bb.vy * extra
      bullets.push(bb)
    }
  }

  const pilots: PilotView[] = []
  if (sb) {
    const old = new Map(sa.pilots.map((p) => [p.id, p]))
    for (const pb of sb.pilots) {
      const pa = old.get(pb.id)
      if (pa) {
        pilots.push({
          ...pb,
          x: lerpWrap(pa.x, pb.x, t, WORLD.w, 0),
          y: pa.y + (pb.y - pa.y) * t,
        })
      } else pilots.push({ ...pb })
    }
  } else {
    for (const pa of sa.pilots) {
      const pp = { ...pa }
      pp.x = wrapX(pp.x + pp.vx * extra)
      pp.y += pp.vy * extra
      pilots.push(pp)
    }
  }

  return {
    phase: s.phase,
    count: s.count,
    planes,
    bullets,
    pilots,
    scores: s.scores,
    winner: s.winner,
    connected: s.connected,
    active: s.active,
  }
}

let last = performance.now()
let titlePlayed = false
let lastPlaying = false
let lastInmatch = false

function syncAudio() {
  const s = latest
  const phase = s?.phase
  if (phase === 'play' && s) {
    sfx.startMusic()
    const own = s.planes[localSide]
    const alive = !!own && own.active && own.alive && (pred ? pred.alive : true)
    const speed = pred && pred.alive ? Math.hypot(pred.vx, pred.vy) : 0
    sfx.engine(alive, speed)
  } else {
    sfx.stopMusic()
    sfx.engine(false)
  }
  if (sfx.unlocked && (phase === 'wait' || !hasRoom) && !titlePlayed) {
    titlePlayed = true
    sfx.title()
  }
}

function frame(now: number) {
  const dt = Math.min(0.05, Math.max(0, (now - last) / 1000))
  last = now

  tickInput(now)

  if (latest && latest.phase === 'play' && latest.active[localSide] && pred && pred.alive && (isHost || netOnline)) {
    stepPlane(pred, controls.get(), dt)
  }
  fx.update(dt)

  const view = buildView(now)
  if (view) {
    const planes = view.planes.map((p, i) => ({ ...p, side: i as Side }))
    fx.emitTrails(dt, planes)
  }
  syncAudio()

  renderer.draw(view, localSide, now / 1000, fx)

  updateOverlay(now)
  const playing =
    !!latest &&
    (latest.phase === 'play' || latest.phase === 'count') &&
    !!latest.active[localSide] &&
    (isHost ? liveCount(latest) >= 2 : netOnline)
  if (playing !== lastPlaying) {
    lastPlaying = playing
    document.body.classList.toggle('playing', playing)
    if (!playing) controls.reset()
  }
  const inmatch = !!latest && (latest.phase === 'count' || latest.phase === 'play') && (isHost || netOnline)
  if (inmatch !== lastInmatch) {
    lastInmatch = inmatch
    document.body.classList.toggle('inmatch', inmatch)
  }

  requestAnimationFrame(frame)
}

// Wait for the sprite/background images (tiny local assets), then start drawing.
await artReady
syncFromLocation()
renderer.draw(null, localSide, performance.now() / 1000, fx)
requestAnimationFrame(frame)
