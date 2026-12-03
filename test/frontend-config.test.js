import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { test } from 'node:test';
import { apiUrl } from '../public/js/api.js';

const configScript = await readFile(new URL('../public/js/config.js', import.meta.url), 'utf8');

function configuredApiBase(hostname) {
  const context = { window: { location: { hostname } } };
  vm.runInNewContext(configScript, context);
  return context.window.API_BASE_URL;
}

test('uses relative API paths on local hosts and the production backend elsewhere', () => {
  assert.equal(configuredApiBase('localhost'), '');
  assert.equal(configuredApiBase('127.0.0.1'), '');
  assert.equal(configuredApiBase('fetchly.vercel.app'), 'https://fetchly-api.onrender.com');
});

test('joins API paths without double slashes', (t) => {
  const originalWindow = globalThis.window;
  t.after(() => {
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
  });

  globalThis.window = { API_BASE_URL: 'https://fetchly-api.onrender.com/' };
  assert.equal(apiUrl('/api/health'), 'https://fetchly-api.onrender.com/api/health');

  globalThis.window = { API_BASE_URL: '' };
  assert.equal(apiUrl('/api/health'), '/api/health');
});
