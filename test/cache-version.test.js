import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// Vercel keeps /css, /js and /shared files for an hour, so every link to them carries "?v=N".
// Bumping N in index.html and app.js together makes visitors fetch the new files at once.
// This test fails if one of them was missed.

const read = (file) => readFile(new URL(`../${file}`, import.meta.url), 'utf8');

test('every stylesheet, script and module link uses the same ?v= version', async () => {
  const html = await read('public/index.html');
  const app = await read('public/js/app.js');

  const links = [...html.matchAll(/(?:src|href)="(\/(?:css|js|shared)\/[^"]+)"/g)].map((m) => m[1]);
  const imports = [...app.matchAll(/^import .* from '([^']+)';$/gm)].map((m) => m[1]);
  assert.ok(links.length >= 8, 'expected the CSS, scripts and module preloads in index.html');
  assert.equal(imports.length, 4, 'expected the four module imports at the top of app.js');

  const versions = new Set();
  for (const url of [...links, ...imports]) {
    const version = url.match(/\?v=(\w+)$/)?.[1];
    assert.ok(version, `${url} has no ?v= version`);
    versions.add(version);
  }
  assert.equal(versions.size, 1, `mixed versions: ${[...versions].join(', ')}`);
});

test('every module app.js imports is preloaded with the exact same URL', async () => {
  const html = await read('public/index.html');
  const app = await read('public/js/app.js');

  const preloads = new Set([...html.matchAll(/<link rel="modulepreload" href="([^"]+)">/g)].map((m) => m[1]));
  const imports = [...app.matchAll(/^import .* from '([^']+)';$/gm)].map((m) => new URL(m[1], 'https://x/js/app.js').pathname + new URL(m[1], 'https://x/js/app.js').search);
  for (const url of imports) assert.ok(preloads.has(url), `${url} is imported but not preloaded (or the URLs differ)`);
});
