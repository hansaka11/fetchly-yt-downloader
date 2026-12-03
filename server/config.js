import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

export const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Loads ./.env with Node's built-in parser. Real environment variables win. */
function loadDotEnv() {
  try {
    process.loadEnvFile(path.join(ROOT_DIR, '.env'));
  } catch (err) {
    if (err.code !== 'ENOENT') console.warn(`[config] Could not read .env: ${err.message}`);
  }
}

function intEnv(env, name, fallback) {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number.parseInt(raw, 10);
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

function boolEnv(env, name) {
  return /^(1|true|yes|on)$/i.test(env[name] ?? '');
}

/** Resolves paths relative to the project folder; bare command names stay as-is. */
function resolveCommandOrPath(value) {
  if (!value) return '';
  const looksLikePath = value.includes('/') || value.includes('\\') || value.startsWith('.');
  return looksLikePath ? path.resolve(ROOT_DIR, value) : value;
}

/**
 * @param {{argv?: string[], env?: NodeJS.ProcessEnv, overrides?: object}} [options]
 */
export function loadConfig({ argv = process.argv.slice(2), env = process.env, overrides = {} } = {}) {
  if (env === process.env) loadDotEnv();

  const ytDlpCookiesBase64 = env.YT_DLP_COOKIES_BASE64?.trim() || '';

  return {
    rootDir: ROOT_DIR,
    publicDir: path.join(ROOT_DIR, 'public'),
    sharedDir: path.join(ROOT_DIR, 'shared'),
    demoDir: path.join(ROOT_DIR, 'demo'),

    host: env.HOST || (env.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1'),
    port: intEnv(env, 'PORT', 3000) || 3000,
    demo: argv.includes('--demo') || boolEnv(env, 'DEMO'),
    allowedOrigins: (env.ALLOWED_ORIGIN || '').split(',').map((origin) => origin.trim()).filter(Boolean),

    ytdlpPath: resolveCommandOrPath(env.YTDLP_PATH),
    ffmpegPath: resolveCommandOrPath(env.FFMPEG_PATH),
    cookiesFile: env.YTDLP_COOKIES_FILE ? path.resolve(ROOT_DIR, env.YTDLP_COOKIES_FILE) : '',
    cloudCookiesFile: ytDlpCookiesBase64 ? path.join(os.tmpdir(), 'cookies.txt') : '',
    ytDlpCookiesBase64,
    cookiesFromBrowser: env.YTDLP_COOKIES_FROM_BROWSER || '',
    remoteComponents: (env.YTDLP_REMOTE_COMPONENTS || '').split(/[\s,]+/).filter(Boolean),

    tmpDir: env.TMP_DIR ? path.resolve(ROOT_DIR, env.TMP_DIR) : path.join(os.tmpdir(), 'downlink-yt-downloader'),
    maxConcurrentDownloads: Math.max(1, intEnv(env, 'MAX_CONCURRENT_DOWNLOADS', 2)),
    fileTtlMs: Math.max(1, intEnv(env, 'FILE_TTL_MINUTES', 30)) * 60_000,
    infoCacheTtlMs: intEnv(env, 'INFO_CACHE_MINUTES', 20) * 60_000,
    infoTimeoutMs: Math.max(10, intEnv(env, 'INFO_TIMEOUT_SECONDS', 90)) * 1000,
    maxDurationSeconds: intEnv(env, 'MAX_DURATION_MINUTES', 0) * 60,
    rateLimitPerMinute: intEnv(env, 'RATE_LIMIT_PER_MINUTE', 100),

    ...overrides,
  };
}

export async function writeCloudCookies(config) {
  if (!config.ytDlpCookiesBase64) return;

  const encoded = config.ytDlpCookiesBase64.replace(/\s/g, '');
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded)) {
    throw new Error('YT_DLP_COOKIES_BASE64 must contain valid Base64-encoded cookie data.');
  }

  const contents = Buffer.from(encoded, 'base64');
  if (!contents.length) {
    throw new Error('YT_DLP_COOKIES_BASE64 decoded to an empty file.');
  }

  await fs.writeFile(config.cloudCookiesFile, contents, { mode: 0o600 });
}
