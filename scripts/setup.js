#!/usr/bin/env node
/**
 * npm run setup [-- --force]
 *
 * Downloads the latest standalone yt-dlp for this computer into ./bin (or updates it), checks it
 * against the release's SHA-256 checksums, then shows which yt-dlp, ffmpeg and JavaScript runtime
 * the app will use. Running it again later updates yt-dlp only when a newer release is out.
 */
import { spawnSync, execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const MIN_NODE = 22;
const RELEASE = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download';
const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BIN_DIR = path.join(ROOT_DIR, 'bin');
const IS_WINDOWS = process.platform === 'win32';
const TARGET = path.join(BIN_DIR, IS_WINDOWS ? 'yt-dlp.exe' : 'yt-dlp');
const FORCE = process.argv.includes('--force');
const OTHER_WAYS = [
  '    pip install -U "yt-dlp[default]"   (any system with Python 3.10+)',
  '    winget install yt-dlp.yt-dlp       (Windows)',
  '    brew install yt-dlp                (macOS)',
].join('\n');

class SetupError extends Error {}

const say = (text = '') => console.log(text ? `  ${text}` : '');
const relative = (file) => path.relative(ROOT_DIR, file) || '.';
const mb = (bytes) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

// Node's fetch() only uses HTTP(S)_PROXY when NODE_USE_ENV_PROXY=1, so re-run with it set.
function rerunWithProxySupport() {
  const proxy = process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy;
  if (!proxy || process.env.NODE_USE_ENV_PROXY) return false;
  const args = ['--disable-warning=UNDICI-EHPA', fileURLToPath(import.meta.url), ...process.argv.slice(2)];
  const result = spawnSync(process.execPath, args, {
    stdio: 'inherit',
    env: { ...process.env, NODE_USE_ENV_PROXY: '1' },
  });
  process.exitCode = result.status ?? 1;
  return true;
}

function isMusl() {
  try {
    return !process.report.getReport().header.glibcVersionRuntime;
  } catch {
    return false;
  }
}

/** The yt-dlp release file for this OS and CPU, or null if there's no standalone build. */
function releaseAsset() {
  const { platform, arch } = process;
  if (platform === 'win32') return { x64: 'yt-dlp.exe', ia32: 'yt-dlp_x86.exe', arm64: 'yt-dlp_arm64.exe' }[arch] ?? null;
  if (platform === 'darwin') return 'yt-dlp_macos';
  if (platform === 'linux') {
    const musl = isMusl();
    if (arch === 'x64') return musl ? 'yt-dlp_musllinux' : 'yt-dlp_linux';
    if (arch === 'arm64') return musl ? 'yt-dlp_musllinux_aarch64' : 'yt-dlp_linux_aarch64';
  }
  return null;
}

async function get(url) {
  let response;
  try {
    response = await fetch(url, { headers: { 'User-Agent': 'downlink-setup' } });
  } catch (err) {
    const reason = err.cause?.code || err.cause?.message || err.message;
    throw new SetupError(`Couldn't reach GitHub to download yt-dlp (${reason}). Check your internet connection and try again.`);
  }
  if (!response.ok) throw new SetupError(`GitHub answered HTTP ${response.status} for ${url}. Try again in a few minutes.`);
  return response;
}

async function latestChecksums() {
  const text = await (await get(`${RELEASE}/SHA2-256SUMS`)).text();
  const sums = new Map();
  for (const line of text.split(/\r?\n/)) {
    const match = line.trim().match(/^([a-f0-9]{64})\s+\*?(.+)$/i);
    if (match) sums.set(match[2].trim(), match[1].toLowerCase());
  }
  return sums;
}

async function sha256OfFile(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

async function download(url, destination, label) {
  const response = await get(url);
  const total = Number(response.headers.get('content-length')) || 0;
  const hash = createHash('sha256');
  const tty = process.stdout.isTTY;
  let received = 0;
  let lastDraw = 0;
  const draw = () => {
    const percent = total ? ` ${Math.floor((received / total) * 100)}%` : '';
    process.stdout.write(`\r  Downloading ${label}…${percent} (${mb(received)}${total ? ` of ${mb(total)}` : ''})   `);
  };
  const meter = new Transform({
    transform(chunk, _encoding, callback) {
      received += chunk.length;
      hash.update(chunk);
      if (tty && Date.now() - lastDraw > 120) {
        lastDraw = Date.now();
        draw();
      }
      callback(null, chunk);
    },
  });

  if (!tty) say(`Downloading ${label}${total ? ` (${mb(total)})` : ''}…`);
  await pipeline(Readable.fromWeb(response.body), meter, createWriteStream(destination));
  if (tty) {
    draw();
    process.stdout.write('\n');
  }
  return hash.digest('hex');
}

async function moveIntoPlace(from, to) {
  try {
    await fs.rename(from, to);
  } catch (err) {
    if (IS_WINDOWS && ['EPERM', 'EBUSY', 'EACCES'].includes(err.code)) {
      throw new SetupError(`${relative(to)} is in use. Stop the Downlink server (Ctrl+C in its terminal), then run "npm run setup" again.`);
    }
    throw err;
  }
}

async function installYtdlp() {
  const asset = releaseAsset();
  if (!asset) {
    say(`There's no standalone yt-dlp build for ${process.platform} on ${process.arch}. Install it with Python instead:`);
    say('    pip install -U "yt-dlp[default]"');
    say();
    return;
  }

  const sums = await latestChecksums();
  const expected = sums.get(asset);
  if (!expected) throw new SetupError(`The latest yt-dlp release has no checksum for ${asset}. Try again later.`);

  const installed = await fs.stat(TARGET).then(() => true, () => false);
  if (installed && !FORCE && (await sha256OfFile(TARGET)) === expected) {
    say(`yt-dlp is already the latest release (${relative(TARGET)}).`);
    return;
  }

  await fs.mkdir(BIN_DIR, { recursive: true });
  const temp = path.join(BIN_DIR, `.download-${process.pid}-${asset}`);
  try {
    const actual = await download(`${RELEASE}/${asset}`, temp, asset);
    if (actual !== expected) {
      throw new SetupError("The downloaded file didn't match the release checksum, so it was discarded. Run \"npm run setup\" again.");
    }
    if (!IS_WINDOWS) await fs.chmod(temp, 0o755);
    await moveIntoPlace(temp, TARGET);
  } finally {
    await fs.rm(temp, { force: true });
  }
  say(`${installed ? 'Updated' : 'Installed'} yt-dlp in ${relative(TARGET)} (checksum verified).`);

  // The first run unpacks the program, which can take a little while (longer on Windows and macOS).
  try {
    const { stdout } = await promisify(execFile)(TARGET, ['--version'], { timeout: 180_000, windowsHide: true });
    say(`yt-dlp ${stdout.trim()} runs correctly.`);
  } catch (err) {
    throw new SetupError(`yt-dlp was downloaded but won't start on this system (${err.code ?? err.message}). Install it another way:\n${OTHER_WAYS}`);
  }
}

async function report() {
  const { loadConfig } = await import('../server/config.js');
  const { Tools } = await import('../server/services/tools.js');
  const config = loadConfig({ argv: [] });
  const tools = new Tools(config);
  await tools.refresh();
  const { ytdlp, ffmpeg, jsRuntime } = tools.summary();

  say();
  say('The app will use:');
  say(`  yt-dlp   ${ytdlp.available ? `${ytdlp.version}  (${ytdlp.source})` : 'not found'}`);
  say(`  ffmpeg   ${ffmpeg.available ? `${ffmpeg.version}  (${ffmpeg.source})` : 'not found'}`);
  say(`  JS       ${jsRuntime?.supported ? `${jsRuntime.name} ${jsRuntime.version}` : 'none found'}`);
  say();

  if (!ytdlp.available) say(`yt-dlp isn't available. Install it one of these ways, then restart the server:\n${OTHER_WAYS}\n`);
  if (!ffmpeg.available) {
    say('ffmpeg is missing, so only 360p video works and MP3 is off. Run "npm install" again, or install it:');
    say('    winget install Gyan.FFmpeg   (Windows)');
    say('    brew install ffmpeg          (macOS)');
    say('    sudo apt install ffmpeg      (Debian/Ubuntu)');
    say();
  }
  if (ytdlp.available && ffmpeg.available) say('All set. Run "npm start" and open http://localhost:3000');
  if (config.ytdlpPath) say(`Note: YTDLP_PATH in .env points to ${config.ytdlpPath}, so the app uses that instead of bin/.`);
  say();
}

async function main() {
  const major = Number(process.versions.node.split('.')[0]);
  if (major < MIN_NODE) {
    console.error(`\n  Downlink needs Node.js ${MIN_NODE} or newer (you have ${process.versions.node}). Install the LTS version from https://nodejs.org\n`);
    process.exitCode = 1;
    return;
  }
  if (rerunWithProxySupport()) return;

  say();
  say('Downlink setup');
  say();
  try {
    await installYtdlp();
  } catch (err) {
    if (!(err instanceof SetupError)) throw err;
    say(err.message);
    say();
    process.exitCode = 1;
  }
  await report();
}

await main();
