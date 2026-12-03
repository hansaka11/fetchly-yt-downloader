import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cors } from '../server/app.js';

/** Runs the middleware once against a fake request and returns what it did. */
function run(options, { origin, method = 'GET' } = {}) {
  const headers = {};
  const vary = [];
  let status = null;
  let nextCalled = false;
  const req = { method, get: (name) => (name === 'Origin' ? origin : undefined) };
  const res = {
    set(name, value) {
      if (typeof name === 'object') Object.assign(headers, name);
      else headers[name] = value;
      return this;
    },
    vary(field) {
      vary.push(field);
      return this;
    },
    sendStatus(code) {
      status = code;
      return this;
    },
  };
  cors(options)(req, res, () => {
    nextCalled = true;
  });
  return { headers, vary, status, nextCalled };
}

test('allows any site when ALLOWED_ORIGIN is not set', () => {
  const { headers, vary, nextCalled } = run({ allowedOrigins: [] }, { origin: 'https://my-fetchly.example' });
  assert.equal(headers['Access-Control-Allow-Origin'], 'https://my-fetchly.example');
  assert.deepEqual(vary, ['Origin']);
  assert.equal(nextCalled, true);
});

test('answers preflight requests for every method the app uses, including Cancel (DELETE)', () => {
  const { headers, status, nextCalled } = run({ allowedOrigins: [] }, { origin: 'https://fetchly.vercel.app', method: 'OPTIONS' });
  assert.equal(status, 204);
  assert.equal(nextCalled, false);
  assert.equal(headers['Access-Control-Allow-Methods'], 'GET, POST, DELETE, OPTIONS');
  assert.equal(headers['Access-Control-Max-Age'], '7200');
});

test('only allows the listed sites when ALLOWED_ORIGIN is set', () => {
  const options = { allowedOrigins: ['https://fetchly.vercel.app'] };
  assert.equal(run(options, { origin: 'https://fetchly.vercel.app' }).headers['Access-Control-Allow-Origin'], 'https://fetchly.vercel.app');
  assert.equal(run(options, { origin: 'https://attacker.example' }).headers['Access-Control-Allow-Origin'], undefined);
  assert.equal(run(options, { origin: 'https://attacker.example', method: 'OPTIONS' }).headers['Access-Control-Allow-Methods'], undefined);
});

test('ignores malformed origins and same-origin requests', () => {
  assert.equal(run({ allowedOrigins: [] }, { origin: 'null' }).headers['Access-Control-Allow-Origin'], undefined);
  assert.equal(run({ allowedOrigins: [] }, { origin: 'javascript:alert(1)' }).headers['Access-Control-Allow-Origin'], undefined);
  const sameOrigin = run({ allowedOrigins: [] }, {});
  assert.deepEqual(sameOrigin.headers, {});
  assert.equal(sameOrigin.nextCalled, true);
});
