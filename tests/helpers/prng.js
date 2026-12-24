// Test helper: seeded mulberry32 PRNG.
//
// Used by tests/logic.test.js (STEP 3) so every gate-position and gapY
// assertion runs against a fully repeatable sequence, per the API contract
// agreed with the coder: `createGame({ rng })` accepts any [0,1) float
// function. This helper is test infrastructure only — it imports nothing
// from src/ and is not itself a test file (name matches no node --test
// pattern).

/**
 * @param {number} seed any 32-bit integer (coerced with >>> 0)
 * @returns {() => number} deterministic PRNG yielding floats in [0, 1)
 */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}