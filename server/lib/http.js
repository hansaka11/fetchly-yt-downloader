import { AppError } from './errors.js';

/** Baseline security headers. The page loads only its own scripts, styles and fonts. */
export function securityHeaders() {
  const csp = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self'",
    "font-src 'self'",
    "connect-src 'self'",
    "img-src 'self' data: https://i.ytimg.com https://*.ytimg.com https://*.ggpht.com",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');

  return (req, res, next) => {
    res.set({
      'Content-Security-Policy': csp,
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'X-Frame-Options': 'DENY',
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    });
    next();
  };
}

/** Small fixed-window rate limiter (per IP). Enough for a local tool; no extra dependency. */
export function rateLimit({ max, windowMs = 60_000 }) {
  const hits = new Map();
  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of hits) if (entry.resetAt <= now) hits.delete(key);
  }, windowMs);
  sweep.unref();

  return (req, res, next) => {
    if (!max) return next();
    const now = Date.now();
    const key = req.ip || 'local';
    let entry = hits.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs };
      hits.set(key, entry);
    }
    entry.count += 1;
    if (entry.count > max) {
      res.set('Retry-After', String(Math.ceil((entry.resetAt - now) / 1000)));
      return next(new AppError(429, 'TOO_MANY_REQUESTS', 'Too many requests. Wait a minute and try again.'));
    }
    next();
  };
}

/** JSON error responses: { error: { code, message, detail? } } */
export function errorHandler() {
  // Express recognises error handlers by their four parameters.
  // eslint-disable-next-line no-unused-vars
  return (err, req, res, next) => {
    if (res.headersSent) {
      res.end();
      return;
    }
    if (err?.type === 'entity.parse.failed') {
      err = new AppError(400, 'BAD_JSON', 'The request body is not valid JSON.');
    } else if (err?.type === 'entity.too.large') {
      err = new AppError(413, 'TOO_LARGE', 'The request body is too large.');
    }
    if (!(err instanceof AppError)) {
      console.error('[server] Unexpected error:', err);
      err = new AppError(500, 'INTERNAL', 'Something went wrong on the server. Check the terminal for details.');
    }
    res.status(err.status).json({ error: { code: err.code, message: err.message, detail: err.detail } });
  };
}
