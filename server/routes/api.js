import express from 'express';
import { parseYouTubeUrl } from '../../shared/youtube-url.js';
import { AppError } from '../lib/errors.js';
import { rateLimit } from '../lib/http.js';
import { AUDIO_QUALITIES, VIDEO_QUALITIES, presentInfo } from '../services/formats.js';

/**
 * REST API
 *   GET    /api/health                 tool status (yt-dlp, ffmpeg, JS runtime)
 *   GET    /api/info?url=…             video details + download options
 *   POST   /api/downloads              { url, type: "video"|"audio", quality } → job
 *   GET    /api/downloads/:id          job status (for polling clients)
 *   GET    /api/downloads/:id/events   live job updates (Server-Sent Events)
 *   GET    /api/downloads/:id/file     the finished file
 *   DELETE /api/downloads/:id          cancel
 */
export function apiRouter({ config, tools, infoCache, jobs }) {
  const router = express.Router();
  const limiter = rateLimit({ max: config.rateLimitPerMinute });

  const requireYtdlp = () => {
    if (!tools.ytdlp.available) {
      throw new AppError(503, 'YTDLP_MISSING', "yt-dlp isn't installed or couldn't be found. Run “npm run setup”, then restart the server.");
    }
  };

  const parseOrThrow = (url) => {
    const parsed = parseYouTubeUrl(url);
    if (!parsed.ok) throw new AppError(400, parsed.code, parsed.message);
    return parsed;
  };

  router.get('/health', async (req, res) => {
    if (req.query.refresh !== undefined) await tools.refresh();
    res.set('Cache-Control', 'no-store').json({
      status: 'ok',
      ok: Boolean(tools.ytdlp.available),
      demo: config.demo,
      ...tools.summary(),
      node: process.versions.node,
      downloads: jobs.stats(),
      limits: {
        maxConcurrentDownloads: config.maxConcurrentDownloads,
        fileTtlMinutes: Math.round(config.fileTtlMs / 60_000),
        maxDurationMinutes: Math.round(config.maxDurationSeconds / 60),
      },
    });
  });

  router.get('/info', limiter, async (req, res) => {
    const { id } = parseOrThrow(req.query.url);
    requireYtdlp();
    const { info } = await infoCache.get(id);
    res.set('Cache-Control', 'no-store').json(
      presentInfo(info, { ffmpeg: tools.ffmpeg.available, maxDurationSeconds: config.maxDurationSeconds })
    );
  });

  router.post('/downloads', limiter, async (req, res) => {
    const { url, type, quality } = req.body ?? {};
    const { id } = parseOrThrow(url);
    if (type !== 'video' && type !== 'audio') {
      throw new AppError(400, 'BAD_TYPE', 'type must be "video" or "audio".');
    }
    const allowed = (type === 'video' ? VIDEO_QUALITIES : AUDIO_QUALITIES).map((q) => q.quality);
    if (!allowed.includes(String(quality))) {
      throw new AppError(400, 'BAD_QUALITY', `quality must be one of: ${allowed.join(', ')}.`);
    }
    requireYtdlp();

    const { info } = await infoCache.get(id);
    const job = jobs.create({ videoId: id, type, quality: String(quality), info });
    res.status(jobs.isTerminal(job) ? 200 : 202).json(jobs.view(job));
  });

  router.get('/downloads/:id', (req, res) => {
    const job = jobs.require(req.params.id);
    jobs.touch(job);
    res.set('Cache-Control', 'no-store').json(jobs.view(job));
  });

  router.get('/downloads/:id/events', (req, res) => {
    const job = jobs.require(req.params.id);

    res.status(200).set({
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders();

    const send = (view) => res.write(`event: update\ndata: ${JSON.stringify(view)}\n\n`);
    res.write('retry: 3000\n\n');
    send(jobs.view(job));
    if (jobs.isTerminal(job)) return res.end();

    let unsubscribe = () => {};
    const heartbeat = setInterval(() => res.write(': keep-alive\n\n'), 15_000);
    const close = () => {
      clearInterval(heartbeat);
      unsubscribe();
    };
    unsubscribe = jobs.subscribe(job, (view) => {
      send(view);
      if (jobs.isTerminal(job)) {
        close();
        res.end();
      }
    });
    req.on('close', close);
  });

  router.get('/downloads/:id/file', (req, res, next) => {
    const job = jobs.require(req.params.id);
    if (job.status !== 'done' || !job.filePath) {
      throw new AppError(409, 'NOT_READY', "This file isn't ready yet.");
    }
    jobs.touch(job);
    res.download(job.filePath, job.fileName, { dotfiles: 'allow', headers: { 'Cache-Control': 'no-store' } }, (err) => {
      if (!err || res.headersSent) return;
      next(err.code === 'ENOENT' ? new AppError(410, 'FILE_EXPIRED', 'This file has been cleaned up. Start the download again.') : err);
    });
  });

  router.delete('/downloads/:id', (req, res) => {
    const job = jobs.require(req.params.id);
    jobs.cancel(job);
    res.json(jobs.view(job));
  });

  router.use(() => {
    throw new AppError(404, 'NOT_FOUND', 'Unknown API endpoint.');
  });

  return router;
}
