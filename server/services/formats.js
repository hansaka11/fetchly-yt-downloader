import { canonicalUrl } from './ytdlp.js';
import { formatDuration, isoDateFromYtdlp } from '../lib/format.js';

export const VIDEO_QUALITIES = [
  { quality: '1080', label: '1080p', badge: 'Full HD' },
  { quality: '720', label: '720p', badge: 'HD' },
  { quality: '480', label: '480p', badge: null },
  { quality: '360', label: '360p', badge: null },
];

export const AUDIO_QUALITIES = [
  { quality: '320', label: '320 kbps', badge: null, details: ['Best for music'] },
  { quality: '128', label: '128 kbps', badge: null, details: ['Good for speech, smaller file'] },
];

const STANDARD_HEIGHTS = [4320, 2160, 1440, 1080, 720, 480, 360, 240, 144];

const hasVideo = (f) => Boolean(f.vcodec) && f.vcodec !== 'none';
const hasAudio = (f) => Boolean(f.acodec) && f.acodec !== 'none';

function isUsable(f) {
  if (!f?.format_id || f.has_drm) return false;
  if (f.ext === 'mhtml' || f.protocol === 'mhtml' || /storyboard/i.test(f.format_note ?? '')) return false;
  return hasVideo(f) || hasAudio(f);
}

/**
 * The quality class of a video format, e.g. 1080 for "1080p". Uses YouTube's own
 * label when present ("1080p60", "720p HDR"); otherwise derives it from the
 * dimensions so portrait (1080x1920) and letterboxed (1920x800) videos land in
 * the right class.
 */
export function qualityClass(f) {
  const labelled = /(\d{3,4})p/i.exec(f.format_note ?? '');
  if (labelled) return Number(labelled[1]);
  const w = f.width ?? f.height;
  const h = f.height ?? f.width;
  if (!w || !h) return null;
  const short = Math.min(w, h);
  const long = Math.max(w, h);
  const equivalent = Math.max(short, Math.round((long * 9) / 16));
  return STANDARD_HEIGHTS.find((standard) => equivalent >= standard * 0.9) ?? equivalent;
}

const protocolRank = (f) => (/^https?$/.test(f.protocol ?? 'https') ? 0 : /m3u8/.test(f.protocol ?? '') ? 1 : 2);
const isDrc = (f) => /drc/i.test(`${f.format_id} ${f.format_note ?? ''}`);
// H.264 first: it plays everywhere (Windows, macOS QuickTime, phones, TVs, editors).
const videoCodecRank = (f) => (/^(avc|h264)/i.test(f.vcodec) ? 0 : /^av01/i.test(f.vcodec) ? 1 : /^vp0?9/i.test(f.vcodec) ? 2 : 3);
const isHdr = (f) => Boolean(f.dynamic_range) && f.dynamic_range !== 'SDR';
const bitrate = (f) => f.abr || f.tbr || 0;

function compareVideo(a, b) {
  return (
    videoCodecRank(a) - videoCodecRank(b) ||
    Number(isHdr(a)) - Number(isHdr(b)) ||
    protocolRank(a) - protocolRank(b) ||
    Number(hasAudio(a)) - Number(hasAudio(b)) || // video-only + best audio beats a pre-muxed file
    (b.fps ?? 0) - (a.fps ?? 0) ||
    (b.tbr ?? 0) - (a.tbr ?? 0)
  );
}

/** Original-language, non-DRC track first; AAC first when it will be muxed into MP4. */
function pickAudio(formats, { preferAac }) {
  let pool = formats.filter((f) => hasAudio(f) && !hasVideo(f));
  if (!pool.length) pool = formats.filter(hasAudio); // fall back to extracting from a muxed file
  if (!pool.length) return null;
  const aacRank = (f) => (/^mp4a/i.test(f.acodec) ? 0 : 1);
  return [...pool].sort(
    (a, b) =>
      (b.language_preference ?? 0) - (a.language_preference ?? 0) ||
      Number(isDrc(a)) - Number(isDrc(b)) ||
      (preferAac ? aacRank(a) - aacRank(b) : 0) ||
      protocolRank(a) - protocolRank(b) ||
      bitrate(b) - bitrate(a)
  )[0];
}

function estimateBytes(f, duration) {
  if (f.filesize) return { bytes: f.filesize, exact: true };
  if (f.filesize_approx) return { bytes: f.filesize_approx, exact: false };
  if (f.tbr && duration) return { bytes: Math.round(((f.tbr * 1000) / 8) * duration), exact: false };
  return { bytes: null, exact: false };
}

export function videoCodecName(vcodec = '') {
  if (/^(avc|h264)/i.test(vcodec)) return 'H.264';
  if (/^av01/i.test(vcodec)) return 'AV1';
  if (/^vp0?9/i.test(vcodec)) return 'VP9';
  if (/^(hev|hvc|h265)/i.test(vcodec)) return 'H.265';
  return vcodec.split('.')[0].toUpperCase() || 'Video';
}

export function audioCodecName(acodec = '') {
  if (/^mp4a/i.test(acodec)) return 'AAC';
  if (/^opus/i.test(acodec)) return 'Opus';
  if (/^vorbis/i.test(acodec)) return 'Vorbis';
  if (/^(ec-3|ac-3)/i.test(acodec)) return 'Dolby Digital';
  return acodec.split('.')[0].toUpperCase() || 'Audio';
}

/** yt-dlp selector used if the exact format IDs have disappeared by download time. */
function videoFallbackSelector(video, target) {
  const portrait = (video.height ?? 0) > (video.width ?? 0);
  const dim = portrait ? 'width' : 'height';
  const range = `[${dim}<=${target}][${dim}>=${Math.floor(target * 0.7)}]`;
  return `bv*${range}[vcodec^=avc1]+ba[acodec^=mp4a]/bv*${range}+ba/b${range}`;
}

const unavailable = (reason) => ({ available: false, reason });

/**
 * Decides exactly which formats to download for one option.
 * @returns {{available: false, reason: string} | {
 *   available: true, selector: string, fallbackSelector: string,
 *   parts: {formatId: string, bytes: number|null}[], outputBytes: number|null,
 *   approximate: boolean, details: string[], video?: object, audio?: object }}
 */
export function selectFormats(info, type, quality, { ffmpeg = true } = {}) {
  const formats = (info.formats ?? []).filter(isUsable);
  const duration = Number.isFinite(info.duration) ? info.duration : 0;

  if (type === 'video') {
    const target = Number(quality);
    const matches = formats.filter((f) => hasVideo(f) && qualityClass(f) === target);
    // Without ffmpeg, separate video and audio streams can't be merged: only pre-muxed files work.
    const candidates = ffmpeg ? matches : matches.filter(hasAudio);
    if (!candidates.length) {
      return unavailable(matches.length ? 'Needs ffmpeg' : 'Not available for this video');
    }

    const video = [...candidates].sort(compareVideo)[0];
    const audio = hasAudio(video) ? null : pickAudio(formats, { preferAac: true });
    if (!hasAudio(video) && !audio) return unavailable('No audio track found');

    const parts = [video, audio].filter(Boolean).map((f) => {
      const { bytes, exact } = estimateBytes(f, duration);
      return { formatId: String(f.format_id), bytes, exact };
    });
    const known = parts.every((p) => p.bytes);
    const details = [videoCodecName(video.vcodec)];
    if (video.fps) details.push(`${Math.round(video.fps)} fps`);
    if (isHdr(video)) details.push('HDR');

    return {
      available: true,
      selector: parts.map((p) => p.formatId).join('+'),
      fallbackSelector: `${parts.map((p) => p.formatId).join('+')}/${videoFallbackSelector(video, target)}`,
      parts: parts.map(({ formatId, bytes }) => ({ formatId, bytes })),
      outputBytes: known ? parts.reduce((sum, p) => sum + p.bytes, 0) : null,
      approximate: !parts.every((p) => p.exact),
      details,
      video,
      audio,
    };
  }

  if (type === 'audio') {
    const audio = pickAudio(formats, { preferAac: false });
    if (!audio) return unavailable('No audio track found');
    if (!ffmpeg) return unavailable('Needs ffmpeg');
    const kbps = Number(quality);
    const { bytes } = estimateBytes(audio, duration);
    return {
      available: true,
      selector: String(audio.format_id),
      fallbackSelector: `${audio.format_id}/bestaudio/best`,
      parts: [{ formatId: String(audio.format_id), bytes }],
      // A constant-bitrate MP3 is almost exactly duration × bitrate.
      outputBytes: duration ? Math.round(((kbps * 1000) / 8) * duration) : null,
      approximate: true,
      details: [],
      audio,
    };
  }

  return unavailable('Unknown format type');
}

/** Why downloads are disabled for this whole video, if they are. */
export function blockReason(info, { maxDurationSeconds = 0 } = {}) {
  if (info.is_live || info.live_status === 'is_live') return "Live streams can't be downloaded until they end.";
  if (info.live_status === 'is_upcoming') return "This video hasn't premiered yet.";
  if (maxDurationSeconds > 0 && info.duration > maxDurationSeconds) {
    return `This server only allows videos up to ${formatDuration(maxDurationSeconds)} long (MAX_DURATION_MINUTES).`;
  }
  return null;
}

function presentOption(info, type, preset, { ffmpeg, blocked }) {
  const base = { type, quality: preset.quality, label: preset.label, badge: preset.badge, ext: type === 'video' ? 'mp4' : 'mp3' };
  if (blocked) return { ...base, available: false, reason: blocked };
  const selection = selectFormats(info, type, preset.quality, { ffmpeg });
  if (!selection.available) return { ...base, available: false, reason: selection.reason };
  return {
    ...base,
    available: true,
    details: type === 'video' ? selection.details : preset.details,
    size: selection.outputBytes,
    approximate: selection.approximate,
  };
}

/** The JSON shape the frontend receives from GET /api/info. */
export function presentInfo(info, { ffmpeg = true, maxDurationSeconds = 0 } = {}) {
  const duration = Number.isFinite(info.duration) ? Math.round(info.duration) : null;
  const blocked = blockReason(info, { maxDurationSeconds });
  const sourceAudio = pickAudio((info.formats ?? []).filter(isUsable), { preferAac: false });
  const channelUrl = /^https:\/\/(www\.)?youtube\.com\//.test(info.channel_url ?? info.uploader_url ?? '')
    ? info.channel_url ?? info.uploader_url
    : null;

  return {
    id: info.id,
    url: canonicalUrl(info.id),
    title: info.title || info.fulltitle || 'Untitled video',
    channel: info.channel || info.uploader || 'Unknown channel',
    channelUrl,
    duration,
    durationText: formatDuration(duration),
    viewCount: Number.isFinite(info.view_count) ? info.view_count : null,
    uploadDate: isoDateFromYtdlp(info.upload_date),
    thumbnail: info.thumbnail || `https://i.ytimg.com/vi/${info.id}/hqdefault.jpg`,
    thumbnailFallback: `https://i.ytimg.com/vi/${info.id}/hqdefault.jpg`,
    notice: blocked,
    video: VIDEO_QUALITIES.map((preset) => presentOption(info, 'video', preset, { ffmpeg, blocked })),
    audio: AUDIO_QUALITIES.map((preset) => presentOption(info, 'audio', preset, { ffmpeg, blocked })),
    sourceAudio: sourceAudio
      ? { codec: audioCodecName(sourceAudio.acodec), kbps: Math.round(bitrate(sourceAudio)) || null }
      : null,
  };
}
