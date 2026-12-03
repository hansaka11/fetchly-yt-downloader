import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildDemoInfo } from '../demo/demo-info.mjs';
import { blockReason, presentInfo, qualityClass, selectFormats } from '../server/services/formats.js';

const info = buildDemoInfo('demoVideo01');

test('picks H.264 video with AAC audio for each MP4 quality', () => {
  const expected = { 1080: '137+140', 720: '136+140', 480: '135+140', 360: '134+140' };
  for (const [quality, selector] of Object.entries(expected)) {
    const choice = selectFormats(info, 'video', Number(quality));
    assert.equal(choice.available, true);
    assert.equal(choice.selector, selector);
    assert.ok(choice.fallbackSelector.startsWith(`${selector}/`), 'exact formats first, then a fallback');
    assert.ok(choice.fallbackSelector.includes(`height<=${quality}`));
    assert.deepEqual(choice.details, ['H.264', '30 fps']);
    assert.equal(choice.approximate, false);
    assert.ok(choice.outputBytes > 0);
  }
  assert.equal(selectFormats(info, 'video', 1080).outputBytes, 235_728_675);
});

test('estimates MP3 sizes from the bitrate and duration', () => {
  const choice = selectFormats(info, 'audio', 320);
  assert.equal(choice.available, true);
  assert.equal(choice.selector, '251');
  assert.equal(choice.fallbackSelector, '251/bestaudio/best');
  assert.equal(choice.approximate, true);
  assert.equal(choice.outputBytes, (320_000 / 8) * 754);
});

test('without ffmpeg only the single-file 360p download is offered', () => {
  const view = presentInfo(info, { ffmpeg: false });
  assert.deepEqual(
    view.video.map((o) => [o.label, o.available]),
    [['1080p', false], ['720p', false], ['480p', false], ['360p', true]]
  );
  assert.equal(view.video[0].reason, 'Needs ffmpeg');
  assert.ok(view.audio.every((o) => !o.available && o.reason === 'Needs ffmpeg'));
});

test('marks qualities the video does not have', () => {
  const view = presentInfo(buildDemoInfo('lowResVideo'));
  const [p1080, p720] = view.video;
  assert.equal(p1080.available, false);
  assert.equal(p1080.reason, 'Not available for this video');
  assert.equal(p720.available, true);
});

test('presents the details the page needs', () => {
  const view = presentInfo(info);
  assert.equal(view.id, 'demoVideo01');
  assert.equal(view.url, 'https://www.youtube.com/watch?v=demoVideo01');
  assert.equal(view.durationText, '12:34');
  assert.equal(view.uploadDate, '2026-04-12');
  assert.equal(view.thumbnailFallback, 'https://i.ytimg.com/vi/demoVideo01/hqdefault.jpg');
  assert.equal(view.video.length, 4);
  assert.equal(view.audio.length, 2);
  assert.deepEqual(view.sourceAudio, { codec: 'Opus', kbps: 135 });
});

test('only links to YouTube channel pages', () => {
  assert.equal(presentInfo({ ...info, channel_url: 'https://www.youtube.com/@DownlinkDemo' }).channelUrl, 'https://www.youtube.com/@DownlinkDemo');
  assert.equal(presentInfo({ ...info, channel_url: 'javascript:alert(1)' }).channelUrl, null);
  assert.equal(presentInfo({ ...info, channel_url: 'https://evil.example/@x' }).channelUrl, null);
});

test('blocks live, upcoming and over-long videos with a reason', () => {
  assert.equal(blockReason(info), null);
  assert.match(blockReason({ ...info, is_live: true, live_status: 'is_live' }), /Live streams/);
  assert.match(blockReason({ ...info, live_status: 'is_upcoming' }), /premiered/);
  assert.match(blockReason(info, { maxDurationSeconds: 600 }), /up to 10:00/);
});

test('classifies portrait and ultrawide videos by their standard quality', () => {
  assert.equal(qualityClass({ width: 1080, height: 1920 }), 1080);
  assert.equal(qualityClass({ width: 1920, height: 800 }), 1080);
  assert.equal(qualityClass({ format_note: '720p60', width: 1280, height: 720 }), 720);
  assert.equal(qualityClass({ width: 854, height: 480 }), 480);
});
