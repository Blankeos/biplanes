# BIPLANES

An 8-bit **2-4 player** biplane dogfight that runs in the phone browser. No install, no accounts, no server game state: one phone hosts the match and the other phones join over direct WebRTC data channels. PeerJS's public broker only does the handshake (and Google STUN helps phones find each other); there is no TURN relay and no game server — if the phones can't reach each other directly, they can't play.

Inspired by **Bluetooth Biplanes** (Morpheme, 2004): top-down flight physics in a sideways-view arena.

## Play

Open the live URL: tap **HOST GAME** on one phone (RED), then let up to 3 more phones scan the QR, tap SHARE LINK, or open the URL and tap **JOIN WITH CODE** to type the room code (BLUE / GREEN / PURPLE). The host taps **START** once at least 2 pilots are in. Tap the room code to copy it. Every lobby/wait/result screen has a **HOME** button, and during a match the exit button next to mute asks before leaving — navigation is client-side, no page reloads.

- **Fly:** drag anywhere on the left half (or arrows / WASD). The plane always flies forward and turns toward your thumb, in any direction; a full reversal always climbs.
- **Shoot:** hold anywhere on the right half (or Space / J).
- **Edges:** planes wrap left/right; the top edge bounces you back down; bullets wrap left/right but stop at the top and ground.
- **Crash:** flying down into the ground explodes your plane, bails out the pilot and costs you a point (never below 0).
- **Rules:** 3 hits downs a plane; the pilot bails out and parachutes down to the ground. Shooting a parachuting pilot pops the chute for a bonus point. First to **5 points** wins. Downed planes respawn with a short shield.
- **Mid-match joins** watch until the next match. Drop out and come back on the same phone and you keep your plane and score. A match freezes when fewer than 2 pilots are left, or when the host switches away from the game, and resumes with a short countdown; the host can also take a frozen or finished match back to the LOBBY.

Same Wi-Fi is the most reliable path (no NAT in the way); across networks it works only when direct hole-punching succeeds.

## Run it locally

```sh
bun install
bun run dev
```

It prints a `lan` URL such as `http://192.168.1.20:5758`. Open it on the laptop, then scan the QR with the phones. Same Wi-Fi required.

## Cloudflare (static assets only)

Live: https://biplanes.carloantonioct.workers.dev

```sh
bun run deploy   # builds the client into dist/ and runs wrangler deploy
```

## Dev

```sh
bun test          # rules, seats, and prediction over a simulated bad network
bun run typecheck
```

## How it works

- `client/room.ts`: a bare URL creates a 4-letter room code and becomes the host; `?r=CODE` joins it.
- `shared/physics.ts`: all movement (planes, bullets, pilots) in fixed 60 Hz ticks. The host and every guest run this same code.
- `server/game.ts`: the rules (hits, scores, respawns, freezing), running in the host's tab. Each guest's inputs are queued and played one per tick; snapshots say which input was played last.
- `client/predict.ts`: on every snapshot a guest flies the host's world forward through the inputs the host hasn't played yet. Its own plane answers instantly, and rivals are drawn where its shots will really meet them. Corrections fade in over about a tenth of a second.
- `server/hub.ts`: seats (a phone keeps its seat when it drops), 30 Hz snapshots, and the 2.5 s silence timeout.
- `client/net.ts`: `HostNet` claims `biplanes-CODE` on the broker, `GuestNet` calls it. Two data channels per guest: a reliable one for joining and events, and one that drops late packets for snapshots and inputs. `PEER_OPTS` drops PeerJS's TURN relay fallback (STUN only).
- `client/audio.ts`: all sounds and the battle loop are synthesized with WebAudio square/triangle/noise waves. No audio files.
- `client/render.ts` + `client/art.ts` + `client/font.ts`: 256x192 pixel canvas scaled with `image-rendering: pixelated`, hand-drawn sprite maps (rotated to 32 headings, always pilot side up), parachuting pilots and a 5x7 bitmap font.
- `client/fx.ts`: big red pixel fireballs, embers, smoke trails (denser in tight turns) and screen flash/shake.
