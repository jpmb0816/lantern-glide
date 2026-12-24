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
Nothing built yet.
