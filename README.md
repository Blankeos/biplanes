# BIPLANES

An 8-bit biplane dogfight for the phone browser. Fly solo against three rivals, or put 2 to 4 phones in one sky. No install, no accounts, no game server.

**Play: https://biplanes.carloantonioct.workers.dev**

- **SOLO** takes you through the Rookie, the Veteran and the Ace.
- **HOST GAME** shows a QR code. The others scan it, or tap **JOIN** and type the room code. The host starts.

## Rules

- **Fly:** drag on the left half (or arrows / WASD). The plane never stops; it turns toward your thumb.
- **Fire:** hold the right half (or Space). Esc pauses a solo game, or asks before leaving a match.
- Three hits down a plane: 1 point. Shooting the parachute too: 1 more. First to **5** wins.
- Flying into the ground costs a point. The top edge levels you out, the sides wrap around.
- Dropped out? Come back on the same phone and you keep your plane and score.

Phones connect directly to each other. The same Wi-Fi always works; across networks it depends on the routers.

## Develop

```sh
bun install
bun run dev        # prints a LAN address: open that one, so phones on the Wi-Fi can scan the QR
bun test
bun run typecheck
bun run deploy     # static files on Cloudflare
```

## How it fits together

| | |
|---|---|
| `shared/physics.ts` | How everything moves, in fixed 60 Hz ticks. Host and guests run the same code. |
| `server/game.ts` | The rules. Runs in the host's browser, despite the folder name. |
| `server/hub.ts` | Seats, 30 snapshots a second, timeouts. |
| `server/bot.ts` | The solo rivals. They work the same stick and trigger as a player. |
| `client/net.ts` | Solo, host and guest connections (PeerJS, WebRTC). |
| `client/predict.ts` | What a guest sees between snapshots: the host's world, flown forward through the guest's own inputs. |
| `client/main.ts` | Which game we are in, what happens in it, which menu is up. |
| `client/render.ts`, `fx.ts`, `art.ts`, `font.ts` | The 256x192 screen. |
| `client/menu.ts`, `chrome.ts`, `style.css` | The menu, keys and controls around it, in the same pixels. |

PeerJS's public broker introduces the phones and Google's STUN server helps them find each other. After that no server is involved, and there is no relay to fall back on.

Inspired by *Bluetooth Biplanes* (Morpheme, 2004). Code, art and sound are original. Type: Press Start 2P (SIL OFL).
