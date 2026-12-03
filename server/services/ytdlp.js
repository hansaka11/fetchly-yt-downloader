import { AppError, ytdlpError } from '../lib/errors.js';
import { runProcess } from '../lib/process.js';

export const canonicalUrl = (videoId) => `https://www.youtube.com/watch?v=${videoId}`;

// One machine-readable line per progress update (see JobManager.#handleLine).
const DOWNLOAD_TEMPLATE =
  'download:[dl]%(info.format_id)s|%(progress.status)s|%(progress.downloaded_bytes)s|' +
  '%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.eta)s';
const POSTPROCESS_TEMPLATE = 'postprocess:[pp]%(progress.postprocessor)s|%(progress.status)s';

/** Thin wrapper around the yt-dlp command line. */
export class YtDlp {
  constructor({ config, tools }) {
    this.config = config;
    this.tools = tools;
  }

  /** Options shared by every call. */
  commonArgs() {
    const args = [
      // Ignore the user's global yt-dlp config so options like -x or --simulate can't change our output.
      '--ignore-config',
      '--no-playlist',
      '--color', 'never',
    ];
    if (!this.config.demo) {
      // YouTube needs a JS runtime. yt-dlp still prefers Deno if installed; otherwise it uses this Node.
      args.push('--js-runtimes', `node:${process.execPath}`);
    }
    if (this.tools.ffmpeg.location) args.push('--ffmpeg-location', this.tools.ffmpeg.location);
    const cookiesFile = this.config.cloudCookiesFile || this.config.cookiesFile;
    if (cookiesFile) args.push('--cookies', cookiesFile);
    if (this.config.cookiesFromBrowser) args.push('--cookies-from-browser', this.config.cookiesFromBrowser);
    for (const component of this.config.remoteComponents) args.push('--remote-components', component);
    return args;
  }

  run(args, options) {
    const { command, prefixArgs } = this.tools.ytdlp;
    if (!command) {
      return {
        child: null,
        done: Promise.resolve({ code: null, stdout: '', stderr: 'ERROR: yt-dlp executable not found', timedOut: false }),
      };
    }
    return runProcess(command, [...prefixArgs, ...this.commonArgs(), ...args], options);
  }

  /** Fetches metadata and the list of available formats for one video. */
  async fetchInfo(videoId) {
    const { code, stdout, stderr, timedOut } = await this.run(
      [
        '--dump-single-json',
        '--skip-download',
        // Auto-translated captions can add megabytes to the JSON and we don't use them.
        '--extractor-args', 'youtube:skip=translated_subs',
        '--',
        canonicalUrl(videoId),
      ],
      { timeoutMs: this.config.infoTimeoutMs }
    ).done;

    if (timedOut) throw new AppError(504, 'TIMEOUT', 'YouTube took too long to respond. Try again in a moment.');
    if (code !== 0) throw ytdlpError(stderr, "Couldn't get this video's details.");

    let info;
    try {
      info = JSON.parse(stdout);
    } catch {
      throw new AppError(502, 'BAD_OUTPUT', "yt-dlp returned data that couldn't be read. Update it with “npm run setup” and try again.");
    }
    if (!info || typeof info !== 'object' || !Array.isArray(info.formats)) {
      throw new AppError(502, 'NO_FORMATS', 'yt-dlp found no downloadable formats for this video.');
    }
    return info;
  }

  /**
   * Builds the arguments for a download.
   * Pass `infoJsonPath` to reuse already-fetched metadata (starts instantly, one less request to
   * YouTube), or `url` for a normal fresh extraction.
   */
  downloadArgs({ type, quality, selector, outputTemplate, infoJsonPath, url }) {
    const args = [
      '--newline',
      '--progress',
      '--progress-template', DOWNLOAD_TEMPLATE,
      '--progress-template', POSTPROCESS_TEMPLATE,
      '--print', 'after_move:[file]%(filepath)s',
      '--no-mtime',
      '--embed-metadata',
      '-f', selector,
      '-o', outputTemplate,
    ];

    if (type === 'video') {
      args.push('--merge-output-format', 'mp4', '--remux-video', 'mp4');
    } else {
      args.push('--extract-audio', '--audio-format', 'mp3', '--audio-quality', `${quality}K`, '--embed-thumbnail');
    }

    if (infoJsonPath) args.push('--load-info-json', infoJsonPath);
    else args.push('--extractor-args', 'youtube:skip=translated_subs', '--', url);
    return args;
  }
}
