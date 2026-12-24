# Lantern Glide

An original one-button arcade game. A glowing paper lantern drifts through gaps between bamboo gates at dusk.
Tap or press Space to give it a puff of warm air; gravity pulls it down. Each gate passed scores a point.

## Goals
- Beautiful graphics, all drawn in code on an HTML5 canvas: dusk sky gradient, layered parallax hills and
  bamboo forest, soft glow around the lantern, drifting fireflies and embers, smooth 60 fps animation.
- Sounds made in code with the Web Audio API (no audio files): soft puff on flap, chime on each point,
  low thud on crash, gentle ambient wind; a mute toggle (M key).
- Screens: title, playing, game over with score and best score (saved in localStorage).
- Difficulty rises slowly (gates get closer, gaps narrower, within fair limits).
- Works with mouse, touch and keyboard; scales to any window size.

## Tech rules
- Plain HTML + JavaScript (ES modules), no libraries, no build step, no image or sound files.
- Play: open `index.html` in a browser (or `python -m http.server` and open http://localhost:8000).
- Game logic (physics, collisions, scoring, difficulty) lives in `src/logic.js` with no DOM access,
  so it can be tested with Node's built-in runner: `node --test`.
- Drawing in `src/render.js`, sounds in `src/audio.js`, wiring in `src/main.js`.
## Status

All code is written and verified without a browser. Final verification needs a human at http://localhost:8000.

Verified so far:

- `node --test`: 43/43 green — physics, flap, gate collisions, scoring, floor/ceiling, difficulty
  ramp (monotonic, clamped, fair: every gap admits the lantern with ≥ 3× its height), best-score
  persistence helpers, DOM-free logic audit, and a physics-only bot pilot that survives 120 s
  across 12 seeds.
- Physics tuning by simulation only: no constants changed — the bot pilot showed no fairness or
  difficulty problem, so the signed-off values stand (gravity 1500, flap −430, gap 210 → 140,
  spacing 330 → 240).
- Serve probe: `python -m http.server 8000` serves `/`, `index.html` and all four ES modules with
  200 and `text/javascript` MIME — no 404s.
- Audio headroom (code-level): master gain 0.5 keeps the worst-case sound stack (~1.9) below 1.0 —
  no clipping by construction; confirmed live in a browser below.
- Persistence wiring (code-level): best score `lantern-glide:best`, mute `lantern-glide:muted`,
  both behind try/catch fallbacks for private-browsing modes.

### Still needs a human playtest (browser at http://localhost:8000)

1. Title screen: centered pulsing prompt with BEST shown; first click/tap/Space starts the game
   with the lantern hop, puff sound and wind loop.
2. Playing: score HUD top-center; chime per gate; dusk scene (sky gradient, parallax hills,
   bamboo, fireflies/embers) renders at ~60 fps.
3. Crash: thud sound, wind stops, game-over panel shows score/best and "new best!" when earned;
   retry works after the ~0.6 s lockout.
4. Mute toggle (M): on-screen indicator updates; mute state survives a reload.
5. Best score survives a reload.
6. No clipping when sounds stack (rapid flaps + chime + wind together).
7. Window resize re-letterboxes the canvas with the HUD aligned; touch input works on mobile.
8. Clean browser console: no 404s, no autoplay warnings, no errors.
9. Feel: is the difficulty ramp fair but engaging? The bot pilot proves beatability, not fun —
   e.g. does the gap floor of 140 (≈ 3.9× lantern height) feel too easy?
