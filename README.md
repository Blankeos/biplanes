# BIPLANES

An 8-bit **2-4 player** biplane dogfight that runs in the phone browser. No install, no accounts, no server game state: one phone hosts the match and the other phones join over direct WebRTC data channels. PeerJS's public broker only does the handshake (and Google STUN helps phones find each other); there is no TURN relay and no game server — if the phones can't reach each other directly, they can't play.

Inspired by **Bluetooth Biplanes** (Morpheme, 2004): top-down flight physics in a sideways-view arena.

## Play

Open the live URL: tap **HOST GAME** on one phone (RED), then let up to 3 more phones scan the QR, tap SHARE LINK, or open the URL and tap **JOIN WITH CODE** to type the room code (BLUE / GREEN / PURPLE). The host taps **START** once at least 2 pilots are in. Tap the room code to copy it. Every lobby/wait/result screen has a **HOME** button, and during a match the exit button next to mute asks before leaving — navigation is client-side, no page reloads.

- **Fly:** drag the left pad (or arrows / WASD). The plane always flies forward and turns toward the pad direction — hold a direction to loop and paint a smoke ring.
- **Shoot:** hold FIRE (or Space / J).
- **Edges:** planes wrap left/right; the top edge bounces you back down; bullets wrap left/right but stop at the top and ground.
- **Crash:** flying down into the ground explodes your plane, bails out the pilot and costs you a point (never below 0).
- **Rules:** 3 hits downs a plane; the pilot bails out and parachutes down to the ground. Shooting a parachuting pilot pops the chute for a bonus point. First to **5 points** wins. Downed planes respawn with a short shield.
- **Mid-match joins** watch as spectators until the next round. If a pilot drops, a 2-player duel pauses until they reconnect; with 3-4 pilots the rest of the dogfight carries on.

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
bun test          # game rules
bun run typecheck
```

## How it works

- `client/room.ts`: a bare URL creates a 4-letter room code and becomes the host; `?r=CODE` joins it.
- `client/net.ts`: host claims `new Peer('biplanes-CODE')` and accepts up to three guests. `PEER_OPTS` overrides PeerJS's default ICE config to drop its TURN relay fallback (STUN only). Data flows phone-to-phone after the handshake.
- `server/game.ts`: authoritative simulation (4 planes, bullets, hits, pilots, scoring) running in the host's tab. `shared/physics.ts` is the same angle-based flight and wrapping code used by the client for instant local prediction.
- `server/hub.ts`: wires the host loopback and up to three guest sockets to the game, assigns sides (with a `you` message), broadcasts 30 Hz snapshots + one-shot events, and drops silent guests via a 500ms ping / 2.5s timeout.
- `client/audio.ts`: all sounds and the battle loop are synthesized with WebAudio square/triangle/noise waves. No audio files.
- `client/render.ts` + `client/art.ts` + `client/font.ts`: 256x192 pixel canvas scaled with `image-rendering: pixelated`, hand-drawn sprite maps (rotated to 32 headings), parachuting pilots and a 5x7 bitmap font.
- `client/fx.ts`: big red pixel fireballs, embers, smoke trails (denser in tight turns) and screen flash/shake.
