# BIPLANES

An 8-bit biplane dogfight for the phone browser. Fly solo against three rivals, or put 2 to 4 phones in one sky. No install, no accounts, no game server.

**Play: https://biplanes.carloantonioct.workers.dev**

- **SOLO** takes you through the Rookie, the Veteran and the Ace.
- **HOST GAME** shows a QR code. The others scan it, or tap **JOIN** and type the room code. The host starts.

## Rules

First to **10** wins. The sides wrap around, the top edge is a ceiling, and the ground and the hangar are crashes.

- **Take off:** you start parked. Touch the stick and the throttle opens; steer up.
- **Fly:** drag on the left half (or arrows / WASD). Climbing costs speed and diving earns it. Climb too steeply for too long and the plane stalls: the nose drops until it has speed again.
- **Fire:** hold the right half (or Space). One hit smokes, two burn, three destroy: 1 point. You are shielded after takeoff until you shoot.
- **EJECT** (or E) gets you out of a doomed plane, and nobody scores for it. Press again for the parachute, steer, land, and run to the hangar for a new plane. That beats the 3.5 seconds a death costs.
- Pilots can be shot, in the air or on foot: 1 point. Shoot the chute away and the fall does it for you.
- Crashing, or landing without a chute, costs you a point. Never below 0.

Esc pauses a solo game, or asks before leaving a match. Dropped out? Come back on the same phone and you keep your score.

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
| `server/bot.ts` | The solo rivals. They work the same stick and buttons as a player. |
| `client/net.ts` | Solo, host and guest connections (PeerJS, WebRTC). |
| `client/predict.ts` | What a guest sees between snapshots: the host's world, flown forward through the guest's own inputs. |
| `client/main.ts` | Which game we are in, what happens in it, which menu is up. |
| `client/render.ts`, `fx.ts`, `art.ts`, `font.ts` | The 256x192 screen. |
| `client/menu.ts`, `chrome.ts`, `style.css` | The menu, keys and controls around it, in the same pixels. |

PeerJS's public broker introduces the phones and Google's STUN server helps them find each other. After that no server is involved, and there is no relay to fall back on.

Inspired by *Bluetooth Biplanes* (Morpheme, 2004). The rules follow its spirit; code, art, sound and numbers are our own. Type: Press Start 2P (SIL OFL).
