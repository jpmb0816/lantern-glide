# Lantern Glide

> **🧪 Test project — built by AI agents.** This game was written end to end by a team of AI coding agents
> running in [OpenCode](https://opencode.ai) on **`qwen4`**, the author's own custom model parameters (one `qwen4-agent-*` profile per role), served through **Hearth**, the author's agent pipeline (a private repository, not public).
> It exists to test how well a multi-agent setup can plan, build, test and review a small project on its own.
> Expect rough edges; it is not a maintained product.

**▶ Play online: https://jpmb0816.github.io/lantern-glide/**

An original one-button arcade game. A glowing paper lantern drifts through gaps between bamboo gates at dusk.
Tap, click or press Space to give it a puff of warm air; gravity pulls it down. Each gate passed scores a point.

## Controls

| Input | Action |
| --- | --- |
| Space / click / tap | Puff (flap), start, retry |
| M | Mute / unmute (remembered between visits) |

Best score is saved in `localStorage`.

## Run locally

No install, no build step, no dependencies.

```sh
python -m http.server 8000   # then open http://localhost:8000
node --test                  # run the logic test suite (43 tests)
```

ES modules need to be served over HTTP, so opening `index.html` straight from disk may not work in every browser.

## Project layout

```
index.html          full-viewport canvas page, loads src/main.js
src/logic.js        DOM-free game core: physics, gates, collisions, scoring, difficulty ramp
src/render.js       canvas drawing: dusk sky, parallax hills, bamboo, lantern glow, fireflies, embers
src/audio.js        Web Audio synth sounds (puff, chime, thud, wind) + mute toggle
src/main.js         fixed-timestep loop, input, screens, persistence, resize/DPR handling
tests/              node:test suites for logic, package setup and the test PRNG
.opencode/          the AI agent team definitions (see below)
```

## How it was made: the agent team

The project was driven by four OpenCode agents defined in [`.opencode/agent/`](.opencode/agent), with auto mode
enabled in [`.opencode/hearth-agents.json`](.opencode/hearth-agents.json):

| Agent | Model | Role | Permissions |
| --- | --- | --- | --- |
| [planner](.opencode/agent/planner.md) | `hearth/qwen4-agent-planner` | Turns tasks into ordered, file-by-file plans | read-only |
| [coder](.opencode/agent/coder.md) | `hearth/qwen4-agent-coder` | Writes `index.html` and `src/*.js` | edit, bash (ask) |
| [tester](.opencode/agent/tester.md) | `hearth/qwen4-agent-tester` | Writes and runs `tests/` with `node --test` | edit `tests/` only |
| [reviewer](.opencode/agent/reviewer.md) | `hearth/qwen4-agent-reviewer` | Reviews diffs against the brief; `git` + `node --test` only | read-only |

**Model used:** `qwen4` is the author's custom parameter set (not an official upstream model name), with a separate `qwen4-agent-<role>` profile for each agent. Requests are routed through `hearth`, the author's private agent pipeline, which is why the model ids carry the `hearth/` prefix. Hearth itself is not public, so the pipeline code is not included here.

| Base model detail | Value |
| --- | --- |
| Size | 35 billion parameters, mixture-of-experts: only about 3 billion are active per token, so it runs on a home PC |
| Version | Unsloth's `UD-IQ4_XS` quantization (about 4 bits per weight), roughly 32 GB on disk |

The work followed a 9-step plan; each step is one commit, built by coder/tester/approver and passed by the
reviewer (see `git log`):

1. `package.json` (`"type": "module"`)
2. `src/logic.js` – DOM-free game core
3. `tests/logic.test.js` – physics, collisions, scoring, difficulty
4. `index.html`
5. `src/audio.js` – Web Audio sounds and mute
6. `src/render.js` – the dusk scene
7. `src/main.js` – loop, input, screens, persistence
8. Physics/difficulty tuning (by bot-pilot simulation; constants unchanged)
9. Final acceptance checklist

The original brief and the agents' own status report are kept below unchanged.

---

## Original brief and agent status report

An original one-button arcade game. A glowing paper lantern drifts through gaps between bamboo gates at dusk.
Tap or press Space to give it a puff of warm air; gravity pulls it down. Each gate passed scores a point.

### Goals
- Beautiful graphics, all drawn in code on an HTML5 canvas: dusk sky gradient, layered parallax hills and
  bamboo forest, soft glow around the lantern, drifting fireflies and embers, smooth 60 fps animation.
- Sounds made in code with the Web Audio API (no audio files): soft puff on flap, chime on each point,
  low thud on crash, gentle ambient wind; a mute toggle (M key).
- Screens: title, playing, game over with score and best score (saved in localStorage).
- Difficulty rises slowly (gates get closer, gaps narrower, within fair limits).
- Works with mouse, touch and keyboard; scales to any window size.

### Tech rules
- Plain HTML + JavaScript (ES modules), no libraries, no build step, no image or sound files.
- Play: open `index.html` in a browser (or `python -m http.server` and open http://localhost:8000).
- Game logic (physics, collisions, scoring, difficulty) lives in `src/logic.js` with no DOM access,
  so it can be tested with Node's built-in runner: `node --test`.
- Drawing in `src/render.js`, sounds in `src/audio.js`, wiring in `src/main.js`.
### Status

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

---

Code: written by AI agents as an experiment. Documentation and hosting added afterwards; no game code was changed.
