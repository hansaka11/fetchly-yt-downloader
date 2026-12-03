import fs from 'node:fs';
import path from 'node:path';
import { runProcess } from '../lib/process.js';

const IS_WINDOWS = process.platform === 'win32';
const MIN_NODE_FOR_YTDLP = 22;

async function probe(command, args, timeoutMs = 30_000) {
  const { code, stdout, stderr } = await runProcess(command, args, { timeoutMs }).done;
  return { ok: code === 0, output: `${stdout}\n${stderr}`.trim() };
}

/** A .js/.mjs "binary" runs through the current Node (used by demo mode and tests). */
function commandFor(file) {
  return /\.[cm]?js$/i.test(file)
    ? { command: process.execPath, prefixArgs: [file] }
    : { command: file, prefixArgs: [] };
}

/**
 * Finds a working yt-dlp. Order: demo fake → YTDLP_PATH → ./bin (from `npm run setup`)
 * → `yt-dlp` on PATH → `python -m yt_dlp` (pip installs whose Scripts folder isn't on PATH).
 */
async function resolveYtdlp(config) {
  const candidates = [];
  if (config.demo) {
    candidates.push({ ...commandFor(path.join(config.demoDir, 'fake-yt-dlp.mjs')), source: 'demo' });
  } else if (config.ytdlpPath) {
    candidates.push({ ...commandFor(config.ytdlpPath), source: 'YTDLP_PATH in .env' });
  } else {
    const local = path.join(config.rootDir, 'bin', IS_WINDOWS ? 'yt-dlp.exe' : 'yt-dlp');
    if (fs.existsSync(local)) candidates.push({ command: local, prefixArgs: [], source: 'bin folder, from npm run setup' });
    candidates.push({ command: 'yt-dlp', prefixArgs: [], source: 'system PATH' });
    for (const python of IS_WINDOWS ? ['py', 'python'] : ['python3', 'python']) {
      candidates.push({ command: python, prefixArgs: ['-m', 'yt_dlp'], source: `${python} -m yt_dlp` });
    }
  }

  for (const candidate of candidates) {
    const result = await probe(candidate.command, [...candidate.prefixArgs, '--version']);
    const version = result.output.split(/\r?\n/).map((l) => l.trim()).findLast((l) => /^\d{4}\.\d{2}\.\d{2}/.test(l));
    if (result.ok && version) return { available: true, version, ...candidate };
  }
  return { available: false, version: null, command: null, prefixArgs: [], source: null };
}

/** Finds ffmpeg. Order: FFMPEG_PATH → ffmpeg on PATH → the optional ffmpeg-static package. */
async function resolveFfmpeg(config) {
  if (config.demo) return { available: true, version: 'demo', location: null, source: 'demo' };

  const candidates = [];
  if (config.ffmpegPath) candidates.push({ command: config.ffmpegPath, source: 'FFMPEG_PATH in .env', passLocation: true });
  candidates.push({ command: 'ffmpeg', source: 'system PATH', passLocation: false });
  try {
    const { default: staticPath } = await import('ffmpeg-static');
    if (staticPath && fs.existsSync(staticPath)) {
      candidates.push({ command: staticPath, source: 'ffmpeg-static package', passLocation: true });
    }
  } catch {
    // Optional dependency not installed.
  }

  for (const candidate of candidates) {
    const result = await probe(candidate.command, ['-hide_banner', '-version'], 15_000);
    if (result.ok) {
      return {
        available: true,
        version: result.output.match(/ffmpeg version (\S+)/)?.[1] ?? 'unknown',
        // yt-dlp finds ffmpeg on PATH by itself; other locations are passed via --ffmpeg-location.
        location: candidate.passLocation ? candidate.command : null,
        source: candidate.source,
      };
    }
  }
  return { available: false, version: null, location: null, source: null };
}

/** yt-dlp needs a JavaScript runtime for YouTube. It prefers Deno; otherwise we lend it this Node. */
async function resolveJsRuntime(config) {
  const nodeMajor = Number(process.versions.node.split('.')[0]);
  if (!config.demo) {
    const deno = await probe('deno', ['--version'], 10_000);
    const version = deno.ok ? deno.output.match(/deno (\S+)/)?.[1] : null;
    if (version) return { name: 'deno', version, supported: true };
  }
  return { name: 'node', version: process.versions.node, supported: nodeMajor >= MIN_NODE_FOR_YTDLP };
}

export class Tools {
  constructor(config) {
    this.config = config;
    this.ytdlp = { available: false };
    this.ffmpeg = { available: false };
    this.jsRuntime = { name: 'node', version: process.versions.node, supported: false };
    this.checkedAt = null;
  }

  async refresh() {
    const [ytdlp, ffmpeg, jsRuntime] = await Promise.all([
      resolveYtdlp(this.config),
      resolveFfmpeg(this.config),
      resolveJsRuntime(this.config),
    ]);
    Object.assign(this, { ytdlp, ffmpeg, jsRuntime, checkedAt: new Date().toISOString() });
    return this;
  }

  summary() {
    return {
      ytdlp: { available: this.ytdlp.available, version: this.ytdlp.version, source: this.ytdlp.source },
      ffmpeg: { available: this.ffmpeg.available, version: this.ffmpeg.version, source: this.ffmpeg.source },
      jsRuntime: this.jsRuntime,
      checkedAt: this.checkedAt,
    };
  }
}
