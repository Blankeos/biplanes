// Where we are lives in the URL: ?r=ABCD is a room, ?solo the solo game, neither is home.
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ'
const HOST_KEY = 'biplanes:host:'

function makeRoomCode(): string {
  const b = crypto.getRandomValues(new Uint8Array(4))
  return Array.from(b, (x) => ALPHABET[x % ALPHABET.length]).join('')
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

export const homeUrl = () => location.pathname
export const soloUrl = () => `${location.pathname}?solo`

/** What is on show: the solo game, a room (and whether this tab hosts it), or home. */
export type Place = { is: 'home' } | { is: 'solo' } | { is: 'room'; code: string; host: boolean }

export function currentPlace(): Place {
  const query = new URL(location.href).searchParams
  if (query.has('solo')) return { is: 'solo' }
  const code = (query.get('r') ?? '').toUpperCase()
  if (!/^[A-Z0-9]{3,8}$/.test(code)) return { is: 'home' }
  return { is: 'room', code, host: sessionStorage.getItem(HOST_KEY + code) === '1' }
}

/** A typed code, or one fished out of a pasted invite link. */
export function cleanCode(raw: string): string {
  const code = raw.match(/[?&]r=([A-Za-z0-9]{3,8})/)?.[1] ?? raw
  return code.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4)
}

/** The link other phones open. On localhost that has to be this machine's address on the Wi-Fi. */
export async function inviteUrl(code: string): Promise<string> {
  if (/^(localhost|127\.0\.0\.1|\[?::1\]?|0\.0\.0\.0)$/.test(location.hostname)) {
    try {
      const { ips, port } = (await (await fetch('/api/lan')).json()) as { ips: string[]; port: number }
      if (ips[0]) return `http://${ips[0]}:${port}/?r=${code}`
    } catch {}
  }
  return joinUrlFor(code)
}
