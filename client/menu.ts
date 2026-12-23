// The one menu. A screen says what it wants on it; this turns that into DOM and reports the presses.
import QRCode from 'qrcode'

export interface MenuButton {
  /** Which action it runs. */
  do: string
  label: string
  /** The one yellow button. */
  main?: boolean
  off?: boolean
}

export interface Menu {
  /** Changes when this is a different screen, which moves the focus. */
  id: string
  title?: string
  note?: string
  /** The note is waiting for something. */
  busy?: boolean
  /** Shows the code big; with a link, next to its QR. */
  code?: string
  link?: string
  /** Asks for a room code. */
  input?: boolean
  buttons: MenuButton[]
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const menuEl = $('menu')
const titleEl = $('menu-title')
const noteEl = $('menu-note')
const codeEl = $('menu-code')
const qrEl = $<HTMLCanvasElement>('menu-qr')
const buttonsEl = $('menu-buttons')
const sayEl = $('say')
export const codeInput = $<HTMLInputElement>('menu-input')

let shown: string | undefined
let drawnLink = ''
/** Whether to put the focus on the first button of a new menu: only for people using it. */
let keyboard = false
addEventListener('keydown', () => (keyboard = true), true)
addEventListener('pointerdown', () => (keyboard = false), true)

/** The QR in the same pixels as everything else: a whole number of them per module. */
function drawQR(link: string) {
  if (link === drawnLink) return
  drawnLink = link
  const { size, data } = QRCode.create(link, { errorCorrectionLevel: 'M' }).modules
  qrEl.width = qrEl.height = size + 4
  qrEl.style.setProperty('--modules', String(size + 4))
  const ctx = qrEl.getContext('2d')!
  ctx.fillStyle = '#fcfcfc'
  ctx.fillRect(0, 0, size + 4, size + 4)
  ctx.fillStyle = '#101018'
  data.forEach((on, i) => on && ctx.fillRect(2 + (i % size), 2 + Math.floor(i / size), 1, 1))
}

function setText(el: HTMLElement, text = '') {
  if (el.textContent !== text) el.textContent = text
}

function showButtons(buttons: MenuButton[]) {
  const same = buttons.length === buttonsEl.children.length && buttons.every((b, i) => (buttonsEl.children[i] as HTMLElement).dataset.do === b.do)
  if (!same) {
    buttonsEl.replaceChildren(
      ...buttons.map((b) => {
        const el = document.createElement('button')
        el.type = 'button'
        el.className = b.main ? 'btn main' : 'btn'
        el.dataset.do = b.do
        return el
      }),
    )
  }
  buttons.forEach((b, i) => {
    const el = buttonsEl.children[i] as HTMLButtonElement
    setText(el, b.label)
    el.disabled = !!b.off
  })
}

/** Cheap to call every frame: only touches what changed. */
export function showMenu(menu: Menu | null) {
  const moved = menu?.id !== shown
  shown = menu?.id
  menuEl.hidden = !menu
  document.body.classList.toggle('menu-open', !!menu)
  if (!menu) {
    if (moved) (document.activeElement as HTMLElement | null)?.blur()
    return
  }
  menuEl.dataset.id = menu.id
  setText(titleEl, menu.title)
  setText(noteEl, menu.note)
  noteEl.classList.toggle('busy', !!menu.busy)
  setText(codeEl, menu.code)
  codeEl.hidden = !menu.code
  qrEl.hidden = !menu.link
  if (menu.link) drawQR(menu.link)
  codeInput.hidden = !menu.input
  showButtons(menu.buttons)
  if (!moved) return
  if (menu.input) codeInput.focus({ preventScroll: true })
  else if (keyboard) buttonsEl.querySelector<HTMLElement>('button:not(:disabled)')?.focus({ preventScroll: true })
}

/** For screen readers: what the canvas shows. */
export const say = (text: string) => setText(sayEl, text)

export function onPress(run: (action: string) => void) {
  document.addEventListener('click', (e) => {
    const button = (e.target as Element).closest<HTMLButtonElement>('button[data-do]')
    if (button && !button.disabled) run(button.dataset.do!)
  })
  // A trigger still held when a menu opens must not press the button under it.
  addEventListener('keydown', (e: KeyboardEvent) => e.repeat && e.target instanceof HTMLButtonElement && e.preventDefault())
}
