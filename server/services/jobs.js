import crypto from 'node:crypto';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { AppError, ytdlpError } from '../lib/errors.js';
import { buildFileName } from '../lib/format.js';
import { killTree } from '../lib/process.js';
import { AUDIO_QUALITIES, VIDEO_QUALITIES, blockReason, selectFormats } from './formats.js';
import { canonicalUrl } from './ytdlp.js';

const JOB_DIR_NAME = /^job-[a-f0-9]{16}$/;
const TERMINAL = new Set(['done', 'error', 'cancelled']);
const ABANDON_AFTER_MS = 90_000; // nobody watching a running job → stop it
const FORGET_FAILED_AFTER_MS = 10 * 60_000;
const EMIT_INTERVAL_MS = 200;
// Failures that a retry with fresh metadata can't fix.
const PERMANENT_FAILURE = /No space left|ENOSPC|ffmpeg|ffprobe/i;
const TEMP_FILE = /\.(part|ytdl|json|temp|webp|jpe?g|png)$/i;

const POSTPROCESS_STAGES = {
  Merger: ['merging', 'Merging video and audio'],
  ExtractAudio: ['converting', 'Converting to MP3'],
  VideoRemuxer: ['finishing', 'Packaging as MP4'],
  Metadata: ['finishing', 'Adding title and channel tags'],
  EmbedThumbnail: ['finishing', 'Adding cover art'],
};

const toNumber = (value) => {
  if (!value || value === 'NA' || value === 'None') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

const optionLabel = (type, quality) =>
  (type === 'video' ? VIDEO_QUALITIES : AUDIO_QUALITIES).find((q) => q.quality === quality)?.label ?? quality;

function isInside(dir, file) {
  const relative = path.relative(dir, file);
  return Boolean(relative) && !relative.startsWith('..') && !path.isAbsolute(relative);
}

/**
 * Runs downloads as background jobs:
 *   queued → running (starting → downloading → merging/converting → finishing) → done | error | cancelled
 * Progress is pushed to subscribers (the SSE endpoint). Finished files stay on disk for
 * FILE_TTL_MINUTES so "Download again" works, then they are deleted.
 */
export class JobManager {
  #jobs = new Map();
  #queue = [];
  #running = 0;
  #sweeper;

  constructor({ config, tools, ytdlp, infoCache }) {
    this.config = config;
    this.tools = tools;
    this.ytdlp = ytdlp;
    this.infoCache = infoCache;
    this.#sweeper = setInterval(() => this.#sweep(), 15_000);
    this.#sweeper.unref();
  }

  /** Creates the temp folder and removes job folders left over from a previous run. */
  async init() {
    await fs.mkdir(this.config.tmpDir, { recursive: true });
    const entries = await fs.readdir(this.config.tmpDir, { withFileTypes: true }).catch(() => []);
    // Only folders this app created (job-<16 hex chars>) are removed; nothing else in TMP_DIR is touched.
    await Promise.all(
      entries
        .filter((entry) => entry.isDirectory() && JOB_DIR_NAME.test(entry.name))
        .map((entry) => fs.rm(path.join(this.config.tmpDir, entry.name), { recursive: true, force: true }))
    );
  }

  get(id) {
    return this.#jobs.get(id) ?? null;
  }

  require(id) {
    const job = this.get(id);
    if (!job) throw new AppError(404, 'JOB_NOT_FOUND', 'This download has expired. Start it again.');
    return job;
  }

  stats() {
    const jobs = [...this.#jobs.values()];
    return {
      running: jobs.filter((j) => j.status === 'running').length,
      queued: jobs.filter((j) => j.status === 'queued').length,
      ready: jobs.filter((j) => j.status === 'done').length,
    };
  }

  /** Starts (or reuses) a download for one video/type/quality. */
  create({ videoId, type, quality, info }) {
    const blocked = blockReason(info, { maxDurationSeconds: this.config.maxDurationSeconds });
    if (blocked) throw new AppError(409, 'BLOCKED', blocked);

    // The same file is already downloading or ready: share it instead of starting over.
    const key = `${videoId}:${type}:${quality}`;
    for (const job of this.#jobs.values()) {
      const active = job.status === 'queued' || job.status === 'running';
      const ready = job.status === 'done' && job.filePath && existsSync(job.filePath);
      if (job.key === key && (active || ready)) {
        this.touch(job);
        return job;
      }
    }

    const selection = selectFormats(info, type, quality, { ffmpeg: this.tools.ffmpeg.available });
    if (!selection.available) {
      const label = optionLabel(type, quality);
      throw selection.reason === 'Needs ffmpeg'
        ? new AppError(409, 'FFMPEG_MISSING', `${label} needs ffmpeg. Install it as described in the README, then restart the server.`)
        : new AppError(409, 'QUALITY_UNAVAILABLE', `${label} isn't available for this video.`);
    }

    const id = `job-${crypto.randomBytes(8).toString('hex')}`;
    const now = Date.now();
    const job = {
      id,
      key,
      videoId,
      type,
      quality,
      fileName: buildFileName(info.title || videoId, type, quality),
      dir: path.join(this.config.tmpDir, id),
      selection,
      status: 'queued',
      stage: 'queued',
      message: 'Waiting for a free download slot',
      percent: null,
      downloadedBytes: 0,
      totalBytes: selection.parts.every((p) => p.bytes) ? selection.parts.reduce((s, p) => s + p.bytes, 0) : null,
      speed: null,
      eta: null,
      partOrder: [],
      partStats: [],
      outputPath: null,
      filePath: null,
      fileSize: null,
      error: null,
      createdAt: now,
      finishedAt: null,
      lastSeenAt: now,
      lastEmitAt: 0,
      emitTimer: null,
      listeners: new Set(),
      child: null,
    };

    this.#jobs.set(id, job);
    this.#queue.push(job);
    this.#pump();
    return job;
  }

  /** Marks a job as being watched (keeps it from being treated as abandoned / expiring). */
  touch(job) {
    job.lastSeenAt = Date.now();
  }

  subscribe(job, listener) {
    job.listeners.add(listener);
    this.touch(job);
    return () => {
      job.listeners.delete(listener);
      this.touch(job);
    };
  }

  cancel(job, message = 'Download cancelled') {
    if (TERMINAL.has(job.status)) return job;
    const wasQueued = job.status === 'queued';
    this.#queue = this.#queue.filter((queued) => queued !== job);
    this.#set(job, { status: 'cancelled', stage: 'cancelled', message, percent: null, speed: null, eta: null, finishedAt: Date.now() }, true);
    if (job.child) killTree(job.child); // #execute removes the folder once the process has exited
    else if (wasQueued) this.#removeDir(job);
    return job;
  }

  view(job) {
    return {
      id: job.id,
      videoId: job.videoId,
      type: job.type,
      quality: job.quality,
      status: job.status,
      stage: job.stage,
      message: job.message,
      percent: job.percent === null ? null : Math.round(job.percent * 10) / 10,
      downloadedBytes: job.downloadedBytes,
      totalBytes: job.totalBytes,
      speed: job.speed === null ? null : Math.round(job.speed),
      eta: job.eta === null ? null : Math.round(job.eta),
      fileName: job.fileName,
      fileSize: job.fileSize,
      fileUrl: job.status === 'done' ? `/api/downloads/${job.id}/file` : null,
      eventsUrl: `/api/downloads/${job.id}/events`,
      error: job.error,
    };
  }

  isTerminal(job) {
    return TERMINAL.has(job.status);
  }

  async shutdown() {
    clearInterval(this.#sweeper);
    const active = [...this.#jobs.values()].filter((job) => job.child);
    for (const job of active) killTree(job.child);
    if (active.length) await new Promise((resolve) => setTimeout(resolve, 500));
    await Promise.all([...this.#jobs.values()].map((job) => this.#removeDir(job)));
  }

  // ── internals ──────────────────────────────────────────────────────────

  #pump() {
    while (this.#running < this.config.maxConcurrentDownloads && this.#queue.length) {
      const job = this.#queue.shift();
      if (job.status !== 'queued') continue;
      this.#running += 1;
      this.#execute(job).finally(() => {
        this.#running -= 1;
        this.#pump();
      });
    }
  }

  async #execute(job) {
    this.#set(job, { status: 'running', stage: 'starting', message: 'Starting download', percent: null }, true);
    try {
      await fs.mkdir(job.dir, { recursive: true });

      // Fast path: reuse the metadata fetched for the preview (no second extraction).
      // If its links fail (they can expire or be refused), retry once with a fresh extraction.
      const cached = this.infoCache.peek(job.videoId);
      const attempts = cached ? ['cached', 'fresh'] : ['fresh'];
      let result = null;

      for (const mode of attempts) {
        if (job.status !== 'running') return;
        if (result) {
          this.#resetProgress(job);
          this.#set(job, { stage: 'retrying', message: 'Getting a fresh download link', percent: null }, true);
        }

        result = await this.#spawn(job, await this.#argsFor(job, mode, cached));
        if (job.status !== 'running') return;

        if (result.code === 0) {
          const output = await this.#findOutput(job);
          if (output) return this.#complete(job, output);
          result.stderr += '\nERROR: yt-dlp finished but no output file was found';
        }
        if (mode !== 'cached' || PERMANENT_FAILURE.test(result.stderr)) break;
      }

      throw ytdlpError(result.stderr, 'The download failed.');
    } catch (err) {
      if (job.status === 'running') this.#fail(job, err);
    } finally {
      if (job.status !== 'done') await this.#removeDir(job);
    }
  }

  async #argsFor(job, mode, cached) {
    // "%" is special in yt-dlp output templates, so escape it in the folder part.
    const outputTemplate = path.join(job.dir.replaceAll('%', '%%'), 'media.%(ext)s');
    const common = { type: job.type, quality: job.quality, outputTemplate };

    if (mode === 'cached') {
      const infoJsonPath = path.join(job.dir, 'info.json');
      await fs.writeFile(infoJsonPath, JSON.stringify(cached.info));
      return this.ytdlp.downloadArgs({ ...common, selector: job.selection.selector, infoJsonPath });
    }
    return this.ytdlp.downloadArgs({ ...common, selector: job.selection.fallbackSelector, url: canonicalUrl(job.videoId) });
  }

  #spawn(job, args) {
    const { child, done } = this.ytdlp.run(args, { onLine: (line) => this.#handleLine(job, line) });
    job.child = child;
    if (job.status !== 'running') killTree(child); // cancelled while preparing
    return done.finally(() => {
      job.child = null;
    });
  }

  #handleLine(job, line) {
    if (line.startsWith('[dl]')) {
      this.#onDownloadProgress(job, line.slice(4).split('|'));
    } else if (line.startsWith('[pp]')) {
      const [name, status] = line.slice(4).split('|');
      if (status === 'started') this.#onPostprocess(job, name);
    } else if (line.startsWith('[file]')) {
      job.outputPath = line.slice(6).trim();
    }
  }

  #onDownloadProgress(job, [formatId, status, downloaded, total, estimate, speed, eta]) {
    if (job.status !== 'running') return;

    // Parts arrive in selector order: for "video+audio", the video stream first.
    let index = job.partOrder.indexOf(formatId);
    if (index === -1) index = job.partOrder.push(formatId) - 1;
    const expected = job.selection.parts[index]?.bytes ?? null;
    const part = (job.partStats[index] ??= { downloaded: 0, total: expected, finished: false });
    part.downloaded = toNumber(downloaded) ?? part.downloaded;
    part.total = toNumber(total) ?? toNumber(estimate) ?? part.total ?? expected;
    if (status === 'finished') {
      part.finished = true;
      part.total ??= part.downloaded;
      part.downloaded = part.total;
    }

    // Overall progress across parts, weighted by size (video is usually ~90% of the bytes).
    const count = Math.max(job.selection.parts.length, job.partOrder.length);
    const sizes = Array.from({ length: count }, (_, i) => job.partStats[i]?.total ?? job.selection.parts[i]?.bytes ?? null);
    const allKnown = sizes.every((size) => size > 0);
    const weights = allKnown ? sizes : sizes.map((_, i) => (count === 1 ? 1 : i === 0 ? 0.85 : 0.15 / (count - 1)));
    const fractions = sizes.map((size, i) => {
      const stats = job.partStats[i];
      if (!stats) return 0;
      if (stats.finished) return 1;
      return size ? Math.min(1, stats.downloaded / size) : 0;
    });
    const weightSum = weights.reduce((a, b) => a + b, 0) || 1;
    const percent = Math.min(99.5, (fractions.reduce((acc, f, i) => acc + f * weights[i], 0) / weightSum) * 100);

    const totalBytes = allKnown ? sizes.reduce((a, b) => a + b, 0) : null;
    const downloadedBytes = job.partStats.reduce((acc, s) => acc + (s ? s.downloaded ?? 0 : 0), 0);
    const speedValue = toNumber(speed);
    const etaValue = speedValue && totalBytes ? Math.max(0, (totalBytes - downloadedBytes) / speedValue) : toNumber(eta);

    const message =
      job.type === 'audio' ? 'Downloading audio' : count > 1 && index > 0 ? 'Downloading audio' : 'Downloading video';
    const changed = job.stage !== 'downloading' || job.message !== message;
    this.#set(job, {
      stage: 'downloading',
      message,
      percent,
      downloadedBytes,
      totalBytes,
      speed: speedValue ?? job.speed,
      eta: etaValue,
    }, changed);
  }

  #onPostprocess(job, name) {
    if (job.status !== 'running') return;
    const [stage, message] = POSTPROCESS_STAGES[name] ?? ['finishing', 'Finishing up'];
    this.#set(job, { stage, message, percent: null, speed: null, eta: null }, job.stage !== stage || job.message !== message);
  }

  #resetProgress(job) {
    Object.assign(job, { partOrder: [], partStats: [], outputPath: null, downloadedBytes: 0, percent: null, speed: null, eta: null });
  }

  async #findOutput(job) {
    const candidates = [];
    if (job.outputPath) candidates.push(path.resolve(job.outputPath));
    const names = await fs.readdir(job.dir).catch(() => []);
    const wanted = job.type === 'video' ? '.mp4' : '.mp3';
    // Prefer the expected extension, but accept another media file rather than failing.
    names
      .filter((name) => name.startsWith('media.') && !TEMP_FILE.test(name))
      .sort((a, b) => Number(b.endsWith(wanted)) - Number(a.endsWith(wanted)))
      .forEach((name) => candidates.push(path.join(job.dir, name)));

    for (const file of candidates) {
      if (!isInside(job.dir, file)) continue;
      const stat = await fs.stat(file).catch(() => null);
      if (stat?.isFile() && stat.size > 0) return { path: file, size: stat.size };
    }
    return null;
  }

  #complete(job, { path: filePath, size }) {
    const ext = path.extname(filePath);
    const wanted = job.type === 'video' ? '.mp4' : '.mp3';
    const fileName = ext && ext !== wanted ? job.fileName.replace(/\.[^.]+$/, ext) : job.fileName;
    this.#set(job, {
      status: 'done',
      stage: 'done',
      message: 'Ready',
      percent: 100,
      filePath,
      fileName,
      fileSize: size,
      downloadedBytes: job.totalBytes ?? size,
      speed: null,
      eta: null,
      finishedAt: Date.now(),
    }, true);
  }

  #fail(job, err) {
    const error = err instanceof AppError ? err : new AppError(500, 'INTERNAL', 'The download failed unexpectedly.', err?.message);
    if (!(err instanceof AppError)) console.error('[jobs] Unexpected error:', err);
    else if (error.detail) console.warn(`[jobs] ${job.id} failed: ${error.detail}`);
    this.#set(job, {
      status: 'error',
      stage: 'error',
      message: error.message,
      error: { code: error.code, message: error.message, detail: error.detail },
      percent: null,
      speed: null,
      eta: null,
      finishedAt: Date.now(),
    }, true);
  }

  #set(job, patch, force = false) {
    Object.assign(job, patch);
    this.#emit(job, force);
  }

  /** Pushes the job's state to subscribers, at most every EMIT_INTERVAL_MS unless forced. */
  #emit(job, force) {
    const now = Date.now();
    if (!force && now - job.lastEmitAt < EMIT_INTERVAL_MS) {
      job.emitTimer ??= setTimeout(() => {
        job.emitTimer = null;
        this.#emit(job, true);
      }, EMIT_INTERVAL_MS);
      return;
    }
    clearTimeout(job.emitTimer);
    job.emitTimer = null;
    job.lastEmitAt = now;
    const view = this.view(job);
    for (const listener of job.listeners) {
      try {
        listener(view);
      } catch (err) {
        console.error('[jobs] Listener failed:', err);
      }
    }
  }

  #sweep() {
    const now = Date.now();
    for (const job of this.#jobs.values()) {
      if (!TERMINAL.has(job.status)) {
        if (job.listeners.size === 0 && now - job.lastSeenAt > ABANDON_AFTER_MS) {
          this.cancel(job, 'Stopped because the page was closed');
        }
        continue;
      }
      const idle = now - Math.max(job.finishedAt ?? 0, job.lastSeenAt);
      const expired = job.status === 'done' ? idle > this.config.fileTtlMs : idle > FORGET_FAILED_AFTER_MS;
      if (expired && !job.child) {
        this.#jobs.delete(job.id);
        this.#removeDir(job);
      }
    }
  }

  async #removeDir(job) {
    await fs
      .rm(job.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
      .catch((err) => console.warn(`[jobs] Could not remove ${job.dir}: ${err.message}`));
  }
}
