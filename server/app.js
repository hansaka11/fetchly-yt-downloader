import path from 'node:path';
import express from 'express';
import { errorHandler, securityHeaders } from './lib/http.js';
import { apiRouter } from './routes/api.js';
import { InfoCache } from './services/info-cache.js';
import { JobManager } from './services/jobs.js';
import { Tools } from './services/tools.js';
import { YtDlp } from './services/ytdlp.js';

function allowsOrigin(origin, allowedOrigins) {
  let parsedOrigin;
  try {
    parsedOrigin = new URL(origin);
  } catch {
    return false;
  }

  if (!['http:', 'https:'].includes(parsedOrigin.protocol) || parsedOrigin.origin !== origin) return false;

  return allowedOrigins.some((allowed) => {
    if (allowed === '*') return true;
    if (allowed === '*.vercel.app' || allowed === 'https://*.vercel.app') {
      return parsedOrigin.protocol === 'https:' && parsedOrigin.hostname.endsWith('.vercel.app');
    }

    try {
      return new URL(allowed).origin === parsedOrigin.origin;
    } catch {
      return false;
    }
  });
}

/**
 * CORS for the split deployment (static site on Vercel, API in a container).
 * With ALLOWED_ORIGIN unset, any site may call the API; set it to a comma-separated
 * list (wildcards like https://*.vercel.app work) to allow only those sites.
 */
export function cors({ allowedOrigins = [] }) {
  const anyOrigin = allowedOrigins.length === 0 || allowedOrigins.includes('*');
  return (req, res, next) => {
    const origin = req.get('Origin');
    if (origin) res.vary('Origin');
    if (origin && (anyOrigin ? allowsOrigin(origin, ['*']) : allowsOrigin(origin, allowedOrigins))) {
      res.set('Access-Control-Allow-Origin', origin);
      res.set('Access-Control-Expose-Headers', 'Content-Disposition');
      if (req.method === 'OPTIONS') {
        res.set({
          'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
          'Access-Control-Allow-Headers': 'Accept, Content-Type',
          // Browsers may reuse this answer for two hours instead of asking before every request.
          'Access-Control-Max-Age': '7200',
        });
      }
    }
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
  };
}

/** Fonts and icons rarely change, so browsers may keep them; pages, styles and scripts are rechecked. */
function cacheHeaders(res, filePath) {
  if (filePath.includes(`${path.sep}fonts${path.sep}`)) res.set('Cache-Control', 'public, max-age=2592000');
  else if (/\.(png|svg|ico)$/.test(filePath)) res.set('Cache-Control', 'public, max-age=86400');
}

/** Detects tools and builds the services the app needs. */
export async function createContext(config) {
  const tools = await new Tools(config).refresh();
  const ytdlp = new YtDlp({ config, tools });
  const infoCache = new InfoCache({ ytdlp, ttlMs: config.infoCacheTtlMs });
  const jobs = new JobManager({ config, tools, ytdlp, infoCache });
  await jobs.init();
  return { config, tools, ytdlp, infoCache, jobs };
}

/** The Express app: JSON API under /api, the static frontend everywhere else. */
export function createApp(context) {
  const { config } = context;
  const app = express();
  // Behind SnapDeploy's (or any host's) reverse proxy: read the visitor's real IP for rate limiting.
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  // CORS runs first, so even errors and rate-limit answers carry the headers the browser needs.
  app.use(cors(config));
  app.use(securityHeaders());
  app.use(express.json({ limit: '16kb' }));

  app.use('/api', apiRouter(context));
  // The URL validator is shared with the browser, so it is served as-is.
  app.use('/shared', express.static(config.sharedDir, { index: false }));
  app.use(express.static(config.publicDir, { setHeaders: cacheHeaders }));

  app.use((req, res) => res.status(404).type('text/plain').send('Not found'));
  app.use(errorHandler());
  return app;
}
