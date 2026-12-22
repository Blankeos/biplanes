// A duel is a short room code in the URL (?r=ABCD). A bare URL shows the home screen:
// host a new room (code generated, kept in the address bar) or type a friend's code to join.
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ'

function make() {
  const b = crypto.getRandomValues(new Uint8Array(4))
  return Array.from(b, (x) => ALPHABET[x % ALPHABET.length]).join('')
}

const HOST_KEY = 'biplanes:host:'

export const { roomCode, isHost, hasRoom } = (() => {
  const url = new URL(location.href)
  const code = (url.searchParams.get('r') ?? '').toUpperCase()
  if (!/^[A-Z0-9]{3,8}$/.test(code)) return { roomCode: '', isHost: false, hasRoom: false }
  const host = sessionStorage.getItem(HOST_KEY + code) === '1'
  return { roomCode: code, isHost: host, hasRoom: true }
})()

/** Make a fresh room code, remember that this tab is its host, and return the URL to open. */
export function hostUrl(): string {
  const code = make()
  sessionStorage.setItem(HOST_KEY + code, '1')
  return `${location.origin}${location.pathname}?r=${code}`
}

export function joinUrlFor(code: string): string {
  return `${location.origin}${location.pathname}?r=${code}`
}

export function homeUrl(): string {
  return location.pathname
}
