// TEMPORARY tuning probe v2 — not a test file (name deliberately not *.test.js).
// Deleted after the end-to-end beatability test lands in logic.test.js.
//
// Controller v2: one-step lookahead. Predict next tick's y if we DON'T flap;
// flap only when that prediction would sink below target + SAFE_LOW. This
// bounds the POST-update position (what collisions actually test) to the band
// [target + SAFE_LOW - rise, target + SAFE_LOW], where
// rise = FLAP_VELOCITY^2 / (2*GRAVITY) ~ 61.7.
import {
  WORLD_HEIGHT, LANTERN_X, LANTERN_RADIUS,
  GRAVITY, FLAP_VELOCITY, TERMINAL_VY, GATE_WIDTH, GATE_GAP_MIN,
  createGame, startGame, flap, update,
} from '../src/logic.js';

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Nearest gate column still overlapping/ahead of the lantern's x-span. */
function targetGate(state) {
  let best = null;
  for (const g of state.gates) {
    if (g.x + GATE_WIDTH >= LANTERN_X - LANTERN_RADIUS) {
      if (!best || g.x < best.x) best = g;
    }
  }
  return best;
}

const RISE = (FLAP_VELOCITY * FLAP_VELOCITY) / (2 * GRAVITY); // ~61.7
const BAND = (GATE_GAP_MIN - 2 * LANTERN_RADIUS) / 2; // 42: max |y - gapY| allowed

function run(seed, safeLow, ticks = 7200) {
  const state = startGame(createGame({ rng: mulberry32(seed) }));
  const dt = 1 / 60;
  let worstPost = 0; // max |y_post - gapY| while a column overlaps (collision view)
  let worstGap = Infinity;
  let death = null;
  for (let i = 0; i < ticks && state.phase === 'playing'; i++) {
    const L = state.lantern;
    const g = targetGate(state);
    const target = g ? g.gapY : WORLD_HEIGHT / 2;
    const vyNext = Math.min(L.vy + GRAVITY * dt, TERMINAL_VY);
    if (L.y + vyNext * dt > target + safeLow) flap(state);
    update(state, dt);
    // measure POST-update position (this is what collisions test)
    for (const gg of state.gates) {
      if (gg.x < LANTERN_X + LANTERN_RADIUS && gg.x + GATE_WIDTH > LANTERN_X - LANTERN_RADIUS) {
        const off = Math.abs(state.lantern.y - gg.gapY);
        if (off > worstPost) { worstPost = off; worstGap = gg.gap; }
      }
    }
    if (state.phase !== 'playing') {
      death = { y: +state.lantern.y.toFixed(1), vy: +state.lantern.vy.toFixed(1) };
      const tg = state.gates.find((gg) => gg.x < LANTERN_X + LANTERN_RADIUS && gg.x + GATE_WIDTH > LANTERN_X - LANTERN_RADIUS);
      death.off = tg ? +(state.lantern.y - tg.gapY).toFixed(1) : null;
      death.gap = tg ? tg.gap : null;
      death.gapY = tg ? tg.gapY : null;
      break;
    }
  }
  return { seed, safeLow, score: state.score, phase: state.phase,
           worstPost: +worstPost.toFixed(1), worstGap, time: +state.time.toFixed(1), death };
}

const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
console.log(`RISE=${RISE.toFixed(1)} BAND=${BAND}`);
for (const safeLow of [20, 25, 30]) {
  const results = SEEDS.map((s) => run(s, safeLow));
  const ok = results.filter((r) => r.phase === 'playing').length;
  const minScore = Math.min(...results.map((r) => r.score));
  const worst = Math.max(...results.map((r) => r.worstPost));
  console.log(`safeLow=${safeLow}: survived ${ok}/${SEEDS.length} (2 min), minScore=${minScore}, worstPostUpdateOffset=${worst} (band ${BAND})`);
  for (const r of results) {
    if (r.phase !== 'playing' || r.score < 25) console.log('  ', JSON.stringify(r));
  }
}