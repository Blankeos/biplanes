// Room codes live in the URL (?r=ABCD). Navigation is client-side (history.pushState): no page reloads.
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ'
const HOST_KEY = 'biplanes:host:'

export function makeRoomCode(): string {
  const b = crypto.getRandomValues(new Uint8Array(4))
  return Array.from(b, (x) => ALPHABET[x % ALPHABET.length]).join('')
}

export function hostKey(code: string): string {
  return HOST_KEY + code
}

export function isHostCode(code: string): boolean {
  return sessionStorage.getItem(HOST_KEY + code) === '1'
}

/** Make a fresh room code, remember this tab is its host, and return its URL. */
export function newHostUrl(): string {
  const code = makeRoomCode()
  sessionStorage.setItem(HOST_KEY + code, '1')
  return joinUrlFor(code)
}

export function joinUrlFor(code: string): string {
  return `${location.origin}${location.pathname}?r=${code}`
}

export function homeUrl(): string {
  return location.pathname
}

/** Read the current URL: room code (or null for home) and whether this tab hosts it. */
export function parseRoom(): { code: string | null; host: boolean } {
  const url = new URL(location.href)
  const code = (url.searchParams.get('r') ?? '').toUpperCase()
  if (!/^[A-Z0-9]{3,8}$/.test(code)) return { code: null, host: false }
  return { code, host: isHostCode(code) }
}
