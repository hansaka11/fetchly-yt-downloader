/** An error that is safe to show to the user, with an HTTP status and a stable code. */
export class AppError extends Error {
  /**
   * @param {number} status HTTP status code
   * @param {string} code Machine-readable code, e.g. "PRIVATE_VIDEO"
   * @param {string} message Plain-language message for the UI
   * @param {string} [detail] Optional technical detail (e.g. the yt-dlp error line)
   */
  constructor(status, code, message, detail) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.detail = detail || undefined;
  }
}

/** Returns the most useful line from yt-dlp's stderr (the last "ERROR:" line). */
export function lastErrorLine(stderr) {
  const lines = String(stderr || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const error = lines.findLast((line) => line.startsWith('ERROR:')) ?? lines.at(-1) ?? '';
  return error.replace(/^ERROR:\s*/, '').slice(0, 400);
}

// Order matters: the first matching rule wins, so specific messages come first.
const RULES = [
  [/Private video/i, 403, 'PRIVATE_VIDEO', 'This video is private.'],
  [/members-only|Join this channel|available to this channel's members/i, 403, 'MEMBERS_ONLY', 'This video is for channel members only.'],
  [/confirm your age|age-restricted|inappropriate for some users/i, 403, 'AGE_RESTRICTED', 'This video is age-restricted. To download it, set up cookies as described in the README.'],
  [/not a bot|Sign in to confirm/i, 429, 'BOT_CHECK', "YouTube is asking to confirm this isn't a bot. Wait a while, update yt-dlp with “npm run setup”, or set up cookies as described in the README."],
  [/live event will begin|Premieres in|will begin in|is_upcoming|scheduled to start/i, 409, 'UPCOMING', "This video hasn't premiered yet. Try again once it has started."],
  [/not (?:made )?available in your country|geo.?restrict|blocked it in your country|from your location/i, 451, 'GEO_BLOCKED', "This video isn't available in your country."],
  [/Requested format is not available/i, 409, 'FORMAT_UNAVAILABLE', "That quality isn't available for this video anymore. Pick another option."],
  [/HTTP Error 429|Too Many Requests/i, 429, 'RATE_LIMITED', 'YouTube is limiting requests from your network. Wait a few minutes and try again.'],
  [/copyright|removed by the uploader|has been removed|account associated with this video has been terminated|Video unavailable|This video is unavailable|does not exist/i, 404, 'UNAVAILABLE', 'This video is unavailable. It may have been removed or made private.'],
  [/HTTP Error 403/i, 502, 'FORBIDDEN', 'YouTube refused the download (HTTP 403). Update yt-dlp with “npm run setup” and try again.'],
  [/No space left on device|ENOSPC/i, 507, 'DISK_FULL', 'The computer running the server is out of disk space.'],
  [/ffmpeg(?: and ffprobe)? (?:is )?not (?:found|installed)|ffprobe and ffmpeg not found/i, 500, 'FFMPEG_MISSING', 'This download needs ffmpeg. Install it as described in the README, then restart the server.'],
  [/Unable to download (?:webpage|API page)|Failed to resolve|getaddrinfo|Name or service not known|Network is unreachable|timed out|Connection (?:refused|reset)|urlopen error|Temporary failure in name resolution/i, 502, 'NETWORK', "Couldn't reach YouTube. Check your internet connection and try again."],
  [/executable not found|ENOENT/i, 503, 'YTDLP_MISSING', "yt-dlp couldn't be started. Run “npm run setup”, then restart the server."],
];

/** Converts yt-dlp's stderr into an AppError with a friendly message. */
export function ytdlpError(stderr, fallbackMessage = "yt-dlp couldn't process this video.") {
  const detail = lastErrorLine(stderr);
  for (const [pattern, status, code, message] of RULES) {
    if (pattern.test(stderr)) return new AppError(status, code, message, detail);
  }
  return new AppError(502, 'YTDLP_FAILED', `${fallbackMessage} Updating yt-dlp with “npm run setup” often fixes this.`, detail);
}
