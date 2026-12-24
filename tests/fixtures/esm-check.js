// Fixture for tests/package.test.js — deliberately uses `export` and
// `import.meta`, both of which are SyntaxErrors if Node parses a .js file
// as CommonJS. A successful dynamic import of this file therefore proves
// that the repo-root package.json "type": "module" takes effect.

export const parsedAsESM = typeof import.meta.url === 'string';