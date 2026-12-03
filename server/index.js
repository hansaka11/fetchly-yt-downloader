import os from 'node:os';
import fs from 'node:fs/promises';
import { createApp, createContext } from './app.js';
import { loadConfig, writeCloudCookies } from './config.js';

const MIN_NODE = 22;
if (Number(process.versions.node.split('.')[0]) < MIN_NODE) {
  console.error(
    `Node.js ${MIN_NODE} or newer is required (you have ${process.versions.node}).\n` +
      'yt-dlp also needs Node 22+ to solve YouTube’s JavaScript challenges. Install the LTS from https://nodejs.org'
  );
  process.exit(1);
}

const config = loadConfig();
const port = Number(process.env.PORT || 3000);
if (!Number.isInteger(port) || port < 1 || port > 65_535) {
  throw new Error('PORT must be an integer between 1 and 65535.');
}
config.port = port;
config.host = process.env.HOST || (process.env.NODE_ENV === 'production' ? '0.0.0.0' : config.host);
await writeCloudCookies(config);
const context = await createContext(config);
const app = createApp(context);
const server = app.listen(config.port, config.host);

server.on('listening', () => printBanner());
server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`\nPort ${config.port} is already in use. Stop the other app or pick another port, e.g. add PORT=3001 to .env\n`);
  } else {
    console.error(err);
  }
  process.exit(1);
});

let stopping = false;
async function shutdown(signal) {
  if (stopping) return;
  stopping = true;
  console.log(`\n${signal} received. Stopping downloads and cleaning up…`);
  server.close();
  server.closeAllConnections();
  await context.jobs.shutdown();
  if (config.cloudCookiesFile) await fs.rm(config.cloudCookiesFile, { force: true });
  process.exit(0);
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

function printBanner() {
  const { tools } = context;
  const port = server.address().port;
  const open = config.host === '0.0.0.0' || config.host === '::';
  const urls = [['Open', `http://localhost:${port}`]];
  if (open) {
    for (const nets of Object.values(os.networkInterfaces())) {
      for (const net of nets ?? []) {
        if (net.family === 'IPv4' && !net.internal) urls.push([urls.length === 1 ? 'Network' : '', `http://${net.address}:${port}`]);
      }
    }
  } else if (config.host !== '127.0.0.1' && config.host !== 'localhost') {
    urls[0][1] = `http://${config.host}:${port}`;
  }

  const row = (label, value) => console.log(`  ${label.padEnd(8)} ${value}`);
  const status = (tool) => (tool.available ? `${tool.version}  (${tool.source})` : 'not found');

  console.log(`\n  Downlink is running${config.demo ? ' in demo mode' : ''}\n`);
  urls.forEach(([label, url]) => row(label, url));
  console.log('');
  row('yt-dlp', status(tools.ytdlp));
  row('ffmpeg', status(tools.ffmpeg));
  if (!config.demo) row('JS', `${tools.jsRuntime.name} ${tools.jsRuntime.version}  (solves YouTube challenges)`);
  row('Files', `${config.tmpDir}  (kept ${Math.round(config.fileTtlMs / 60_000)} min)`);
  console.log('');

  if (config.demo) {
    console.log('  Demo mode uses sample data and short test clips. Run "npm start" for real downloads.\n');
  }
  if (!tools.ytdlp.available) {
    console.log('  ! yt-dlp was not found. Run "npm run setup" (or install it yourself), then restart.\n');
  }
  if (!tools.ffmpeg.available) {
    console.log('  ! ffmpeg was not found. Only 360p video works and MP3 is off until it is installed (see README).\n');
  }
  if (!tools.jsRuntime.supported) {
    console.log(`  ! yt-dlp needs Node 22+ or Deno for YouTube. Current Node: ${process.versions.node}\n`);
  }
  if (open) {
    console.log('  ! HOST is open to your network. Anyone on it can use this app. Use only on networks you trust.\n');
  }
  console.log('  Press Ctrl+C to stop.\n');
}
