# biplanes

8-bit biplane dogfight for 1-4 phones: vanilla TS, one 256x192 canvas, WebRTC between browsers. README.md has the rules of the game and the file map.

## Run and check

- `bun run dev` serves on :5758 (`PORT` to change) on every interface. `bun test` and `bun run typecheck` before committing.
- Net or physics changes also need a real two-browser match. With agent-browser or Playwright on this Mac, launch both with `--disable-features=WebRtcHideLocalIpsWithMdns`, or ICE stays in `checking`.
- `bun run deploy` puts `dist/` on Cloudflare as static files, no Worker. If wrangler says not logged in, run it with `XDG_CONFIG_HOME=~/.config`.

## Simulation and net

- `shared/physics.ts` runs on the host and in every guest's prediction: no randomness, no clocks, and no branch that rounding can flip.
- `client/predict.ts` replays the inputs the host has not played yet on top of each snapshot. Never blend a plane toward a raw snapshot: that is the past, and it feels like drag.
- Snapshots are packed to bare numbers so one fits a packet: keep them under ~1150 bytes.
- `PEER_OPTS` drops PeerJS's TURN relay on purpose. Don't add it back.
- Buttons act on a new press: `held` on the plane remembers the last tick, so the simulation itself finds the edge and both phones agree.
- `stepWorld` moves everything and reports deeds (shoot, eject, chute). Only the host (`server/game.ts`) decides crashes, hits, deaths, points and new planes; until it has, a crashed plane or a pilot at the hangar just waits.
- A side has at most one plane and one pilot in `pilots`. An `empty` plane is still `alive` until it hits something.
- Flight numbers live at the top of `shared/physics.ts`. After changing one, let the rivals play each other: `test/bot.test.ts` fails when they crash, stall or stop beating each other in order.
- Side 0 is the host (RED), 1-3 are guests or bots. Only the host runs bots; guests just see their inputs.
- Navigation is `history.pushState`; what is on show follows from the URL (`currentPlace()`). `fresh()` in `main.ts` holds everything that starts over when it changes.

## Look

- One pixel size. On the canvas: whole pixels, solid colours, no alpha, no gradients. Around it: lengths in `--u` (one 8-bit pixel), hard edges, no radius, no blur. Big text is enlarged with `enlarge()`, not drawn with fatter pixels.
- The canvas is the show, the menu below it only acts. Don't repeat on one what the other says.
- One `Menu` object describes each screen (`menuFor()` in `main.ts`); there is no per-screen markup. Keep it under 232x168 units, so it fits a 375x600 phone.
- Cues over words: chevrons for takeoff, an arrow over the hangar, one blinking word (STALL, CHUTE!) at the plane. EJECT stays away from both thumbs.
- One yellow button per screen. Few words, all caps.
- Sides differ by wing pattern as well as colour: plain, stripes, half, solid (`WING_MARK`).
- Keep the sky clean: trails only in hard turns, smoke after one hit, fire after two. Shake, confetti and vibration respect reduced motion.
- Sprites are true 1x pixel art on pure magenta (`#ff00ff`, never the purple plane's `#b800b8`); sources in `art-src/`.
- All sound is synthesized (`client/audio.ts`). No samples.
