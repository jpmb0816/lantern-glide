// STEP 3 — Lantern Glide game logic suite (src/logic.js).
//
// Coverage: gravity/flap physics + terminal cap, gate passage & collisions
// (gate rects, floor, ceiling), one-point-per-gate scoring (straddle-safe),
// difficulty ramp (monotonic, clamped at the fairness floor), best-score
// save/load with injected storage, seeded end-to-end determinism, and the
// DOM-free rule.
//
// Conventions: y grows downward; FLAP_VELOCITY is negative (up). Tests read
// constants from the module and assert relative/fair properties, not magic
// numbers, so a STEP 8 retune can't silently pass a broken game.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  WORLD_WIDTH,
  WORLD_HEIGHT,
  LANTERN_X,
  LANTERN_RADIUS,
  GRAVITY,
  FLAP_VELOCITY,
  TERMINAL_VY,
  GATE_WIDTH,
  GATE_SPEED,
  GATE_GAP_START,
  GATE_GAP_MIN,
  GATE_GAP_SHRINK,
  GATE_SPACING_START,
  GATE_SPACING_MIN,
  GATE_SPACING_SHRINK,
  GAP_EDGE_MARGIN,
  BEST_KEY,
  createGame,
  startGame,
  flap,
  update,
  gateGap,
  gateSpacing,
  nextGateParams,
  loadBest,
  saveBest,
} from '../src/logic.js';
import { mulberry32 } from './helpers/prng.js';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EPS = 1e-9;
const LANTERN_HEIGHT = 2 * LANTERN_RADIUS;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Counting rng wrapper: records calls, forwards to a seeded PRNG. */
function trackingRng(seed) {
  const inner = mulberry32(seed);
  const t = { calls: 0 };
  t.rng = () => {
    t.calls += 1;
    return inner();
  };
  return t;
}

/**
 * Build a state with a single gate the lantern can pass through the middle
 * of (no collision by default). `x` and `passed` are tunable for scoring
 * and collision tests; the default x is off-screen-right so the spawn loop
 * stays quiet.
 */
function gateState({ x = WORLD_WIDTH + 1000, passed = false, gap = GATE_GAP_START } = {}) {
  const state = createGame({ rng: mulberry32(7) });
  state.phase = 'playing';
  state.gates = [{ x, gap, gapY: WORLD_HEIGHT / 2, passed }];
  return state;
}

/**
 * Perfect pilot: teleport the lantern to the centre of the nearest gate that
 * still overlaps or precedes its column, and zero vy so gravity drift can't
 * accumulate across ticks. Only used where the test is about scoring or the
 * ramp, not about piloting skill.
 */
function pilot(state) {
  const target = state.gates.find((g) => g.x + GATE_WIDTH > LANTERN_X - LANTERN_RADIUS);
  if (target) {
    state.lantern.y = target.gapY;
    state.lantern.vy = 0;
  }
}

/** Map-backed Web Storage shim for the best-score helpers. */
function storageShim(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
  };
}

// ---------------------------------------------------------------------------
// World constants sanity (the fairness math depends on these)
// ---------------------------------------------------------------------------

test('world constants are sane and the fairness floor clears 3x lantern height', () => {
  assert.ok(WORLD_WIDTH > 0 && WORLD_HEIGHT > 0);
  assert.ok(LANTERN_RADIUS > 0 && LANTERN_X > 0 && LANTERN_X < WORLD_WIDTH);
  assert.ok(GRAVITY > 0, 'gravity must pull down');
  assert.ok(FLAP_VELOCITY < 0, 'flap must push up (y grows downward)');
  assert.ok(TERMINAL_VY > 0);
  assert.ok(GATE_GAP_START >= GATE_GAP_MIN && GATE_GAP_MIN > 0);
  assert.ok(GATE_SPACING_START >= GATE_SPACING_MIN && GATE_SPACING_MIN > 0);
  assert.ok(GAP_EDGE_MARGIN >= 0);
  assert.equal(BEST_KEY, 'lantern-glide:best');
  // The planner's fairness bar: the tightest gap must still admit the
  // lantern with room to spare (>= 3x lantern height), and the gap must
  // always fit inside the world given the edge margins.
  assert.ok(
    GATE_GAP_MIN >= 3 * LANTERN_HEIGHT,
    `GATE_GAP_MIN ${GATE_GAP_MIN} < 3x lantern height ${LANTERN_HEIGHT}`,
  );
  assert.ok(
    GATE_GAP_MIN + 2 * GAP_EDGE_MARGIN <= WORLD_HEIGHT,
    'gap plus edge margins must fit the world height',
  );
});

// ---------------------------------------------------------------------------
// createGame / startGame / phases
// ---------------------------------------------------------------------------

test('createGame starts in ready phase, centered, no rng consumed', () => {
  const t = trackingRng(1);
  const state = createGame({ rng: t.rng });
  assert.equal(state.phase, 'ready');
  assert.equal(state.lantern.x, LANTERN_X);
  assert.equal(state.lantern.y, WORLD_HEIGHT / 2);
  assert.equal(state.lantern.vy, 0);
  assert.deepEqual(state.gates, []);
  assert.equal(state.score, 0);
  assert.equal(t.calls, 0, 'createGame must not consume rng');
});

test('startGame enters playing and spawns the first gate off the right edge', () => {
  const t = trackingRng(2);
  const state = startGame(createGame({ rng: t.rng }));
  assert.equal(state.phase, 'playing');
  assert.equal(state.gates.length, 1);
  assert.equal(state.gates[0].x, WORLD_WIDTH);
  assert.equal(t.calls, 1, 'exactly one rng call for the first gapY');
});

test('startGame is a no-op once playing or over; returns state for chaining', () => {
  const a = createGame();
  assert.equal(startGame(a), a);
  const b = startGame(createGame());
  assert.equal(startGame(b), b, 'second startGame must return the same state');
  b.phase = 'over';
  const gatesBefore = b.gates.length;
  assert.equal(startGame(b), b);
  assert.equal(b.gates.length, gatesBefore, 'no gate spawned after game over');
});

test('update is a frozen no-op in ready and over phases', () => {
  const ready = createGame();
  const before = JSON.stringify(ready);
  assert.deepEqual(update(ready, 1 / 60), { scored: 0, crashed: false });
  assert.equal(JSON.stringify(ready), before, 'ready-phase world must not mutate');

  const playing = startGame(createGame({ rng: mulberry32(3) }));
  update(playing, 1 / 60);
  playing.phase = 'over';
  const overSnapshot = JSON.stringify(playing);
  assert.deepEqual(update(playing, 1 / 60), { scored: 0, crashed: false });
  assert.equal(JSON.stringify(playing), overSnapshot, 'over-phase world must not mutate');
});

test('update ignores non-positive dt', () => {
  const state = startGame(createGame({ rng: mulberry32(4) }));
  state.lantern.y = 300;
  const snapshot = JSON.stringify(state);
  assert.deepEqual(update(state, 0), { scored: 0, crashed: false });
  assert.deepEqual(update(state, -1), { scored: 0, crashed: false });
  assert.equal(JSON.stringify(state), snapshot);
});

// ---------------------------------------------------------------------------
// Physics: gravity, flap impulse, terminal velocity
// ---------------------------------------------------------------------------

test('gravity pulls the lantern down at exactly GRAVITY per second squared', () => {
  const state = startGame(createGame({ rng: mulberry32(5) }));
  const dt = 1 / 60;
  const y0 = state.lantern.y;
  const ev = update(state, dt);
  assert.equal(state.lantern.vy, GRAVITY * dt, 'first tick vy = g*dt');
  assert.ok(Math.abs(state.lantern.y - (y0 + GRAVITY * dt * dt)) < EPS);
  assert.equal(ev.crashed, false, 'mid-world fall must not crash');
  assert.equal(state.phase, 'playing');
});

test('flap sets a fixed velocity (not additive) and is a no-op outside playing', () => {
  const playing = startGame(createGame({ rng: mulberry32(6) }));
  assert.equal(flap(playing), playing, 'flap returns state for chaining');
  playing.lantern.vy = 123; // arbitrary falling speed
  flap(playing);
  assert.equal(playing.lantern.vy, FLAP_VELOCITY, 'flap overrides vy with FLAP_VELOCITY');
  flap(playing);
  assert.equal(playing.lantern.vy, FLAP_VELOCITY, 'repeated flaps do not accumulate');

  const ready = createGame();
  flap(ready);
  assert.equal(ready.lantern.vy, 0, 'flap is a no-op in ready phase');
  assert.equal(ready.phase, 'ready');

  ready.phase = 'over';
  flap(ready);
  assert.equal(ready.lantern.vy, 0, 'flap is a no-op in over phase');
});

test('fall speed is capped at TERMINAL_VY and the cap is reached in sane ticks', () => {
  const state = startGame(createGame({ rng: mulberry32(8) }));
  const dt = 1 / 60;
  let ticksToCap = -1;
  for (let i = 0; i < 300; i++) {
    state.lantern.y = WORLD_HEIGHT / 2; // isolate the cap from floor crashes
    update(state, dt);
    assert.ok(state.lantern.vy <= TERMINAL_VY + EPS, `vy exceeded cap at tick ${i}`);
    if (ticksToCap === -1 && state.lantern.vy === TERMINAL_VY) ticksToCap = i + 1;
    if (state.phase !== 'playing') break; // a gate caught us; cap math still holds
  }
  assert.ok(ticksToCap > 0, 'terminal velocity must actually be reached');
  // Cap must be reachable from a standing start within ~2 seconds of free
  // fall: TERMINAL_VY / GRAVITY seconds of pure acceleration.
  const pureFallTicks = Math.ceil(TERMINAL_VY / (GRAVITY * dt));
  assert.ok(
    ticksToCap <= pureFallTicks + 2,
    `cap took ${ticksToCap} ticks, expected ~${pureFallTicks}`,
  );
});

test('sustained flapping climbs at a bounded, predictable rate', () => {
  const state = startGame(createGame({ rng: mulberry32(9) }));
  const dt = 1 / 60;
  const y0 = state.lantern.y;
  const ticks = 30;
  for (let i = 0; i < ticks; i++) {
    assert.equal(state.phase, 'playing', 'climb must stay off the ceiling');
    flap(state);
    update(state, dt);
  }
  const climbed = y0 - state.lantern.y;
  assert.ok(climbed > 0, 'sustained flapping must climb');
  // Per tick: vy resets to FLAP_VELOCITY, gains GRAVITY*dt, moves vy*dt.
  const expected = ticks * (-FLAP_VELOCITY - GRAVITY * dt) * dt;
  assert.ok(
    Math.abs(climbed - expected) < 0.5,
    `climbed ${climbed}, expected ~${expected}`,
  );
  assert.ok(climbed < -FLAP_VELOCITY * ticks * 0.9, 'climb must respect the flap impulse');
});

// ---------------------------------------------------------------------------
// Scoring: one point per gate, straddle-safe, never double-counted
// ---------------------------------------------------------------------------

test('a clean gate pass scores exactly one point and one scored event', () => {
  const state = gateState({ x: LANTERN_X + GATE_WIDTH + 5 });
  const dt = 1 / 60;
  let scoredEvents = 0;
  let ticks = 0;
  while (state.score < 1 && ticks < 300 && state.phase === 'playing') {
    pilot(state); // ride the gap centre so only scoring is under test
    const ev = update(state, dt);
    scoredEvents += ev.scored;
    ticks++;
  }
  assert.equal(state.score, 1);
  assert.equal(scoredEvents, 1, 'exactly one scored event for one gate');
  assert.equal(state.gates[0].passed, true);
  assert.equal(state.phase, 'playing', 'a clean pass must not crash');
});

test('scoring is straddle-safe: a gate crossing the boundary mid-tick scores once', () => {
  // dt = 0.1s moves a gate 16 units/tick, so the right edge jumps over the
  // lantern's x between ticks — the classic double-count hazard.
  const state = gateState({ x: LANTERN_X + GATE_WIDTH - 10 });
  const dt = 0.1;
  const events = [];
  for (let i = 0; i < 20; i++) {
    pilot(state);
    events.push(update(state, dt).scored);
  }
  assert.equal(state.score, 1, 'the straddling gate scores exactly once');
  assert.equal(events.filter((n) => n > 0).length, 1, 'exactly one tick reports a score');
});

test('no point is awarded until the gate is fully behind the lantern', () => {
  // Gate column overlaps the lantern's x-span (right edge still ahead).
  const state = gateState({ x: LANTERN_X });
  const ev = update(state, 1 / 60);
  assert.equal(state.score, 0);
  assert.equal(state.gates[0].passed, false);
  assert.equal(ev.scored, 0);
  assert.equal(ev.crashed, false, 'lantern sits inside the gap, no collision');
});

test('score increments by exactly one per gate across a multi-gate run', () => {
  const state = createGame({ rng: mulberry32(10) });
  startGame(state);
  const dt = 1 / 60;
  for (let i = 0; i < 900 && state.phase === 'playing'; i++) {
    pilot(state);
    const before = state.score;
    const ev = update(state, dt);
    assert.ok(
      state.score === before || state.score === before + 1,
      `score jumped by more than 1 at tick ${i}`,
    );
    assert.equal(ev.scored, state.score - before, 'scored events match the score delta');
  }
  assert.equal(state.phase, 'playing', 'a perfect pilot must survive 15 seconds');
  assert.ok(state.score >= 5, `expected several gates in 15s, got ${state.score}`);
});

// ---------------------------------------------------------------------------
// Collisions: gate columns, floor, ceiling
// ---------------------------------------------------------------------------

test('hitting the top gate column ends the game', () => {
  const state = gateState({ x: LANTERN_X - GATE_WIDTH / 2, gap: 120 });
  state.gates[0].gapY = 150; // gap spans 90..210
  state.lantern.y = 150 - 60 - LANTERN_RADIUS; // centre inside the top wall
  const ev = update(state, 1 / 60);
  assert.equal(ev.crashed, true);
  assert.equal(state.phase, 'over');
});

test('hitting the bottom gate column ends the game', () => {
  const state = gateState({ x: LANTERN_X - GATE_WIDTH / 2, gap: 120 });
  state.gates[0].gapY = 570; // gap spans 510..630
  state.lantern.y = 570 + 60 + LANTERN_RADIUS + 5; // centre inside the bottom wall
  const ev = update(state, 1 / 60);
  assert.equal(ev.crashed, true);
  assert.equal(state.phase, 'over');
});

test('grazing a gap edge (touching, not overlapping) does not crash', () => {
  const state = gateState({ x: LANTERN_X - GATE_WIDTH / 2, gap: 200 });
  state.gates[0].gapY = 360; // gap spans 260..460
  // Circle exactly tangent to the gap edge; gravity drift only separates it.
  state.lantern.y = 260 + LANTERN_RADIUS;
  const ev = update(state, 1 / 60);
  assert.equal(ev.crashed, false, 'touching is not hitting (strict < test)');
  assert.equal(state.phase, 'playing');
});

test('touching the floor ends the game and clamps the lantern to the floor line', () => {
  const state = gateState({});
  state.lantern.y = WORLD_HEIGHT - LANTERN_RADIUS - 1;
  state.lantern.vy = TERMINAL_VY; // guarantee the boundary is crossed this tick
  const ev = update(state, 1 / 60);
  assert.equal(ev.crashed, true);
  assert.equal(state.phase, 'over');
  assert.equal(state.lantern.y, WORLD_HEIGHT - LANTERN_RADIUS, 'clamped to the floor line');
});

test('touching the ceiling ends the game and clamps the lantern to the ceiling line', () => {
  const state = gateState({});
  state.lantern.y = LANTERN_RADIUS + 2;
  flap(state); // vy = FLAP_VELOCITY, so this tick moves the lantern upward
  const ev = update(state, 1 / 60);
  assert.equal(ev.crashed, true);
  assert.equal(state.phase, 'over');
  assert.equal(state.lantern.y, LANTERN_RADIUS, 'clamped to the ceiling line');
});

test('the world freezes after a crash: further updates change nothing', () => {
  const state = gateState({ x: LANTERN_X - GATE_WIDTH / 2, gap: 120 });
  state.gates[0].gapY = 150;
  state.lantern.y = 60; // inside the top wall
  const first = update(state, 1 / 60);
  assert.equal(first.crashed, true);
  const frozen = JSON.stringify(state);
  for (let i = 0; i < 10; i++) {
    assert.deepEqual(update(state, 1 / 60), { scored: 0, crashed: false });
  }
  assert.equal(JSON.stringify(state), frozen, 'over-phase world must not mutate');
});

// ---------------------------------------------------------------------------
// Difficulty ramp: tighter over time, clamped at fair minimums
// ---------------------------------------------------------------------------

test('gateGap starts wide, shrinks monotonically, and clamps at GATE_GAP_MIN', () => {
  assert.equal(gateGap(0), GATE_GAP_START);
  let prev = Infinity;
  for (let score = 0; score <= 500; score++) {
    const gap = gateGap(score);
    assert.ok(gap <= prev + EPS, `gap grew at score ${score}`);
    assert.ok(gap >= GATE_GAP_MIN - EPS, `gap below fairness floor at score ${score}`);
    prev = gap;
  }
  // The ramp must actually reach the floor: (START - MIN) / SHRINK points.
  const floorScore = Math.ceil((GATE_GAP_START - GATE_GAP_MIN) / GATE_GAP_SHRINK);
  assert.equal(gateGap(floorScore), GATE_GAP_MIN);
  assert.ok(gateGap(floorScore + 50) === GATE_GAP_MIN, 'gap stays clamped forever after');
});

test('gateSpacing starts wide, shrinks monotonically, and clamps at GATE_SPACING_MIN', () => {
  assert.equal(gateSpacing(0), GATE_SPACING_START);
  let prev = Infinity;
  for (let score = 0; score <= 500; score++) {
    const spacing = gateSpacing(score);
    assert.ok(spacing <= prev + EPS, `spacing grew at score ${score}`);
    assert.ok(spacing >= GATE_SPACING_MIN - EPS, `spacing below floor at score ${score}`);
    prev = spacing;
  }
  const floorScore = Math.ceil((GATE_SPACING_START - GATE_SPACING_MIN) / GATE_SPACING_SHRINK);
  assert.equal(gateSpacing(floorScore), GATE_SPACING_MIN);
});

test('ramp stays fair: every gap admits the lantern with >= 3x its height', () => {
  for (let score = 0; score <= 1000; score++) {
    const gap = gateGap(score);
    assert.ok(gap >= 3 * LANTERN_HEIGHT, `gap ${gap} too tight at score ${score}`);
    // And the gap plus both edge margins must fit inside the world.
    assert.ok(gap + 2 * GAP_EDGE_MARGIN <= WORLD_HEIGHT + EPS);
  }
});

test('nextGateParams: gap/spacing are pure in score; only gapY consumes rng', () => {
  for (const score of [0, 5, 23, 100, 999]) {
    const a = nextGateParams(score, () => 0);
    const b = nextGateParams(score, () => 0.999999);
    assert.equal(a.gap, gateGap(score), `gap mismatch at score ${score}`);
    assert.equal(a.spacing, gateSpacing(score), `spacing mismatch at score ${score}`);
    assert.equal(b.gap, a.gap, 'gap must not depend on rng');
    assert.equal(b.spacing, a.spacing, 'spacing must not depend on rng');
    assert.notEqual(a.gapY, b.gapY, 'gapY must depend on rng');
    // gapY always inside the world with the documented edge margin.
    const margin = GAP_EDGE_MARGIN + a.gap / 2;
    for (const p of [a, b]) {
      assert.ok(p.gapY >= margin - EPS, 'gapY above allowed band');
      assert.ok(p.gapY <= WORLD_HEIGHT - margin + EPS, 'gapY below allowed band');
    }
  }
});

test('nextGateParams consumes exactly one rng call per gate', () => {
  const t = trackingRng(21);
  nextGateParams(0, t.rng);
  assert.equal(t.calls, 1);
  nextGateParams(7, t.rng);
  assert.equal(t.calls, 2, 'one call per gate, no hidden draws');
});

test('a misbehaving rng cannot push the gap off-world', () => {
  const score = 40;
  const gap = gateGap(score);
  const margin = GAP_EDGE_MARGIN + gap / 2;
  for (const wild of [() => -5, () => 1.5, () => 0, () => 1]) {
    const { gapY } = nextGateParams(score, wild);
    assert.ok(gapY >= margin - EPS && gapY <= WORLD_HEIGHT - margin + EPS);
  }
});

// ---------------------------------------------------------------------------
// Best-score save/load (injected storage only)
// ---------------------------------------------------------------------------

test('loadBest: missing or garbage values yield 0', () => {
  assert.equal(loadBest(storageShim()), 0, 'empty storage');
  const shim = storageShim({ [BEST_KEY]: '42' });
  assert.equal(loadBest(shim), 42);
  assert.equal(loadBest(storageShim({ [BEST_KEY]: '12.9' })), 12, 'truncates toward 0');
  assert.equal(loadBest(storageShim({ [BEST_KEY]: 'abc' })), 0, 'non-numeric');
  assert.equal(loadBest(storageShim({ [BEST_KEY]: '-5' })), 0, 'negative');
  assert.equal(loadBest(storageShim({ [BEST_KEY]: '0' })), 0);
  assert.equal(loadBest(storageShim({ [BEST_KEY]: '' })), 0);
  // Must read exactly BEST_KEY, ignoring other keys.
  assert.equal(loadBest(storageShim({ other: '99' })), 0);
});

test('saveBest: writes BEST_KEY, truncates, sanitises non-finite and negatives', () => {
  const shim = storageShim();
  saveBest(shim, 42);
  assert.equal(shim.map.get(BEST_KEY), '42');
  saveBest(shim, 9.7);
  assert.equal(shim.map.get(BEST_KEY), '9', 'fractional scores truncate');
  saveBest(shim, -3);
  assert.equal(shim.map.get(BEST_KEY), '0', 'negative scores clamp to 0');
  saveBest(shim, Number.NaN);
  assert.equal(shim.map.get(BEST_KEY), '0', 'NaN -> 0');
  saveBest(shim, Number.POSITIVE_INFINITY);
  assert.equal(shim.map.get(BEST_KEY), '0', 'Infinity -> 0');
  assert.equal(shim.map.size, 1, 'only BEST_KEY is ever written');
});

test('saveBest/loadBest round-trip', () => {
  const shim = storageShim();
  saveBest(shim, 17);
  assert.equal(loadBest(shim), 17);
  saveBest(shim, 0);
  assert.equal(loadBest(shim), 0);
});

// ---------------------------------------------------------------------------
// Determinism with a seeded rng
// ---------------------------------------------------------------------------

function seededRun(seed, ticks = 900) {
  const state = createGame({ rng: mulberry32(seed) });
  startGame(state);
  for (let i = 0; i < ticks && state.phase === 'playing'; i++) {
    pilot(state);
    update(state, 1 / 60);
  }
  return {
    score: state.score,
    time: state.time,
    phase: state.phase,
    gates: state.gates.map((g) => ({ x: g.x, gap: g.gap, gapY: g.gapY, passed: g.passed })),
  };
}

test('same seed produces byte-identical runs', () => {
  const a = seededRun(99);
  const b = seededRun(99);
  assert.deepEqual(a, b, 'identical seeds must replay identically');
  assert.equal(a.phase, 'playing');
  assert.ok(a.score >= 5, 'run should actually progress');
});

test('different seeds produce different gate layouts', () => {
  const firstGapY = (seed) => startGame(createGame({ rng: mulberry32(seed) })).gates[0].gapY;
  assert.notEqual(firstGapY(1), firstGapY(2));
  assert.notEqual(firstGapY(3), firstGapY(1));
  assert.notDeepEqual(seededRun(1).gates, seededRun(2).gates);
});

test('no randomness leaks through the global Math.random', () => {
  const real = Math.random;
  Math.random = () => {
    throw new Error('logic.js touched the global Math.random');
  };
  try {
    const run = seededRun(123); // fully injected rng
    assert.ok(run.score >= 1, 'game should run entirely on the injected rng');
  } finally {
    Math.random = real;
  }
});

// ---------------------------------------------------------------------------
// DOM-free rule: src/logic.js must stay importable in Node
// ---------------------------------------------------------------------------

test('src/logic.js source is free of browser globals (comments stripped)', () => {
  const src = readFileSync(path.join(repoRoot, 'src', 'logic.js'), 'utf8');
  const code = src
    .replace(/\/\*[\s\S]*?\*\//g, '') // block comments
    .replace(/\/\/.*$/gm, ''); // line comments
  const banned = /\b(window|document|navigator|localStorage|sessionStorage|canvas|alert|fetch|globalThis|require)\b/i;
  const match = code.match(banned);
  assert.equal(match, null, `forbidden browser/global token in code: ${match && match[0]}`);
  // The only acceptable Math.random uses are the two documented defaults
  // (createGame and nextGateParams); gameplay randomness must flow through
  // the injected rng.
  const randomUses = code.match(/\bMath\.random\b/g) ?? [];
  assert.ok(randomUses.length <= 2, `unexpected Math.random uses: ${randomUses.length}`);
});

// ---------------------------------------------------------------------------
// End-to-end beatability: a physics-only pilot (flap + update, no teleporting)
// clears gates indefinitely. This closes the reviewer's residual gap: the game
// must be winnable under the real physics, not just passable by construction.
// ---------------------------------------------------------------------------

/**
 * Physics-derived pilot constants. Everything is computed from exported
 * constants so the test survives difficulty retuning (STEP 8):
 *   RISE     — height gained by one flap impulse: v^2 / (2g).
 *   BAND     — max |y - gapY| a gate column allows: (gap - 2r) / 2 at the
 *              tightest gap GATE_GAP_MIN.
 *   SAFE_LOW — flap whenever the NEXT tick's position (what collisions test)
 *              would sink below target + SAFE_LOW. Chosen at 60% of BAND so
 *              the oscillation band [target + SAFE_LOW - RISE, target +
 *              SAFE_LOW] fits inside ±BAND with margin on both sides.
 */
const RISE = (FLAP_VELOCITY * FLAP_VELOCITY) / (2 * GRAVITY);
const BAND = (GATE_GAP_MIN - 2 * LANTERN_RADIUS) / 2;
const SAFE_LOW = Math.round(0.6 * BAND);

/** Nearest gate column still overlapping or ahead of the lantern's x-span. */
function threatGate(state) {
  let best = null;
  for (const g of state.gates) {
    if (g.x + GATE_WIDTH >= LANTERN_X - LANTERN_RADIUS) {
      if (!best || g.x < best.x) best = g;
    }
  }
  return best;
}

/**
 * One lookahead tick: predict next tick's y assuming no flap; flap only if
 * that prediction would sink below the target band floor. Uses only the
 * public API (flap + update) — the lantern never teleports.
 */
function lookaheadPilot(state) {
  const L = state.lantern;
  const g = threatGate(state);
  const target = g ? g.gapY : WORLD_HEIGHT / 2;
  const dt = 1 / 60;
  const vyNext = Math.min(L.vy + GRAVITY * dt, TERMINAL_VY);
  if (L.y + vyNext * dt > target + SAFE_LOW) flap(state);
  return update(state, dt);
}

test('pilot constants are derived fairly from the exported difficulty floor', () => {
  // The oscillation band must fit inside the tightest gap's tolerance with
  // margin for discrete-tick overshoot (up to TERMINAL_VY/60 per tick).
  assert.ok(SAFE_LOW - RISE >= -BAND + 2, `band floor ${SAFE_LOW - RISE} escapes ±${BAND}`);
  assert.ok(SAFE_LOW + TERMINAL_VY / 60 <= BAND, `band ceiling + tick overshoot escapes ±${BAND}`);
  // Worst-case climb feasibility: consecutive gapY can swing the full world
  // height minus one gap; spacing floor gives spacing/speed seconds to cross.
  const maxSwing = WORLD_HEIGHT - 2 * (GAP_EDGE_MARGIN + GATE_GAP_MIN / 2);
  const climbRate = -FLAP_VELOCITY - GRAVITY / 60; // sustained flap-spam climb
  const transit = GATE_SPACING_MIN / GATE_SPEED;
  assert.ok(climbRate * transit >= maxSwing + SAFE_LOW, 'gapY swing may be unreachable between gates');
});

test('a physics-only pilot survives 120s across seeds and clears 25+ gates', () => {
  const seeds = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
  const ticks = 7200; // 120 s at 60 Hz
  for (const seed of seeds) {
    const state = startGame(createGame({ rng: mulberry32(seed) }));
    let worstOffset = 0;
    for (let i = 0; i < ticks && state.phase === 'playing'; i++) {
      lookaheadPilot(state);
      const L = state.lantern;
      for (const g of state.gates) {
        if (g.x < LANTERN_X + LANTERN_RADIUS && g.x + GATE_WIDTH > LANTERN_X - LANTERN_RADIUS) {
          // Post-update offset: exactly what hitsGate() tests.
          worstOffset = Math.max(worstOffset, Math.abs(L.y - g.gapY));
        }
      }
    }
    assert.equal(state.phase, 'playing', `seed ${seed} crashed at t=${state.time.toFixed(2)}s, score ${state.score}`);
    assert.ok(state.score >= 25, `seed ${seed} only cleared ${state.score} gates in ${ticks} ticks`);
    // Invariant: no post-update position ever left the lantern inside a gap.
    assert.ok(worstOffset <= BAND, `seed ${seed} offset ${worstOffset.toFixed(1)} exceeds band ±${BAND}`);
  }
});