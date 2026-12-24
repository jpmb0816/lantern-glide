// STEP 1 regression tests: the repo-root package.json must be valid JSON
// with "type": "module" so Node treats src/*.js as ES modules and the
// `node --test` suite (README "Tech rules") can run. Project rule: no
// libraries, so no dependencies may be declared.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkgPath = path.join(repoRoot, 'package.json');

function readPkg() {
  return JSON.parse(readFileSync(pkgPath, 'utf8'));
}

test('package.json exists at the repo root and is valid JSON', () => {
  const pkg = readPkg();
  assert.ok(pkg !== null && typeof pkg === 'object', 'package.json must parse to an object');
});

test('package.json sets "type": "module" so src/*.js load as ES modules', () => {
  assert.equal(readPkg().type, 'module');
});

test('package.json declares no dependencies (project rule: no libraries)', () => {
  const pkg = readPkg();
  const declared = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
  assert.deepEqual(declared, {}, 'no dependencies or devDependencies allowed');
});

test('Node parses .js files as ES modules, not CommonJS', async () => {
  // The fixture uses `export` + `import.meta`; without "type": "module"
  // this dynamic import would throw a SyntaxError instead of resolving.
  const mod = await import('./fixtures/esm-check.js');
  assert.equal(mod.parsedAsESM, true);
});