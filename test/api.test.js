// End-to-end API tests in demo mode: a stand-in yt-dlp (demo/fake-yt-dlp.mjs) replaces the real one,
// so these run offline and never contact YouTube.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { createApp, createContext } from '../server/app.js';
import { loadConfig, ROOT_DIR } from '../server/config.js';

const VIDEO = 'https://www.youtube.com/watch?v=demoVideo01';
let base;
let server;
let context;
let tmpDir;

before(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'downlink-test-'));
  const config = loadConfig({
    argv: [],
    env: {},
    overrides: {
      demo: true,
      tmpDir,
      rateLimitPerMinute: 1000,
      allowedOrigins: ['https://fetchly.vercel.app', 'https://*.vercel.app', 'http://localhost:3000'],
    },
  });
  context = await createContext(config);
  server = createApp(context).listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  server.closeAllConnections();
  server.close();
  await context.jobs.shutdown();
  await fs.rm(tmpDir, { recursive: true, force: true });
  delete process.env.FAKE_YTDLP_FAST;
});

const api = async (pathname, options = {}) => {
  const response = await fetch(base + pathname, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...options.headers },
  });
  const body = response.headers.get('content-type')?.includes('json') ? await response.json() : await response.text();
  return { status: response.status, headers: response.headers, body };
};

const startDownload = (type, quality, url = VIDEO) =>
  api('/api/downloads', { method: 'POST', body: JSON.stringify({ url, type, quality }) });

/** Reads Server-Sent Events until the job finishes. */
async function followEvents(id, { timeoutMs = 30_000, onUpdate } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const updates = [];
  try {
    const response = await fetch(`${base}/api/downloads/${id}/events`, { signal: controller.signal });
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /^text\/event-stream/);
    const decoder = new TextDecoder();
    let buffer = '';
    for await (const chunk of response.body) {
      buffer += decoder.decode(chunk, { stream: true });
      let end;
      while ((end = buffer.indexOf('\n\n')) !== -1) {
        const block = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        const data = /^data: (.*)$/m.exec(block)?.[1];
        if (!/^event: update$/m.test(block) || !data) continue;
        const view = JSON.parse(data);
        updates.push(view);
        await onUpdate?.(view);
        if (['done', 'error', 'cancelled'].includes(view.status)) return updates;
      }
    }
    return updates;
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

test('health check reports the tools in use', async () => {
  const { status, body } = await api('/api/health');
  assert.equal(status, 200);
  assert.equal(body.status, 'ok');
  assert.equal(body.ok, true);
  assert.equal(body.demo, true);
  assert.equal(body.ytdlp.available, true);
  assert.equal(body.ffmpeg.available, true);
});

test('serves the page with security headers', async () => {
  const { status, headers, body } = await api('/');
  assert.equal(status, 200);
  assert.match(body, /<title>Fetchly/);
  assert.match(headers.get('content-security-policy'), /script-src 'self'/);
  assert.equal(headers.get('x-content-type-options'), 'nosniff');
  const shared = await api('/shared/youtube-url.js');
  assert.match(shared.headers.get('content-type'), /javascript/);
});

test('allows configured origins and Vercel previews with download headers exposed', async () => {
  const allowed = await api('/api/health', { headers: { Origin: 'https://fetchly.vercel.app' } });
  assert.equal(allowed.headers.get('access-control-allow-origin'), 'https://fetchly.vercel.app');
  assert.equal(allowed.headers.get('access-control-expose-headers'), 'Content-Disposition');

  const preview = await api('/api/health', { headers: { Origin: 'https://fetchly-git-main-example.vercel.app' } });
  assert.equal(preview.headers.get('access-control-allow-origin'), 'https://fetchly-git-main-example.vercel.app');

  const preflight = await fetch(`${base}/api/downloads`, {
    method: 'OPTIONS',
    headers: {
      Origin: 'https://fetchly-git-main-example.vercel.app',
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'content-type',
    },
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-methods'), 'GET, POST, DELETE, OPTIONS');

  const blocked = await api('/api/health', { headers: { Origin: 'https://attacker.example' } });
  assert.equal(blocked.headers.get('access-control-allow-origin'), null);
});

test('rejects links that are not YouTube videos', async () => {
  for (const [url, code] of [['', 'EMPTY'], ['https://vimeo.com/1', 'NOT_YOUTUBE'], ['https://www.youtube.com/playlist?list=PL1', 'PLAYLIST']]) {
    const { status, body } = await api(`/api/info?url=${encodeURIComponent(url)}`);
    assert.equal(status, 400, url);
    assert.equal(body.error.code, code);
  }
});

test('passes yt-dlp errors on as plain messages', async () => {
  const { status, body } = await api(`/api/info?url=${encodeURIComponent('https://youtu.be/privateVid1')}`);
  assert.equal(status, 403);
  assert.equal(body.error.code, 'PRIVATE_VIDEO');
  assert.equal(body.error.message, 'This video is private.');
});

test('returns video details and download options', async () => {
  process.env.FAKE_YTDLP_FAST = '1';
  const { status, body } = await api(`/api/info?url=${encodeURIComponent(VIDEO)}`);
  assert.equal(status, 200);
  assert.equal(body.title, 'City lights timelapse (demo sample)');
  assert.equal(body.channel, 'Downlink Demo');
  assert.equal(body.duration, 754);
  assert.deepEqual(body.video.map((o) => o.quality), ['1080', '720', '480', '360']);
  assert.deepEqual(body.audio.map((o) => o.quality), ['320', '128']);
  assert.ok([...body.video, ...body.audio].every((o) => o.available && o.size > 0));
});

test('downloads an MP4 with live progress, then serves the file', async () => {
  process.env.FAKE_YTDLP_FAST = '1';
  const created = await startDownload('video', 720);
  assert.equal(created.status, 202);
  assert.match(created.body.id, /^job-[a-f0-9]{16}$/);

  const updates = await followEvents(created.body.id);
  const last = updates.at(-1);
  assert.equal(last.status, 'done', JSON.stringify(last.error));
  assert.equal(last.fileName, 'City lights timelapse (demo sample) (720p).mp4');
  assert.ok(updates.some((u) => u.stage === 'downloading' && u.percent > 0), 'reported download progress');

  const file = await fetch(base + last.fileUrl);
  assert.equal(file.status, 200);
  assert.equal(file.headers.get('content-type'), 'video/mp4');
  assert.match(file.headers.get('content-disposition'), /attachment; filename=.*720p\)\.mp4/);
  const bytes = Buffer.from(await file.arrayBuffer());
  const sample = await fs.readFile(path.join(ROOT_DIR, 'demo', 'sample.mp4'));
  assert.ok(bytes.equals(sample));

  // Asking again reuses the finished file instead of downloading twice.
  const again = await startDownload('video', 720);
  assert.equal(again.status, 200);
  assert.equal(again.body.id, created.body.id);
});

test('converts audio to MP3', async () => {
  process.env.FAKE_YTDLP_FAST = '1';
  const created = await startDownload('audio', 320);
  const last = (await followEvents(created.body.id)).at(-1);
  assert.equal(last.status, 'done');
  assert.equal(last.fileName, 'City lights timelapse (demo sample) (320kbps).mp3');
  const file = await fetch(base + last.fileUrl);
  assert.equal(file.headers.get('content-type'), 'audio/mpeg');
  await file.arrayBuffer();
});

test('cancels a running download', async () => {
  delete process.env.FAKE_YTDLP_FAST; // normal speed, so there's time to cancel
  const created = await startDownload('video', 480);
  const notReady = await api(`/api/downloads/${created.body.id}/file`);
  assert.equal(notReady.status, 409);
  assert.equal(notReady.body.error.code, 'NOT_READY');

  let cancelled = false;
  const updates = await followEvents(created.body.id, {
    onUpdate: async (view) => {
      if (!cancelled && view.stage === 'downloading') {
        cancelled = true;
        const { status, body } = await api(`/api/downloads/${created.body.id}`, { method: 'DELETE' });
        assert.equal(status, 200);
        assert.equal(body.status, 'cancelled');
      }
    },
  });
  assert.equal(updates.at(-1).status, 'cancelled');
});

test('retries once with a fresh link, then reports a failed download', async () => {
  delete process.env.FAKE_YTDLP_FAST;
  const created = await startDownload('video', 360, 'https://youtu.be/dlFailVideo');
  const updates = await followEvents(created.body.id);
  const last = updates.at(-1);
  assert.equal(last.status, 'error');
  assert.equal(last.error.code, 'FORBIDDEN');
  assert.ok(updates.some((u) => u.stage === 'retrying'), 'tried again with a fresh link');
});

test('validates download requests', async () => {
  assert.equal((await startDownload('video', 999)).body.error.code, 'BAD_QUALITY');
  assert.equal((await startDownload('gif', 720)).body.error.code, 'BAD_TYPE');
  assert.equal((await startDownload('video', 720, 'https://vimeo.com/1')).body.error.code, 'NOT_YOUTUBE');
  const badJson = await api('/api/downloads', { method: 'POST', body: '{"url":' });
  assert.equal(badJson.status, 400);
  assert.equal(badJson.body.error.code, 'BAD_JSON');
});

test('unknown downloads and endpoints return 404', async () => {
  const job = await api('/api/downloads/job-0000000000000000');
  assert.equal(job.status, 404);
  assert.equal(job.body.error.code, 'JOB_NOT_FOUND');
  const endpoint = await api('/api/nope');
  assert.equal(endpoint.status, 404);
  assert.equal(endpoint.body.error.code, 'NOT_FOUND');
});
