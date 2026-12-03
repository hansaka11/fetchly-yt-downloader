import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseYouTubeUrl } from '../shared/youtube-url.js';

const ID = 'aqz-KE-bpKQ';
const CANONICAL = `https://www.youtube.com/watch?v=${ID}`;

test('accepts the common YouTube link formats', () => {
  const inputs = [
    `https://www.youtube.com/watch?v=${ID}`,
    `http://youtube.com/watch?v=${ID}&t=42s`,
    `https://m.youtube.com/watch?v=${ID}&feature=share`,
    `https://music.youtube.com/watch?v=${ID}&list=RDAMVM${ID}`,
    `https://www.youtube.com/watch?list=PL123&v=${ID}`,
    `https://youtu.be/${ID}`,
    `https://youtu.be/${ID}?si=AbCdEf123&t=10`,
    `youtu.be/${ID}`,
    `www.youtube.com/watch?v=${ID}`,
    `https://www.youtube.com/shorts/${ID}`,
    `https://www.youtube.com/embed/${ID}?start=5`,
    `https://www.youtube.com/live/${ID}?feature=shared`,
    `https://www.youtube-nocookie.com/embed/${ID}`,
    `HTTPS://WWW.YOUTUBE.COM/watch?v=${ID}`,
    `  https://youtu.be/${ID}  `,
    ID,
  ];
  for (const input of inputs) {
    assert.deepEqual(parseYouTubeUrl(input), { ok: true, id: ID, url: CANONICAL }, input);
  }
});

test('finds a link inside text copied from a share sheet', () => {
  const result = parseYouTubeUrl(`Watch this! https://youtu.be/${ID}?si=xyz 🔥`);
  assert.deepEqual(result, { ok: true, id: ID, url: CANONICAL });
});

test('always rebuilds a clean canonical URL', () => {
  const result = parseYouTubeUrl(`https://www.youtube.com/watch?v=${ID}&exec=rm%20-rf&list=PL1#t=5`);
  assert.equal(result.url, CANONICAL);
});

test('explains why a link was rejected', () => {
  const cases = {
    '': 'EMPTY',
    '   ': 'EMPTY',
    'just some words': 'INVALID_URL',
    'https://vimeo.com/123456': 'NOT_YOUTUBE',
    'https://notyoutube.com/watch?v=aqz-KE-bpKQ': 'NOT_YOUTUBE',
    'https://youtube.com.evil.example/watch?v=aqz-KE-bpKQ': 'NOT_YOUTUBE',
    'ftp://youtube.com/watch?v=aqz-KE-bpKQ': 'INVALID_URL',
    'https://www.youtube.com/playlist?list=PL123': 'PLAYLIST',
    'https://www.youtube.com/@SomeChannel': 'CHANNEL',
    'https://www.youtube.com/channel/UC1234567890': 'CHANNEL',
    'https://www.youtube.com/': 'NO_VIDEO_ID',
    'https://youtu.be/': 'NO_VIDEO_ID',
    'https://www.youtube.com/watch?v=short': 'BAD_VIDEO_ID',
    'https://www.youtube.com/watch?v=aqz-KE-bpKQ-extra': 'BAD_VIDEO_ID',
  };
  for (const [input, code] of Object.entries(cases)) {
    const result = parseYouTubeUrl(input);
    assert.equal(result.ok, false, input);
    assert.equal(result.code, code, input);
    assert.ok(result.message.length > 10, `message for ${input}`);
  }
});

test('never accepts input that could reach yt-dlp as an option or a non-YouTube target', () => {
  for (const input of ['--exec=calc', '-o /etc/passwd', 'javascript:alert(1)', 'file:///etc/passwd', null, undefined, 42]) {
    assert.equal(parseYouTubeUrl(input).ok, false, String(input));
  }
});
