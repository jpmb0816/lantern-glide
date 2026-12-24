// Tests for the seeded-PRNG test helper (tests/helpers/prng.js).
// STEP 3's logic tests depend on this helper being deterministic and in
// range, so it gets its own guarantees verified up front.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mulberry32 } from './helpers/prng.js';

test('same seed produces the identical sequence (repeatable)', () => {
  const a = mulberry32(12345);
  const b = mulberry32(12345);
  const seqA = Array.from({ length: 1000 }, () => a());
  const seqB = Array.from({ length: 1000 }, () => b());
  assert.deepEqual(seqA, seqB);
});

test('different seeds produce different sequences', () => {
  const a = mulberry32(1);
  const b = mulberry32(2);
  const seqA = Array.from({ length: 100 }, () => a());
  const seqB = Array.from({ length: 100 }, () => b());
  assert.notDeepEqual(seqA, seqB);
});

test('every value is in [0, 1) across many seeds and samples', () => {
  for (const seed of [0, 1, 42, 0xdeadbeef, 2 ** 31 - 1, -7]) {
    const rng = mulberry32(seed);
    for (let i = 0; i < 5000; i++) {
      const v = rng();
      assert.ok(Number.isFinite(v), `seed ${seed}: expected finite, got ${v}`);
      assert.ok(v >= 0 && v < 1, `seed ${seed}: value out of range [0,1): ${v}`);
    }
  }
});

test('sequence is not degenerate (mean near 0.5, some variance)', () => {
  const rng = mulberry32(7);
  const n = 20000;
  let sum = 0;
  let min = 1;
  let max = 0;
  for (let i = 0; i < n; i++) {
    const v = rng();
    sum += v;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const mean = sum / n;
  assert.ok(mean > 0.45 && mean < 0.55, `mean ${mean} suspiciously far from 0.5`);
  assert.ok(min < 0.05 && max > 0.95, `expected wide spread, got [${min}, ${max}]`);
});