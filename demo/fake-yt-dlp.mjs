#!/usr/bin/env node
/**
 * A stand-in for yt-dlp used by demo mode (`npm run demo`) and the tests.
 * It understands the subset of options the server uses, prints progress in the
 * same format real yt-dlp does (rendering the --progress-template it is given),
 * and "downloads" a short bars-and-tone test clip. No network access.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEMO_ERRORS, buildDemoInfo } from './demo-info.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SPEED = process.env.FAKE_YTDLP_FAST === '1' ? 0.05 : 1;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms * SPEED));

const argv = process.argv.slice(2);
const has = (flag) => argv.includes(flag);
const values = (flag) => argv.flatMap((arg, i) => (arg === flag && i + 1 < argv.length ? [argv[i + 1]] : []));
const value = (flag) => values(flag)[0];

function videoIdFrom(args) {
  const url = args.findLast((arg) => /^https?:\/\//.test(arg));
  if (!url) return 'demoVideo01';
  try {
    const parsed = new URL(url);
    return parsed.searchParams.get('v') || parsed.pathname.split('/').filter(Boolean).at(-1) || 'demoVideo01';
  } catch {
    return 'demoVideo01';
  }
}

/** Renders %(a.b)s placeholders like yt-dlp's output templates (enough for our templates). */
function render(template, data) {
  return template.replace(/%%|%\(([\w.]+)\)s/g, (match, key) => {
    if (match === '%%') return '%';
    const found = key.split('.').reduce((obj, part) => (obj == null ? undefined : obj[part]), data);
    return found === undefined || found === null ? 'NA' : String(found);
  });
}

function templates(flag, type) {
  return values(flag)
    .filter((t) => t.startsWith(`${type}:`))
    .map((t) => t.slice(type.length + 1));
}

// Thrown to stop with an error; written out (and flushed) by the handler at the bottom.
class FakeExit extends Error {}
function fail(message) {
  throw new FakeExit(message);
}

async function main() {
  if (has('--version')) {
    process.stdout.write('2026.11.23\n');
    return;
  }

  const infoFile = value('--load-info-json');
  const info = infoFile ? JSON.parse(fs.readFileSync(infoFile, 'utf8')) : null;
  const id = info?.id ?? videoIdFrom(argv);

  if (has('--dump-single-json') || has('-J')) {
    await sleep(900);
    if (DEMO_ERRORS[id]) fail(DEMO_ERRORS[id]);
    process.stdout.write(`${JSON.stringify(buildDemoInfo(id))}\n`);
    return;
  }

  // Download mode
  if (DEMO_ERRORS[id]) fail(DEMO_ERRORS[id]);
  const meta = info ?? buildDemoInfo(id);
  const selector = (value('-f') ?? 'best').split('/')[0];
  const partIds = selector.split('+');
  const audioOnly = has('--extract-audio') || has('-x');
  const output = value('-o') ?? path.join(process.cwd(), 'media.%(ext)s');
  const ext = audioOnly ? 'mp3' : 'mp4';
  const filepath = output.replace('%(ext)s', ext).replaceAll('%%', '%');

  const downloadTpl = templates('--progress-template', 'download')[0] ?? '[download] %(progress._percent_str)s';
  const postTpl = templates('--progress-template', 'postprocess')[0];
  const printTpl = values('--print').filter((t) => t.startsWith('after_move:')).map((t) => t.slice('after_move:'.length));

  for (const [index, formatId] of partIds.entries()) {
    const format = meta.formats?.find((f) => String(f.format_id) === formatId) ?? {};
    const total = format.filesize ?? 12_000_000;
    const isAudioPart = !format.vcodec || format.vcodec === 'none';
    const ticks = isAudioPart ? 8 : 16;
    const durationMs = isAudioPart ? 800 : 2400;

    for (let tick = 0; tick <= ticks; tick += 1) {
      const downloaded = Math.round((total * tick) / ticks);
      const speed = total / (durationMs / 1000);
      const eta = Math.max(0, Math.round((total - downloaded) / speed));
      const status = tick === ticks ? 'finished' : 'downloading';
      process.stdout.write(
        `${render(downloadTpl, {
          info: { ...meta, format_id: formatId },
          progress: { status, downloaded_bytes: downloaded, total_bytes: total, speed: tick ? speed : null, eta: tick ? eta : null },
        })}\n`
      );
      if (id === 'dlFailVideo' && index === 0 && tick === 5) {
        fail('ERROR: unable to download video data: HTTP Error 403: Forbidden');
      }
      if (tick < ticks) await sleep(durationMs / ticks);
    }
  }

  const steps = audioOnly
    ? [['FixupM4a', 50], ['ExtractAudio', 1000], ['Metadata', 200], ['EmbedThumbnail', 250], ['MoveFiles', 50]]
    : [['Merger', 600], ['VideoRemuxer', 50], ['Metadata', 200], ['MoveFiles', 50]];
  for (const [name, ms] of steps) {
    // Real yt-dlp prints post-processing progress on stderr when --print is used (quiet mode).
    if (postTpl) process.stderr.write(`${render(postTpl, { progress: { postprocessor: name, status: 'started' } })}\n`);
    await sleep(ms);
    if (postTpl) process.stderr.write(`${render(postTpl, { progress: { postprocessor: name, status: 'finished' } })}\n`);
  }

  fs.mkdirSync(path.dirname(filepath), { recursive: true });
  fs.copyFileSync(path.join(HERE, audioOnly ? 'sample.mp3' : 'sample.mp4'), filepath);
  for (const tpl of printTpl) process.stdout.write(`${render(tpl, { filepath })}\n`);
}

main().catch((err) => {
  process.stderr.write(err instanceof FakeExit ? `${err.message}\n` : `ERROR: ${err.message}\n`);
  process.exitCode = 1;
});
