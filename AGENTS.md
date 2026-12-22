# biplanes

8-bit **2-4 player** biplane dogfight, inspired by Bluetooth Biplanes (Morpheme, 2004). Peer to peer: the host phone's browser runs the Game (PeerJS + WebRTC), vanilla TS client, 256x192 pixel canvas.

- `bun run dev` serves the client on :5758 (PORT to change), bound to 0.0.0.0 so phones on the same Wi-Fi can open it; the lobby QR points there via `/api/lan`. Bare URL = host (`?r=CODE` kept in the address bar); `?r=CODE` = guest. PeerJS's free broker only introduces the phones; data flows phone to phone. `PEER_OPTS` in `client/net.ts` intentionally overrides PeerJS's default ICE config to drop its TURN relay fallback (STUN only) — do not add TURN back.
- Prod is Cloudflare static assets only (no Worker): `scripts/build.sh` bundles `client/index.html` into `dist/`; `bun run deploy`. If wrangler says not logged in, run it with `XDG_CONFIG_HOME=~/.config`.
- `shared/protocol.ts` is the wire contract. Up to 4 sides: 0 = host (RED), 1-3 = guests (BLUE/GREEN/PURPLE). `shared/physics.ts` is top-down flight in a sideways arena: the plane always flies forward, turns toward the pad direction, and wraps around every edge of `PLAY` (below the HUD strip). Shared with the client's local prediction — keep both in sync. Collisions use torus distance; bullets wrap too.
- `server/game.ts` is authoritative: planes, bullets, pilots, scores, connected/active sides, phases (`wait` -> `count` -> `play` -> `over`). Host sends `{t:'start'}` to start/rematch (needs >=2 connected). Guests send `{t:'ready'}` in `over` (shown on host). Joining mid-match = spectator (`active[side]=false`) until next round. A guest drop in play deactivates them if >=2 active pilots remain, otherwise play pauses until they return.
- `server/hub.ts` owns the 30 Hz broadcast loop and per-guest liveness (guests ping every 500ms; host drops after 2.5s). On join the hub sends `{t:'you', side}` before the first state.
- Guest inputs: sent every 50ms while count/play plus on change; host ignores stale inputs after 0.45s.
- `bun test` covers game rules. `bun run typecheck` before committing.
- All sound is synthesized with WebAudio (`client/audio.ts`); never add recorded samples.
- UI rules: NES-flat colors, pixel font (Press Start 2P for DOM, bitmap font in canvas), terse copy, no scrolling page, no website feel. Portrait puts the 4:3 screen on top and controls/panels below; landscape fills the screen with controls in the corners. Mute sits below the screen in portrait so it never covers the HUD. On short portrait screens (<=700px tall) the lobby QR shrinks and the share button hides so the panel fits without scrolling.
- For two-browser P2P QA with agent-browser on this Mac, launch both with `--args "--disable-features=WebRtcHideLocalIpsWithMdns"` or ICE stays in `checking`.
