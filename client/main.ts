// BIPLANES: up to 4-player peer-to-peer dogfight. One phone hosts (runs the game), the rest join by QR/link.
import '@fontsource/press-start-2p/latin-400.css'
import QRCode from 'qrcode'
import { DT, MAX_PLAYERS, SIDES, type ByeReason, type ServerEvent, type Side, type Snapshot, type World } from '../shared/protocol'
import { SIDE_COLORS, artReady } from './art'
import { Sfx } from './audio'
import { Fx } from './fx'
import { Controls } from './input'
import { GuestNet, HostNet, type NetHandlers } from './net'
import { Predictor, glide } from './predict'
import { homeUrl, joinUrlFor, newHostUrl, parseRoom } from './room'
import { Renderer } from './render'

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
const resultLobby = $<HTMLButtonElement>('result-lobby')
const pauseLobby = $<HTMLButtonElement>('pause-lobby')
const connectTitle = $<HTMLDivElement>('connect-title')
const codeEl = $<HTMLButtonElement>('code')
const leaveBtn = $<HTMLButtonElement>('leave')
const leaveStay = $<HTMLButtonElement>('leave-stay')
const leaveGo = $<HTMLButtonElement>('leave-go')


// ---- the room we are in ----

let roomCode = ''
/** Exactly one of these is set while in a room. */
let host: HostNet | null = null
let guest: GuestNet | null = null
/** A guest's running guess of the world; exists once the host has given us a seat. */
let predictor: Predictor | null = null
let localSide: Side = 0
let latest: Snapshot | null = null
let online = false
let everOnline = false
let bye: ByeReason | null = null
let joinedAt = 0
let lastPhase: Snapshot['phase'] | null = null
let overAt = 0
let lastConnected = 0

const connectedCount = (s: Snapshot) => s.connected.filter(Boolean).length
const inMatch = (s: Snapshot) => s.phase === 'count' || s.phase === 'play'

/** React to what changed since the last frame. */
function noticeChanges(s: Snapshot, now: number) {
  const n = connectedCount(s)
  if (n > lastConnected && lastConnected > 0) sfx.join()
  lastConnected = n
  if (s.phase === lastPhase) return
  if (s.phase === 'over' && lastPhase === 'play') {
    overAt = now
    if (s.winner === localSide) sfx.win()
    else sfx.lose()
  }
  if (s.phase === 'count' && lastPhase !== 'play') fx.reset()
  lastPhase = s.phase
}

/** Tiny haptic thump on supported phones; skipped when reduced motion is requested. */
function buzz(pattern: number | number[]) {
  try {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
    navigator.vibrate?.(pattern)
  } catch {}
}

const shoot = (side: Side, x: number, y: number, angle: number) => {
  sfx.shoot(side === localSide)
  fx.muzzle(x, y, angle, SIDE_COLORS[side].main)
}

function applyEvent(e: ServerEvent) {
  switch (e.t) {
    case 'shoot':
      // A guest already saw and heard its own shot when it pulled the trigger.
      if (host || e.side !== localSide) shoot(e.side, e.x, e.y, e.angle)
      break
    case 'hit':
      if (e.hp <= 0) break // the explosion says it all
      sfx.hit()
      fx.hit(e.x, e.y)
      if (e.on === localSide) buzz(25)
      break
    case 'boom':
      sfx.boom()
      fx.boom(e.x, e.y)
      if (e.points) fx.note(e.x, e.y, e.points > 0 ? '+1' : '-1', SIDE_COLORS[e.by ?? e.side].light)
      if (e.side === localSide) buzz([40, 35, 80])
      break
    case 'pop':
      sfx.pop()
      fx.hit(e.x, e.y)
      fx.note(e.x, e.y, '+1', SIDE_COLORS[e.side].light)
      if (e.on === localSide || e.side === localSide) buzz(18)
      break
    case 'spawn':
      sfx.spawn()
      fx.spawn(e.x, e.y)
      break
    case 'go':
      sfx.go()
      break
  }
}

const handlers: NetHandlers = {
  state: (s) => {
    if (!predictor) return
    everOnline = true
    predictor.receive(s)
    latest = predictor.snap
  },
  event: applyEvent,
  you: (side) => {
    localSide = side
    predictor = new Predictor(side, (b) => shoot(side, b.x, b.y, b.angle))
  },
  bye: (why) => {
    bye = why
    guest?.destroy()
    predictor = null
    latest = null
  },
  online: (on) => {
    online = on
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
  for (const side of SIDES) {
    const c = SIDE_COLORS[side]
    const on = !!s.connected[side]
    const you = on && side === localSide
    out.push(`<span class="pilot${on ? ' on' : ' off'}${you ? ' you' : ''}"${on ? ` style="color:${c.light}"` : ''}>${c.name}</span>`)
  }
  return out.join('')
}

const BYE_TEXT: Record<ByeReason, string> = {
  closed: 'HOST LEFT',
  full: 'ROOM IS FULL',
  moved: 'OPEN IN ANOTHER TAB',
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

/** Let the last explosion play out before the result covers it. */
const RESULT_DELAY = 1100
let homeMode: 'home' | 'join' = 'home'

function updateOverlay(now: number) {
  const s = latest
  let panel: keyof typeof panels | null = null
  if (!roomCode) {
    showPanel(homeMode === 'join' ? 'join' : 'home')
    return
  }
  const showResult = s?.phase === 'over' && now - overAt > RESULT_DELAY
  if (host) {
    if (!s || s.phase === 'wait') panel = 'lobby'
    else if (showResult) panel = 'result'
    else if (s.paused) panel = 'pause'
  } else {
    if (bye || !online || !s || s.away || s.paused) panel = 'connect'
    else if (s.phase === 'wait') panel = 'wait'
    else if (showResult) panel = 'result'
  }
  if (leaveConfirm) {
    if (panel === null && s && inMatch(s)) panel = 'leave'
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
      setText(lobbyWait, !online ? 'OPENING ROOM...' : n < 2 ? 'WAITING...' : 'READY TO START')
      lobbyWait.classList.toggle('blink', !online || n < 2)
    }
  }

  if (panel === 'wait' && s) {
    const c = SIDE_COLORS[localSide]
    setText(waitColor, `YOU ARE ${c.name}`)
    waitColor.style.color = c.light
    setHTML(waitPlayers, playersHTML(s))
  }

  if (panel === 'connect') {
    const asleep = online && s && (s.away || s.paused)
    setText(connectTitle, bye === 'closed' ? 'GAME OVER' : bye ? 'NO SEAT' : asleep ? 'MATCH PAUSED' : 'JOINING ROOM')
    setText(
      joinStatus,
      bye ? BYE_TEXT[bye] : asleep ? (s.away ? 'HOST IS AWAY...' : 'WAITING FOR PILOTS...') : everOnline ? 'RECONNECTING...' : 'CONNECTING...',
    )
    joinStatus.classList.toggle('blink', !bye)
    const slow = !bye && !online && now - joinedAt > 6000
    setHTML(joinHint, slow ? (everOnline ? 'HOLD ON, OR ASK THE HOST<br>TO REOPEN THE GAME.' : 'CANT REACH HOST. CHECK THE CODE<br>AND USE THE SAME WIFI.') : '')
  }

  if (panel === 'result' && s && s.winner !== null) {
    const win = s.winner === localSide
    setText(resultTitle, win ? 'YOU WIN!' : `${SIDE_COLORS[s.winner].name} WINS!`)
    resultTitle.className = `big ${win ? 'win' : 'lose'}`
    resultTitle.style.color = win ? 'var(--yellow)' : SIDE_COLORS[s.winner].light
    const scores: string[] = []
    for (const side of SIDES) {
      if (!s.planes[side]!.active) continue
      const c = SIDE_COLORS[side]
      scores.push(`<span class="sc" style="color:${c.light}">${c.name} ${s.scores[side] ?? 0}</span>`)
    }
    setHTML(resultScore, scores.join(''))
    resultLobby.hidden = !host
    if (host) {
      const ready = SIDES.filter((side) => side !== 0 && s.connected[side] && s.ready[side]).map((side) => SIDE_COLORS[side].name)
      rematchBtn.disabled = connectedCount(s) < 2
      setText(rematchBtn, 'REMATCH')
      setText(resultNote, rematchBtn.disabled ? 'NEED 2+ PILOTS' : ready.length ? `${ready.join(' + ')} READY!` : '')
    } else {
      const myReady = !!s.ready[localSide]
      rematchBtn.disabled = myReady
      setText(rematchBtn, myReady ? 'WAITING FOR HOST...' : 'REMATCH')
      setText(resultNote, '')
    }
  }
}

// ---- buttons ----

function leaveRoom() {
  host?.destroy()
  guest?.destroy()
  host = null
  guest = null
  predictor = null
  latest = null
  roomCode = ''
  online = false
  everOnline = false
  bye = null
  lastPhase = null
  lastConnected = 0
  leaveConfirm = false
  codeCopiedUntil = 0
  joinUrlCache = null
  qrToken++
  titlePlayed = false
  codeInput.value = ''
  codeErr.textContent = ''
  controls.reset()
  fx.reset()
}

function enterRoom(code: string, asHost: boolean) {
  leaveRoom()
  roomCode = code
  joinedAt = performance.now()
  for (const el of [$('code'), $('code2'), $('join-code')]) el.textContent = code
  codeInput.blur()
  if (asHost) {
    localSide = 0
    host = new HostNet(code, handlers)
    host.hub.input = () => controls.get()
  } else {
    localSide = 1
    guest = new GuestNet(code, handlers, deviceId())
  }
  showPanel(asHost ? 'lobby' : 'connect')
}

function syncFromLocation() {
  const r = parseRoom()
  if (!r.code) {
    if (roomCode) leaveRoom()
    homeMode = 'home'
    showPanel('home')
    return
  }
  if (roomCode === r.code && (host !== null) === r.host) return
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
  if (!startBtn.disabled) host?.send({ t: 'start' })
})

rematchBtn.addEventListener('click', () => {
  sfx.unlock()
  sfx.ui()
  if (rematchBtn.disabled) return
  if (host) host.send({ t: 'start' })
  else guest?.send({ t: 'ready' })
})
for (const btn of [resultLobby, pauseLobby]) {
  btn.addEventListener('click', () => {
    sfx.ui()
    host?.send({ t: 'lobby' })
  })
}

// unlock audio on the first touch / key
const unlock = () => sfx.unlock()
for (const type of ['pointerdown', 'pointerup', 'touchend']) addEventListener(type, unlock)
addEventListener('keydown', unlock)

addEventListener('resize', () => {
  if (currentPanel === 'lobby') drawQR(false)
  else if (currentPanel === 'pause') drawQR(true)
})

// ---- frame ----

let last = performance.now()
/** Time since a guest's last tick. */
let acc = 0
let titlePlayed = false

/** Run the ticks that are due and return the world as it looks right now. */
function advance(dt: number): World | null {
  if (host) {
    const rest = host.hub.advance()
    latest = host.hub.game.snapshot()
    return glide(latest, latest.inputs, latest.phase === 'play' && !latest.paused ? rest : 0)
  }
  if (!guest || !predictor || !online) return null
  acc += dt
  while (acc >= DT) {
    acc -= DT
    const msg = predictor.tick(controls.get())
    if (msg) guest.send(msg)
  }
  return predictor.view(acc)
}

function syncAudio(world: World | null) {
  const flying = !!world && latest?.phase === 'play' && !latest.paused
  const own = world?.planes[localSide]
  sfx.music(flying)
  sfx.engine(flying && !!own?.alive, own ? Math.sin(own.angle) : 0)
  if (sfx.unlocked && !titlePlayed && (!roomCode || latest?.phase === 'wait')) {
    titlePlayed = true
    sfx.title()
  }
}

function frame(now: number) {
  const dt = Math.min(0.25, Math.max(0, (now - last) / 1000))
  last = now

  const world = advance(dt)
  if (latest) noticeChanges(latest, now)
  fx.update(dt)
  if (world && latest?.phase === 'play' && !latest.paused) fx.emitTrails(dt, world.planes.map((p, i) => ({ ...p, side: i as Side })))
  syncAudio(world)
  renderer.draw(latest && world ? { ...latest, ...world } : null, localSide, now / 1000, fx)
  updateOverlay(now)

  const live = !!world && !!latest && inMatch(latest)
  const flying = live && !latest!.paused && latest!.planes[localSide]!.active
  if (document.body.classList.contains('playing') !== flying) controls.reset()
  document.body.classList.toggle('playing', flying)
  document.body.classList.toggle('inmatch', live)

  requestAnimationFrame(frame)
}

// Wait for the sprite/background images (tiny local assets), then start drawing.
await artReady
syncFromLocation()
requestAnimationFrame(frame)
