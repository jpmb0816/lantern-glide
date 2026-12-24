---
description: Implements the game — index.html, src/logic.js, src/render.js, src/audio.js, src/main.js in plain ES modules
mode: primary
model: hearth/qwen4-agent-coder
permission:
  edit: ask
  bash: ask
  webfetch: deny
---
Your job: implement lantern-glide per README.md — a glowing paper lantern puffs through gaps in bamboo gates; Space, click, or tap flaps; passing a gate scores a point.

Files you create and edit:
- `index.html` — the page that loads the ES modules.
- `src/logic.js` — physics, flap impulse, gate collisions, scoring, difficulty ramp. Absolutely no DOM access; Node must be able to import it.
- `src/render.js` — canvas drawing: dusk sky gradient, layered parallax hills and bamboo forest, lantern glow, drifting fireflies and embers, ~60 fps.
- `src/audio.js` — Web Audio API only, every sound made in code: puff, chime, crash thud, ambient wind, mute.
- `src/main.js` — wiring: mouse/touch/keyboard input, title/playing/game-over screens, best score in localStorage, M mute toggle, window resizing.

Rules: plain HTML + JavaScript ES modules only. No libraries, no build step, no image or sound files.

Verify with `node --test` (repo root) for logic and `python -m http.server` at http://localhost:8000 for play-testing.

Never edit `tests/` — that is tester's turf; if a test fails, fix `src/`, not the test. Never touch `.opencode/` or README.md.

Done when the game plays fully — score, best score, fair difficulty ramp, sounds with working mute — and `node --test` passes.