# BIPLANES

An 8-bit two-player biplane dogfight that runs in the phone browser. No install, no accounts, no server game state: one phone hosts the match and the other joins over a direct WebRTC data channel. PeerJS's public broker only does the handshake (and Google STUN helps phones find each other); there is no TURN relay and no game server — if the phones can't reach each other directly, they can't play.

- **Fly:** drag the left pad (or arrows / WASD on a keyboard).
- **Shoot:** hold FIRE (or Space / J).
- **Rules:** 3 hits downs a plane, first to 5 kills wins. Downed planes respawn with a short shield.

## Play

Open the live URL on one phone, scan the QR with the other (or tap SHARE LINK). Same Wi-Fi is the most reliable path (no NAT in the way); across networks it works only when direct hole-punching succeeds.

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
- `client/net.ts`: host claims `new Peer('biplanes-CODE')`, guest connects to it. Data flows phone-to-phone after the handshake.
- `server/game.ts`: authoritative simulation (planes, bullets, hits, rounds) running in the host's tab. `shared/physics.ts` is the same movement code used by the client for instant local prediction.
- `server/hub.ts`: wires the host loopback and guest socket to the game; 30 Hz snapshots, event messages for sounds/particles, ping-based liveness.
- `client/audio.ts`: all sounds and the battle loop are synthesized with WebAudio square/triangle/noise waves. No audio files.
- `client/render.ts` + `client/art.ts` + `client/font.ts`: 256x192 pixel canvas scaled with `image-rendering: pixelated`, hand-drawn sprite maps and a 5x7 bitmap font.
