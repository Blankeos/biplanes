// BIPLANES. This file runs the show: which game we are in, what happens in it, and which menu is up.
import '@fontsource/press-start-2p/latin-400.css'
import { RIVALS } from '../server/bot'
import { DT, MAX_PLAYERS, SCORE_TO_WIN, SIDES, type ByeReason, type ServerEvent, type Side, type Snapshot, type World } from '../shared/protocol'
import { SIDE_COLORS, loadArt } from './art'
import { Sfx } from './audio'
import { ICONS, drawControls, layout } from './chrome'
import { Fx } from './fx'
import { Controls } from './input'
import { codeInput, onPress, say, showMenu, type Menu } from './menu'
import { GuestNet, HostNet, SoloNet, type LocalNet, type NetHandlers } from './net'
import { Predictor, glide } from './predict'
import { Renderer, type Scene } from './render'
import { cleanCode, currentPlace, homeUrl, inviteUrl, joinUrlFor, newHostUrl, soloUrl, type Place } from './room'

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const canvas = (id: string) => $<HTMLCanvasElement>(id)

const renderer = new Renderer(canvas('game'))
const fx = new Fx()
const sfx = new Sfx()
const controls = new Controls()
const calm = matchMedia('(prefers-reduced-motion: reduce)')

/** Names this phone, so a room can give it its seat back. */
function deviceId() {
  const key = 'biplanes.id'
  let id = localStorage.getItem(key)
  if (!id || !/^[\w-]{6,40}$/.test(id)) {
    id = 'd-' + Array.from(crypto.getRandomValues(new Uint8Array(14)), (x) => (x % 36).toString(36)).join('')
    localStorage.setItem(key, id)
  }
  return id
}

// ---- the game we are in ----

/** Everything that starts over when we go somewhere else. */
const fresh = () => ({
  place: { is: 'home' } as Place,
  /** One of these runs the game or connects to it; neither at home. */
  local: null as LocalNet | null,
  guest: null as GuestNet | null,
  /** A guest's running guess of the world; exists once the host has given us a seat. */
  predictor: null as Predictor | null,
  /** Seconds since a guest's last tick. */
  since: 0,
  you: 0 as Side,
  latest: null as Snapshot | null,
  invite: '',
  online: false,
  everOnline: false,
  bye: null as ByeReason | null,
  joinedAt: performance.now(),
  overAt: 0,
  /** What the previous frame saw, to notice changes. */
  before: { phase: null as Snapshot['phase'] | null, here: 0, best: 0 },
  leaving: false,
  flash: { text: '', until: 0 },
})
let at = fresh()
let joining = false
/** How far up the ladder the solo player is. */
let rung = 0

function quit() {
  at.local?.destroy()
  at.guest?.destroy()
  at = fresh()
  controls.reset()
  fx.reset()
}

function enter(place: Place) {
  quit()
  at.place = place
  joining = false
  if (place.is === 'solo') at.local = new SoloNet(RIVALS[rung]!, handlers)
  else if (place.is === 'room') {
    if (place.host) at.local = new HostNet(place.code, handlers)
    else at.guest = new GuestNet(place.code, handlers, deviceId())
    const mine = at
    inviteUrl(place.code).then((url) => (mine.invite = url))
  }
  if (at.local) at.local.hub.input = () => controls.get()
}

const goTo = (url: string) => {
  history.pushState(null, '', url)
  enter(currentPlace())
}
addEventListener('popstate', () => {
  rung = 0
  enter(currentPlace())
})

const handlers: NetHandlers = {
  state: (s) => {
    if (!at.predictor) return
    at.everOnline = true
    at.predictor.receive(s)
    at.latest = at.predictor.snap
  },
  you: (side) => {
    at.you = side
    at.predictor = new Predictor(side, (b) => shoot(side, b.x, b.y))
  },
  bye: (why) => {
    at.bye = why
    at.guest?.destroy()
    at.predictor = null
    at.latest = null
  },
  online: (on) => {
    at.online = on
  },
  event: happen,
}

// ---- what happens in it ----

const buzz = (pattern: number | number[]) => !calm.matches && navigator.vibrate?.(pattern)

function shoot(side: Side, x: number, y: number) {
  sfx.shoot(side === at.you)
  fx.muzzle(x, y)
}

function happen(e: ServerEvent) {
  switch (e.t) {
    case 'shoot':
      // A guest already saw and heard its own shot when it pulled the trigger.
      if (at.local || e.side !== at.you) shoot(e.side, e.x, e.y)
      break
    case 'hit':
      if (e.hp <= 0) break // the explosion says it all
      sfx.hit()
      fx.hit(e.x, e.y, e.on)
      if (e.on === at.you) buzz(25)
      break
    case 'boom':
      sfx.boom()
      fx.boom(e.x, e.y)
      if (e.points) fx.note(e.x, e.y, e.points > 0 ? '+1' : '-1', SIDE_COLORS[e.by ?? e.side].light)
      if (e.side === at.you) buzz([40, 35, 80])
      break
    case 'pop':
      sfx.pop()
      fx.hit(e.x, e.y)
      if (e.on === at.you) buzz(18)
      break
    case 'eject':
      sfx.eject()
      fx.puff(e.x, e.y)
      break
    case 'chute':
      sfx.chute()
      fx.puff(e.x, e.y - 20)
      break
    case 'splat':
      sfx.splat()
      fx.puff(e.x, e.y - 3)
      if (e.points) fx.note(e.x, e.y, e.points > 0 ? '+1' : '-1', SIDE_COLORS[e.by ?? e.side].light)
      if (e.side === at.you) buzz([40, 35, 80])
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

/** React to what changed since the last frame. */
function notice(s: Snapshot, now: number) {
  const { before } = at
  const here = s.connected.filter(Boolean).length
  if (before.here && here > before.here) sfx.join()
  before.here = here

  const best = Math.max(...s.scores)
  if (s.phase === 'play' && best > before.best && best === SCORE_TO_WIN - 1) renderer.announce('MATCH POINT', now / 1000)
  before.best = best

  if (s.phase === before.phase) return
  if (s.phase === 'over' && before.phase === 'play') {
    at.overAt = now
    if (s.winner === at.you) sfx.win()
    else sfx.lose()
  }
  if (s.phase === 'count' && before.phase !== 'play') fx.reset()
  before.phase = s.phase
}

// ---- menus ----

const BYE: Record<ByeReason, string> = { closed: 'THE HOST LEFT', full: 'ROOM IS FULL', moved: 'OPEN IN ANOTHER TAB' }
/** Let the last explosion play out before the win scene. */
const WIN_DELAY = 1100

const flying = (s: Snapshot | null) => !!s && (s.phase === 'count' || s.phase === 'play')
const home = { do: 'home', label: 'HOME' }

function menuFor(now: number): Menu | null {
  const { place, latest: s } = at
  const flash = now < at.flash.until ? at.flash.text : ''
  if (place.is === 'home') {
    if (joining) {
      return {
        id: 'join',
        title: 'JOIN GAME',
        input: true,
        note: flash,
        buttons: [
          { do: 'enter-code', label: 'JOIN', main: true },
          { do: 'back', label: 'BACK' },
        ],
      }
    }
    return {
      id: 'home',
      title: '1-4 PILOTS',
      buttons: [
        { do: 'host', label: 'HOST GAME', main: true },
        { do: 'join', label: 'JOIN' },
        { do: 'solo', label: 'SOLO' },
      ],
    }
  }

  if (at.guest && (at.bye || !at.online || !s || s.paused)) {
    const { code } = place as Place & { is: 'room' }
    if (at.bye) return { id: 'connect', title: 'GAME OVER', note: BYE[at.bye], buttons: [home] }
    if (at.online && s) return { id: 'connect', title: 'MATCH PAUSED', note: s.away ? 'HOST IS AWAY' : 'A PILOT DROPPED OUT', busy: true, buttons: [home] }
    const slow = now - at.joinedAt > 6000 && !at.everOnline
    return { id: 'connect', title: at.everOnline ? 'CONNECTION LOST' : 'JOINING', code, note: slow ? 'CHECK CODE AND WIFI' : 'CALLING THE HOST', busy: true, buttons: [home] }
  }
  if (!s) return null

  if (at.leaving && flying(s)) {
    return {
      id: 'leave',
      title: place.is === 'solo' ? 'PAUSED' : 'LEAVE MATCH?',
      buttons: [
        { do: 'stay', label: place.is === 'solo' ? 'RESUME' : 'STAY', main: true },
        { do: 'home', label: 'LEAVE' },
      ],
    }
  }
  at.leaving = false

  if (at.local && place.is === 'room' && (s.phase === 'wait' || s.paused)) {
    const here = s.connected.filter(Boolean).length
    const waiting = s.phase === 'wait'
    return {
      id: 'room',
      title: waiting ? 'SCAN TO JOIN' : 'PILOT DROPPED OUT',
      code: place.code,
      link: at.invite,
      note: flash || (!at.online ? 'OPENING ROOM' : waiting ? `${here}/${MAX_PLAYERS} PILOTS` : 'WAITING'),
      busy: !flash && (!at.online || !waiting),
      buttons: [waiting ? { do: 'start', label: 'START', main: true, off: here < 2 } : { do: 'lobby', label: 'LOBBY', main: true }, { do: 'share', label: 'SHARE' }, home],
    }
  }
  if (s.phase === 'wait') return { id: 'wait', title: `YOU ARE ${SIDE_COLORS[at.you].name}`, note: 'HOST STARTS THE MATCH', busy: true, buttons: [home] }
  if (!won(now)) return null

  if (place.is === 'solo') {
    const next = s.winner === at.you && rung < RIVALS.length - 1
    return {
      id: 'result',
      title: s.winner !== at.you ? '' : next ? `NEXT UP: ${RIVALS[rung + 1]!.name}` : 'ACE OF ACES',
      buttons: [next ? { do: 'next', label: 'NEXT RIVAL', main: true } : { do: 'start', label: s.winner === at.you ? 'PLAY AGAIN' : 'TRY AGAIN', main: true }, home],
    }
  }
  if (at.local) {
    const ready = SIDES.filter((side) => side && s.connected[side] && s.ready[side]).map((side) => SIDE_COLORS[side].name)
    const enough = s.connected.filter(Boolean).length >= 2
    return {
      id: 'result',
      title: !enough ? 'EVERYONE LEFT' : ready.length ? `${ready.join(' + ')} READY` : '',
      buttons: [{ do: 'start', label: 'REMATCH', main: true, off: !enough }, { do: 'lobby', label: 'LOBBY' }, home],
    }
  }
  const ready = s.ready[at.you]
  return { id: 'result', title: ready ? 'WAITING FOR HOST' : '', buttons: [{ do: 'ready', label: ready ? 'READY!' : 'REMATCH', main: true, off: ready }, home] }
}

const won = (now: number) => at.latest?.phase === 'over' && at.latest.winner !== null && now - at.overAt > WIN_DELAY

function flash(text: string) {
  at.flash = { text, until: performance.now() + 1600 }
}
async function copy(text: string, done: string) {
  await navigator.clipboard.writeText(text).then(
    () => flash(done),
    () => flash('COPY FAILED'),
  )
}

function leaveMenu(open: boolean) {
  at.leaving = open
  controls.reset()
  if (at.place.is === 'solo') at.local!.hub.setAway(open) // no one else is waiting: stop the clock
}

function enterCode() {
  const code = cleanCode(codeInput.value)
  if (code.length < 4) return flash('4 LETTERS PLEASE')
  codeInput.value = ''
  goTo(joinUrlFor(code))
}

const actions: Record<string, () => void> = {
  host: () => goTo(newHostUrl()),
  join: () => (joining = true),
  back: () => (joining = false),
  'enter-code': enterCode,
  solo: () => {
    rung = 0
    goTo(soloUrl())
  },
  next: () => {
    rung++
    enter(at.place)
  },
  home: () => goTo(homeUrl()),
  start: () => at.local?.send({ t: 'start' }),
  lobby: () => at.local?.send({ t: 'lobby' }),
  ready: () => at.guest?.send({ t: 'ready' }),
  'ask-leave': () => leaveMenu(true),
  stay: () => leaveMenu(false),
  copy: () => copy((at.place as Place & { is: 'room' }).code, 'CODE COPIED'),
  share: () => {
    if (!navigator.share) return copy(at.invite, 'LINK COPIED')
    navigator.share({ title: 'BIPLANES', text: 'Join my dogfight!', url: at.invite }).catch(() => {})
  },
  mute: () => {
    sfx.toggleMute()
    showMute()
  },
}
onPress((action) => {
  sfx.unlock()
  actions[action]?.()
  sfx.ui()
})

codeInput.addEventListener('input', () => {
  const clean = cleanCode(codeInput.value)
  if (codeInput.value !== clean) codeInput.value = clean
})
codeInput.addEventListener('keydown', (e) => e.key === 'Enter' && enterCode())
addEventListener('keydown', (e: KeyboardEvent) => {
  if (e.key !== 'Escape' || e.repeat) return
  if (joining) joining = false
  else if (flying(at.latest)) leaveMenu(!at.leaving)
})

function showMute() {
  $('mute').innerHTML = sfx.muted ? ICONS.muted : ICONS.sound
  $('mute').setAttribute('aria-label', sfx.muted ? 'unmute sound' : 'mute sound')
}

// ---- every frame ----

/** Run the ticks that are due and return the world as it looks right now. */
function advance(dt: number): World | null {
  if (at.local) {
    // Coming back to the tab must not start the match behind the menu.
    if (at.leaving && at.place.is === 'solo') at.local.hub.setAway(true)
    const rest = at.local.hub.advance()
    const s = (at.latest = at.local.hub.game.snapshot())
    return glide(s, s.inputs, s.phase === 'play' && !s.paused ? rest : 0)
  }
  if (!at.guest || !at.predictor || !at.online) return null
  for (at.since += dt; at.since >= DT; at.since -= DT) {
    const msg = at.predictor.tick(controls.get())
    if (msg) at.guest.send(msg)
  }
  return at.predictor.view(at.since)
}

const touch = matchMedia('(any-pointer: coarse)')

function sceneFor(world: World | null, now: number): Scene {
  const { latest: s, you } = at
  if (!s || !world) return { is: 'title' }
  if (s.phase === 'wait') return { is: 'runway', here: s.connected, you }
  const view = { ...s, ...world }
  const rival = at.place.is === 'solo' ? RIVALS[rung]!.name : undefined
  if (won(now)) return { is: 'win', view, you, rival }
  const help = !controls.learned && s.planes[you]!.active && !s.paused ? (touch.matches ? 'LEFT: FLY  RIGHT: FIRE' : 'ARROWS: FLY  SPACE: FIRE') : undefined
  return { is: 'match', view, you, rival, help, helpUp: !touch.matches }
}

function describe(scene: Scene): string {
  if (scene.is === 'runway') return `On the runway: ${SIDES.filter((s) => scene.here[s]).map((s) => SIDE_COLORS[s].name).join(', ')}`
  if (scene.is === 'win') return scene.view.winner === scene.you ? 'You win!' : `${scene.rival ?? SIDE_COLORS[scene.view.winner!].name} wins!`
  return ''
}

function makeSound(world: World | null) {
  const s = at.latest
  const on = !!world && s?.phase === 'play' && !s.paused
  const mine = world?.planes[at.you]
  sfx.music(on, on && Math.max(...s.scores) === SCORE_TO_WIN - 1)
  const inside = on && !!mine?.alive && !mine.empty
  sfx.engine(inside, mine?.speed)
  if (inside && mine.stalled) sfx.stall()
}

/** What the eject key does right now, and whether it had better be soon. */
function showEject(world: World) {
  const p = world.planes[at.you]!
  const out = world.pilots.find((o) => o.side === at.you)
  const falling = !!out && !out.chute && !out.popped && !out.landed
  const key = $('eject')
  key.classList.toggle('off', !falling && (!p.alive || p.empty || p.rolling))
  key.classList.toggle('urgent', falling || (p.alive && !p.empty && p.hp === 1))
  const label = (touch.matches ? '' : 'E: ') + (falling ? 'CHUTE' : 'EJECT')
  if (key.dataset.label === label) return
  key.dataset.label = label
  key.innerHTML = ICONS.chute + label
}

let last = performance.now()
function frame(now: number) {
  const dt = Math.min(0.25, Math.max(0, (now - last) / 1000))
  last = now

  const world = advance(dt)
  const s = at.latest
  if (s) notice(s, now)
  const scene = sceneFor(world, now)
  fx.update(dt, s?.phase === 'play' && !s.paused ? world?.planes : [])
  if (scene.is === 'win') fx.confetti(dt, scene.view.winner!)
  makeSound(world)
  renderer.draw(scene, now / 1000, fx)
  say(describe(scene))
  showMenu(menuFor(now))

  const inMatch = !!world && flying(s)
  const playing = inMatch && !s!.paused && s!.planes[at.you]!.active
  if (document.body.classList.contains('playing') !== playing) controls.reset()
  document.body.classList.toggle('playing', playing)
  if (playing) showEject(world)
  document.body.classList.toggle('inmatch', inMatch)
  requestAnimationFrame(frame)
}

// ---- go ----

function resize() {
  const { roomForMenu } = layout(canvas('ground'))
  document.body.classList.toggle('roomy', roomForMenu > 200 && innerHeight > innerWidth)
}
addEventListener('resize', resize)
// Browsers only let sound start from a touch or a key.
for (const type of ['pointerdown', 'pointerup', 'touchend', 'keydown']) addEventListener(type, () => sfx.unlock())

$('leave').innerHTML = ICONS.exit
showMute()
drawControls({ pad: canvas('pad-base'), knob: canvas('knob-art'), fire: canvas('fire-art') })
resize()
await loadArt()
enter(currentPlace())
requestAnimationFrame(frame)
