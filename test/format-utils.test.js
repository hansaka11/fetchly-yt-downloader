import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildFileName, formatDuration, isoDateFromYtdlp, sanitizeFileName } from '../server/lib/format.js';

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const char = (codePoint) => String.fromCodePoint(codePoint);

test('replaces characters that are not allowed in file names', () => {
  assert.equal(sanitizeFileName('AC/DC: Back <in> Black?'), 'AC DC Back in Black');
  assert.equal(sanitizeFileName('a\\b|c*d"e'), 'a b c d e');
  assert.equal(sanitizeFileName('Title... '), 'Title');
  assert.equal(sanitizeFileName('CON'), '_CON');
  assert.equal(sanitizeFileName('nul'), '_nul');
});

test('removes control and direction-override characters', () => {
  const rlo = char(0x202e);
  assert.equal(sanitizeFileName(`song${rlo}gnp.exe`), 'songgnp.exe');
  assert.equal(sanitizeFileName(`a${char(0x200b)}b${char(0xfeff)}c${char(0x07)}d`), 'abcd');
  assert.equal(sanitizeFileName('line one\nline two\tend'), 'line one line two end');
});

test('keeps zero-width joiners used in scripts and emoji', () => {
  const zwj = char(0x200d);
  const joinedScript = `A${zwj}B Script`;
  assert.equal(sanitizeFileName(joinedScript), joinedScript);
  const family = `👨${zwj}👩${zwj}👧`;
  assert.equal(sanitizeFileName(family), family);
});

test('truncates long titles by bytes without splitting characters', () => {
  const zwj = char(0x200d);
  for (const unit of ['English ', `A${zwj}B `, '👨‍👩‍👧 ', 'Formula 1 ']) {
    const original = unit.repeat(60);
    const out = sanitizeFileName(original, 120);
    assert.ok(Buffer.byteLength(out) <= 120, `${Buffer.byteLength(out)} bytes`);
    assert.ok(out.length > 0);
    assert.ok(original.startsWith(out));
    const boundaries = new Set([...graphemes.segment(original)].map((s) => s.index));
    assert.ok(boundaries.has(out.length), 'ends on a character boundary');
  }
});

test('builds download file names', () => {
  assert.equal(buildFileName('My Video', 'video', 1080), 'My Video (1080p).mp4');
  assert.equal(buildFileName('Podcast: Ep. 1', 'audio', 320), 'Podcast Ep. 1 (320kbps).mp3');
  assert.equal(buildFileName('???', 'audio', 128), 'youtube-download (128kbps).mp3');
});

test('formats durations and dates', () => {
  assert.equal(formatDuration(754), '12:34');
  assert.equal(formatDuration(3723), '1:02:03');
  assert.equal(formatDuration(59.6), '1:00');
  assert.equal(formatDuration(-1), null);
  assert.equal(formatDuration(Number.NaN), null);
  assert.equal(isoDateFromYtdlp('20240131'), '2024-01-31');
  assert.equal(isoDateFromYtdlp('2024-01-31'), null);
  assert.equal(isoDateFromYtdlp(undefined), null);
});
