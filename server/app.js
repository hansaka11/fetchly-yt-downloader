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

function cors({ allowedOrigins }) {
  return (req, res, next) => {
    const origin = req.get('Origin');
    if (!origin || !allowsOrigin(origin, allowedOrigins)) {
      if (req.method === 'OPTIONS') return res.sendStatus(204);
      return next();
    }

    res.vary('Origin');
    res.set('Access-Control-Allow-Origin', origin);
    res.set('Access-Control-Expose-Headers', 'Content-Disposition');

    if (req.method === 'OPTIONS') {
      res.set('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
      res.set('Access-Control-Allow-Headers', 'Accept, Content-Type');
      return res.sendStatus(204);
    }

    next();
  };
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
  // Read the real client IP through the SnapDeploy reverse proxy
app.set("trust proxy", 1);

// Apply CORS headers first to every request, including OPTIONS and 429 responses
app.use((req, res, next) => {
  const origin = req.headers.origin;
  const allowed = (process.env.ALLOWED_ORIGIN || "*")
    .split(",")
    .map((s) => s.trim().replace(/\/$/, ""));

  if (
    allowed.includes("*") ||
    (origin && allowed.includes(origin)) ||
    (origin && /^https:\/\/[a-z0-9-]+\.vercel\.app$/i.test(origin))
  ) {
    res.setHeader("Access-Control-Allow-Origin", origin || "*");
  }

  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  res.setHeader("Access-Control-Expose-Headers", "Content-Disposition");

  if (req.method === "OPTIONS") {
    return res.sendStatus(204);
  }
  next();
});

  app.disable('x-powered-by');
  app.use(securityHeaders());
  app.use(cors(config));
  app.use(express.json({ limit: '16kb' }));

  app.use('/api', apiRouter(context));
  // The URL validator is shared with the browser, so it is served as-is.
  app.use('/shared', express.static(config.sharedDir, { index: false }));
  app.use(express.static(config.publicDir));

  app.use((req, res) => res.status(404).type('text/plain').send('Not found'));
  app.use(errorHandler());
  return app;
}
