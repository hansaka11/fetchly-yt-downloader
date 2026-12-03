import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { loadConfig, writeCloudCookies } from '../server/config.js';
import { YtDlp } from '../server/services/ytdlp.js';

test('writes Base64 cloud cookies to the configured private temp file', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'fetchly-cookies-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const cookiesFile = path.join(dir, 'cookies.txt');
  const contents = '# Netscape HTTP Cookie File\n.youtube.com\tTRUE\t/\tTRUE\t0\tSID\tsecret\n';
  const config = loadConfig({
    argv: [],
    env: { YT_DLP_COOKIES_BASE64: Buffer.from(contents).toString('base64') },
    overrides: { cloudCookiesFile: cookiesFile },
  });

  await writeCloudCookies(config);

  assert.equal(await fs.readFile(cookiesFile, 'utf8'), contents);
  const ytdlp = new YtDlp({
    config: { ...config, demo: false, cookiesFile: 'local-cookies.txt', remoteComponents: [] },
    tools: { ffmpeg: { location: null } },
  });
  assert.deepEqual(ytdlp.commonArgs().slice(-2), ['--cookies', cookiesFile]);
});

test('rejects invalid Base64 cloud cookies instead of silently ignoring them', async () => {
  const config = loadConfig({ argv: [], env: { YT_DLP_COOKIES_BASE64: 'not valid base64!' } });
  await assert.rejects(writeCloudCookies(config), /valid Base64-encoded cookie data/);
});
