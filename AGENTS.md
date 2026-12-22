# biplanes

8-bit two-player biplane dogfight. Peer to peer: the host phone's browser runs the Game (PeerJS + WebRTC), vanilla TS client, 256x192 canvas.

- `bun run dev` serves the client on :5758 (PORT to change), bound to 0.0.0.0 so phones on the same Wi-Fi can open it; the lobby QR points there via `/api/lan`. Bare URL = host (`?r=CODE` kept in the address bar); `?r=CODE` = guest. PeerJS's free broker only introduces the phones; data flows phone to phone. `PEER_OPTS` in `client/net.ts` intentionally overrides PeerJS's default ICE config to drop its TURN relay fallback (STUN only) — do not add TURN back.
- Prod is Cloudflare static assets only (no Worker): `scripts/build.sh` bundles `client/index.html` into `dist/`; `bun run deploy`. If wrangler says not logged in, run it with `XDG_CONFIG_HOME=~/.config`.
- `shared/protocol.ts` is the wire contract. `server/game.ts` is authoritative; `shared/physics.ts` is shared with the client's local prediction (keep both in sync). `server/hub.ts` owns the 30 Hz broadcast loop, snapshot interpolation timestamps and guest liveness (guest pings every 500ms; host drops it after 2.5s).
- Guest inputs: sent every 50ms while count/play plus on change; host ignores stale inputs after 0.45s. First join starts a 2s countdown; both must tap REMATCH after a win.
- `bun test` covers game rules. `bun run typecheck` before committing.
- All sound is synthesized with WebAudio (`client/audio.ts`); never add recorded samples.
- UI rules: NES-flat colors, pixel font (Press Start 2P for DOM, bitmap font in canvas), almost no text, no scrolling, no website feel. Portrait puts the 4:3 screen on top and controls below; landscape fills the screen with controls in the corners. Mute button sits below the screen in portrait so it never covers the HUD.
