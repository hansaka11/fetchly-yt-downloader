import { spawn } from 'node:child_process';

const IS_WINDOWS = process.platform === 'win32';

/** Calls onLine for every complete line in a stream of chunks (handles \n, \r\n and \r). */
function lineSplitter(onLine) {
  let buffer = '';
  return {
    push(chunk) {
      buffer += chunk;
      const parts = buffer.split(/\r\n|\n|\r/);
      buffer = parts.pop() ?? '';
      for (const line of parts) if (line) onLine(line);
    },
    flush() {
      if (buffer) onLine(buffer);
      buffer = '';
    },
  };
}

/**
 * Spawns a process without a shell (arguments are never interpreted by a
 * shell, so there is no command injection) and collects its output.
 *
 * @returns {{child: import('node:child_process').ChildProcess | null, done: Promise<{
 *   code: number | null, signal: string | null, stdout: string, stderr: string,
 *   timedOut: boolean, spawnError: Error | null }>}}
 */
export function runProcess(command, args, { timeoutMs = 0, onLine, maxBuffer = 64 * 1024 * 1024, env } = {}) {
  let child;
  try {
    child = spawn(command, args, {
      windowsHide: true,
      // Own process group on macOS/Linux so cancel can stop yt-dlp *and* the ffmpeg it starts.
      detached: !IS_WINDOWS,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1', ...env },
    });
  } catch (spawnError) {
    return { child: null, done: Promise.resolve(failedSpawn(spawnError)) };
  }

  const done = new Promise((resolve) => {
    const out = [];
    const err = [];
    let outBytes = 0;
    let errBytes = 0;
    let timedOut = false;
    let spawnError = null;
    let timer = null;

    const outLines = lineSplitter((line) => onLine?.(line, 'stdout'));
    const errLines = lineSplitter((line) => onLine?.(line, 'stderr'));

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');

    child.stdout.on('data', (chunk) => {
      outBytes += Buffer.byteLength(chunk);
      if (outBytes <= maxBuffer) out.push(chunk);
      if (onLine) outLines.push(chunk);
    });
    child.stderr.on('data', (chunk) => {
      // Keep only the tail of stderr; the useful error is at the end.
      err.push(chunk);
      errBytes += Buffer.byteLength(chunk);
      while (errBytes > 256 * 1024 && err.length > 1) errBytes -= Buffer.byteLength(err.shift());
      if (onLine) errLines.push(chunk);
    });

    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        timedOut = true;
        killTree(child);
      }, timeoutMs);
    }

    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };

    child.on('error', (error) => {
      spawnError = error;
      // 'close' normally follows a spawn error; this is a safety net in case it doesn't.
      setTimeout(() => finish(failedSpawn(error)), 100).unref();
    });

    child.on('close', (code, signal) => {
      outLines.flush();
      errLines.flush();
      if (spawnError) return finish(failedSpawn(spawnError));
      if (outBytes > maxBuffer) {
        return finish({ code: 1, signal, stdout: '', stderr: 'ERROR: output exceeded the size limit', timedOut, spawnError: null });
      }
      finish({ code, signal, stdout: out.join(''), stderr: err.join(''), timedOut, spawnError: null });
    });
  });

  return { child, done };
}

function failedSpawn(error) {
  const message = error.code === 'ENOENT' ? 'executable not found (ENOENT)' : error.message;
  return { code: null, signal: null, stdout: '', stderr: `ERROR: ${message}`, timedOut: false, spawnError: error };
}

/** Stops a process and everything it started. Safe to call more than once. */
export function killTree(child) {
  if (!child || child.pid === undefined || child.exitCode !== null || child.signalCode !== null) return;
  const alive = () => child.exitCode === null && child.signalCode === null;

  if (IS_WINDOWS) {
    const killer = spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    killer.on('error', () => child.kill());
    return;
  }

  try {
    process.kill(-child.pid, 'SIGTERM');
  } catch {
    child.kill('SIGTERM');
  }
  setTimeout(() => {
    if (!alive()) return;
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch {
      child.kill('SIGKILL');
    }
  }, 3000).unref();
}
