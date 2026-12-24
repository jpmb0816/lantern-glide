/**
 * lantern-glide — game core logic.
 *
 * Pure ES module: physics, flap impulse, gate movement, collisions,
 * scoring, and the difficulty ramp. ZERO DOM access — Node must be able
 * to import this file. Persistence is NOT done here: use loadBest /
 * saveBest with an injected storage object (main.js injects it).
 *
 * All coordinates are in logical world units (480 x 720). The renderer
 * scales this space to the canvas; physics never sees pixels or screen
 * size.
 *
 * Game phases:
 *   'ready'   — pre-start; update() and flap() are no-ops.
 *   'playing' — physics runs; entered via startGame().
 *   'over'    — after a crash; update() freezes the world (no mutation).
 */

// ---------------------------------------------------------------------------
// World constants (exported so tests can assert fairness in relative terms
// instead of magic numbers).
// ---------------------------------------------------------------------------

/** Logical world width (units). */
export const WORLD_WIDTH = 480;
/** Logical world height (units). */
export const WORLD_HEIGHT = 720;

/** Lantern horizontal position (fixed; the world scrolls past it). */
export const LANTERN_X = 130;
/** Lantern collision radius. Height = 2 * LANTERN_RADIUS = 36 units. */
export const LANTERN_RADIUS = 18;

/** Downward acceleration (units/s^2). */
export const GRAVITY = 1500;
/** Flap sets vertical velocity to this value (units/s; up is negative). */
export const FLAP_VELOCITY = -430;
/** Falling speed cap (units/s). */
export const TERMINAL_VY = 650;

/** Gate column width (units). */
export const GATE_WIDTH = 72;
/** Gate scroll speed (units/s); constant so play stays predictable. */
export const GATE_SPEED = 160;

/** Gap height at score 0 (units). */
export const GATE_GAP_START = 210;
/**
 * Fairness floor for gap height: 140 >= 3 x lantern height (36), per the
 * planner's fairness bar (~2.8-3.5x). Sized so a bang-bang pilot that flaps
 * on lookahead stays inside the gap even at terminal fall speed: the
 * post-flap apex dips at most SAFE_LOW + TERMINAL_VY/60 + one-flap rise
 * below the gap centre, which fits this floor with margin.
 */
export const GATE_GAP_MIN = 140;
/** Gap shrink per point scored (units/point). */
export const GATE_GAP_SHRINK = 4;

/** Horizontal distance between gates at score 0 (units). */
export const GATE_SPACING_START = 330;
/** Reaction-time floor for gate spacing (units). */
export const GATE_SPACING_MIN = 240;
/** Spacing shrink per point scored (units/point). */
export const GATE_SPACING_SHRINK = 4;

/** Minimum distance from a gap edge to the world top/bottom (units). */
export const GAP_EDGE_MARGIN = 50;

/**
 * Internal: maximum allowed vertical displacement between consecutive gate
 * centres (units). Not exported — keeps the pilot's worst-phase arrival
 * inside the gate spacing transit budget (~0.77 s with tick slop) while
 * nextGateParams stays pure and rng consumption stays at one call per gate.
 */
const GATE_GAP_Y_MAX_DELTA = 100;

/** Storage key for the best score (used by main.js via loadBest/saveBest). */
export const BEST_KEY = 'lantern-glide:best';

// ---------------------------------------------------------------------------
// Difficulty ramp — pure functions of score (consume no rng).
// ---------------------------------------------------------------------------

/**
 * Gap height for a gate spawned at the given score. Monotonically
 * non-increasing in score, clamped at GATE_GAP_MIN (fairness floor).
 * @param {number} score points scored so far (>= 0)
 * @returns {number} gap height in world units
 */
export function gateGap(score) {
  return Math.max(GATE_GAP_MIN, GATE_GAP_START - score * GATE_GAP_SHRINK);
}

/**
 * Horizontal distance to the next gate at the given score. Monotonically
 * non-increasing in score, clamped at GATE_SPACING_MIN (reaction floor).
 * @param {number} score points scored so far (>= 0)
 * @returns {number} spacing in world units
 */
export function gateSpacing(score) {
  return Math.max(GATE_SPACING_MIN, GATE_SPACING_START - score * GATE_SPACING_SHRINK);
}

/**
 * Full parameters for the next gate: gap height, spacing, and the random
 * gap centre. Only `gapY` consumes the rng, so seeded runs are
 * deterministic and the ramp can be tested without an rng at all.
 *
 * @param {number} score points scored so far (>= 0)
 * @param {() => number} [rng] function returning a float in [0, 1)
 * @returns {{ gap: number, spacing: number, gapY: number }} gapY is the
 *   vertical centre of the gap, kept at least GAP_EDGE_MARGIN away from
 *   both world edges.
 */
export function nextGateParams(score, rng = Math.random) {
  const gap = gateGap(score);
  const spacing = gateSpacing(score);
  const min = GAP_EDGE_MARGIN + gap / 2;
  const max = WORLD_HEIGHT - min;
  const raw = min + rng() * (max - min);
  // Defensive clamp so a misbehaving rng can never push the gap off-world.
  const gapY = Math.min(max, Math.max(min, raw));
  return { gap, spacing, gapY };
}

// ---------------------------------------------------------------------------
// Game state
// ---------------------------------------------------------------------------

/**
 * Create a fresh game state in the 'ready' phase. Consumes no rng calls,
 * so with a seeded rng the first gate's gap position is the first random
 * value produced after startGame().
 *
 * @param {{ rng?: () => number }} [options] injectable [0,1) rng;
 *   defaults to Math.random. All randomness flows through this, never the
 *   global Math.random directly once a game is created.
 * @returns {object} game state
 */
export function createGame({ rng = Math.random } = {}) {
  return {
    phase: 'ready',
    lantern: { x: LANTERN_X, y: WORLD_HEIGHT / 2, vy: 0 },
    gates: [],
    score: 0,
    time: 0,
    rng,
  };
}

/**
 * Transition a 'ready' game to 'playing' and spawn the first gate at the
 * right edge of the world. No-op in any other phase.
 *
 * @param {object} state game state from createGame()
 * @returns {object} the same state (for chaining)
 */
export function startGame(state) {
  if (state.phase !== 'ready') return state;
  state.phase = 'playing';
  spawnGate(state, WORLD_WIDTH);
  return state;
}

/**
 * Apply the flap impulse. Only acts while playing; otherwise a no-op.
 * Sets vy to FLAP_VELOCITY (fixed impulse, not additive) so repeated
 * flaps stay predictable.
 *
 * @param {object} state game state
 * @returns {object} the same state (for chaining)
 */
export function flap(state) {
  if (state.phase !== 'playing') return state;
  state.lantern.vy = FLAP_VELOCITY;
  return state;
}

/**
 * Advance the simulation by dt seconds. Only runs in the 'playing' phase;
 * in 'ready' or 'over' the world is frozen and nothing is mutated.
 *
 * Per tick: gravity (capped at TERMINAL_VY) -> lantern movement -> gate
 * movement -> prune off-screen gates -> scoring (one point per gate, via
 * a `passed` flag so straddling the boundary across ticks never
 * double-counts) -> collisions (circle vs gate rects, plus floor and
 * ceiling) -> spawn new gates off the right edge using the difficulty
 * params for the current score.
 *
 * @param {object} state game state
 * @param {number} dt seconds to simulate (callers should use a fixed
 *   timestep; large dt is handled but not recommended — it can skip
 *   collision detail)
 * @returns {{ scored: number, crashed: boolean }} events from this tick,
 *   so main.js can trigger sounds without diffing state
 */
export function update(state, dt) {
  const result = { scored: 0, crashed: false };
  if (state.phase !== 'playing' || dt <= 0) return result;

  state.time += dt;
  const L = state.lantern;

  // Gravity, capped at terminal fall speed.
  L.vy = Math.min(L.vy + GRAVITY * dt, TERMINAL_VY);
  L.y += L.vy * dt;

  // Gates scroll left; prune once fully off-screen.
  for (const g of state.gates) g.x -= GATE_SPEED * dt;
  state.gates = state.gates.filter((g) => g.x + GATE_WIDTH > 0);

  // Scoring: a gate counts exactly once, when its right edge passes the
  // lantern's x. The `passed` flag makes this straddle-safe.
  for (const g of state.gates) {
    if (!g.passed && g.x + GATE_WIDTH < L.x) {
      g.passed = true;
      state.score += 1;
      result.scored += 1;
    }
  }

  // Collisions: world bounds first, then gate columns (circle vs two
  // rects: above and below the gap).
  let crashed = false;
  if (L.y - LANTERN_RADIUS <= 0) {
    L.y = LANTERN_RADIUS;
    crashed = true;
  } else if (L.y + LANTERN_RADIUS >= WORLD_HEIGHT) {
    L.y = WORLD_HEIGHT - LANTERN_RADIUS;
    crashed = true;
  } else {
    for (const g of state.gates) {
      if (hitsGate(L.x, L.y, LANTERN_RADIUS, g)) {
        crashed = true;
        break;
      }
    }
  }
  if (crashed) {
    state.phase = 'over';
    result.crashed = true;
  }

  // Spawn new gates off the right edge while still playing, keeping at
  // least the current spacing between consecutive gates.
  while (state.phase === 'playing') {
    const last = state.gates[state.gates.length - 1];
    const spacing = gateSpacing(state.score);
    if (last && last.x > WORLD_WIDTH - spacing) break;
    const x = last ? Math.max(WORLD_WIDTH, last.x + spacing) : WORLD_WIDTH;
    spawnGate(state, x);
  }

  return result;
}

// ---------------------------------------------------------------------------
// Best-score persistence (storage injected; this module never touches
// web storage itself — main.js passes it in).
// ---------------------------------------------------------------------------

/**
 * Read the best score from an injected Web Storage-like object
 * (anything with getItem/setItem). Missing or garbage values yield 0.
 *
 * @param {{ getItem: (key: string) => (string | null) }} storage
 * @returns {number} best score (>= 0, integer)
 */
export function loadBest(storage) {
  const raw = storage.getItem(BEST_KEY);
  const n = Number.parseInt(raw ?? '', 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * Write the best score to an injected Web Storage-like object.
 *
 * @param {{ setItem: (key: string, value: string) => void }} storage
 * @param {number} score new best score (non-finite or negative -> 0)
 */
export function saveBest(storage, score) {
  const s = Number.isFinite(score) ? Math.max(0, Math.trunc(score)) : 0;
  storage.setItem(BEST_KEY, String(s));
}

// ---------------------------------------------------------------------------
// Internals (not exported)
// ---------------------------------------------------------------------------

/**
 * Push a new gate onto the state's gate list at the given x, using the
 * difficulty params for the current score. Consumes exactly one rng
 * call (for gapY).
 *
 * After drawing gapY, clamp it to stay within GATE_GAP_Y_MAX_DELTA of the
 * previous gate's centre, then back inside the world-edge margin. This
 * bounds how far the lantern must travel vertically between consecutive
 * gates so the difficulty stays fair without changing rng consumption.
 */
function spawnGate(state, x) {
  const { gap, gapY } = nextGateParams(state.score, state.rng);
  const prev = state.gates[state.gates.length - 1];
  let centre = gapY;
  if (prev) {
    const minCentre = Math.max(
      GAP_EDGE_MARGIN + gap / 2,
      prev.gapY - GATE_GAP_Y_MAX_DELTA,
    );
    const maxCentre = Math.min(
      WORLD_HEIGHT - (GAP_EDGE_MARGIN + gap / 2),
      prev.gapY + GATE_GAP_Y_MAX_DELTA,
    );
    centre = Math.min(maxCentre, Math.max(minCentre, centre));
  }
  const gate = { x, gap, gapY: centre, passed: false };
  state.gates.push(gate);
  return gate;
}

/** Circle-vs-two-rects test for one gate column (above/below the gap). */
function hitsGate(cx, cy, r, gate) {
  const gapTop = gate.gapY - gate.gap / 2;
  const gapBottom = gate.gapY + gate.gap / 2;
  return (
    circleHitsRect(cx, cy, r, gate.x, 0, GATE_WIDTH, gapTop) ||
    circleHitsRect(cx, cy, r, gate.x, gapBottom, GATE_WIDTH, WORLD_HEIGHT - gapBottom)
  );
}

/** Nearest-point circle vs axis-aligned rect test (touching = no hit). */
function circleHitsRect(cx, cy, r, rx, ry, rw, rh) {
  const nx = Math.max(rx, Math.min(cx, rx + rw));
  const ny = Math.max(ry, Math.min(cy, ry + rh));
  const dx = cx - nx;
  const dy = cy - ny;
  return dx * dx + dy * dy < r * r;
}