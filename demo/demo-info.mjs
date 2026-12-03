/**
 * Sample yt-dlp metadata for demo mode and tests. The shape mirrors real
 * `yt-dlp --dump-single-json` output for a YouTube video (trimmed).
 *
 * Special demo IDs (any other 11-character ID returns the normal sample):
 *   lowResVideo  only goes up to 720p (1080p shows as unavailable)
 *   unavailable  fails like a removed video
 *   privateVid1  fails like a private video
 *   ageRestrict  fails like an age-restricted video
 *   dlFailVideo  details load, but every download fails with HTTP 403
 */
export const DEMO_ERRORS = {
  unavailable: 'ERROR: [youtube] unavailable: Video unavailable. This video has been removed by the uploader',
  privateVid1:
    "ERROR: [youtube] privateVid1: Private video. Sign in if you've been granted access to this video. " +
    'Use --cookies-from-browser or --cookies for the authentication.',
  ageRestrict:
    'ERROR: [youtube] ageRestrict: Sign in to confirm your age. This video may be inappropriate for some users. ' +
    'Use --cookies-from-browser or --cookies for the authentication.',
};

const DURATION = 754; // 12:34

function format(id, { ext, vcodec = 'none', acodec = 'none', width = null, height = null, fps = null, tbr, note, extra = {} }) {
  return {
    format_id: id,
    format_note: note,
    ext,
    protocol: 'https',
    url: `https://demo.invalid/videoplayback?itag=${id}`,
    vcodec,
    acodec,
    width,
    height,
    fps,
    tbr,
    filesize: Math.round(((tbr * 1000) / 8) * DURATION),
    ...(vcodec === 'none' ? { abr: tbr, asr: 48000, audio_channels: 2 } : { vbr: tbr }),
    ...extra,
  };
}

export function buildDemoInfo(videoId) {
  const formats = [
    { format_id: 'sb0', format_note: 'storyboard', ext: 'mhtml', protocol: 'mhtml', vcodec: 'none', acodec: 'none', width: 160, height: 90 },
    format('139', { ext: 'm4a', acodec: 'mp4a.40.5', tbr: 48.8, note: 'low' }),
    format('140', { ext: 'm4a', acodec: 'mp4a.40.2', tbr: 129.5, note: 'medium' }),
    format('251', { ext: 'webm', acodec: 'opus', tbr: 134.9, note: 'medium' }),
    format('160', { ext: 'mp4', vcodec: 'avc1.4d400c', width: 256, height: 144, fps: 30, tbr: 85.1, note: '144p' }),
    format('133', { ext: 'mp4', vcodec: 'avc1.4d4015', width: 426, height: 240, fps: 30, tbr: 155.4, note: '240p' }),
    format('134', { ext: 'mp4', vcodec: 'avc1.4d401e', width: 640, height: 360, fps: 30, tbr: 288.7, note: '360p' }),
    format('243', { ext: 'webm', vcodec: 'vp9', width: 640, height: 360, fps: 30, tbr: 247.2, note: '360p' }),
    format('135', { ext: 'mp4', vcodec: 'avc1.4d401f', width: 854, height: 480, fps: 30, tbr: 584.3, note: '480p' }),
    format('244', { ext: 'webm', vcodec: 'vp9', width: 854, height: 480, fps: 30, tbr: 431.8, note: '480p' }),
    format('136', { ext: 'mp4', vcodec: 'avc1.4d401f', width: 1280, height: 720, fps: 30, tbr: 1146.9, note: '720p' }),
    format('247', { ext: 'webm', vcodec: 'vp9', width: 1280, height: 720, fps: 30, tbr: 862.5, note: '720p' }),
    format('137', { ext: 'mp4', vcodec: 'avc1.640028', width: 1920, height: 1080, fps: 30, tbr: 2371.6, note: '1080p' }),
    format('248', { ext: 'webm', vcodec: 'vp9', width: 1920, height: 1080, fps: 30, tbr: 1628.4, note: '1080p' }),
    format('18', { ext: 'mp4', vcodec: 'avc1.42001E', acodec: 'mp4a.40.2', width: 640, height: 360, fps: 30, tbr: 518.2, note: '360p' }),
  ];

  const lowRes = videoId === 'lowResVideo';
  return {
    _type: 'video',
    id: videoId,
    title: lowRes ? 'Studio session in 720p (demo sample)' : 'City lights timelapse (demo sample)',
    fulltitle: lowRes ? 'Studio session in 720p (demo sample)' : 'City lights timelapse (demo sample)',
    channel: 'Downlink Demo',
    uploader: 'Downlink Demo',
    channel_url: null,
    duration: DURATION,
    duration_string: '12:34',
    view_count: 1284503,
    upload_date: '20260412',
    live_status: 'not_live',
    is_live: false,
    thumbnail: '/img/demo-thumbnail.svg',
    webpage_url: `https://www.youtube.com/watch?v=${videoId}`,
    extractor: 'youtube',
    width: lowRes ? 1280 : 1920,
    height: lowRes ? 720 : 1080,
    formats: lowRes ? formats.filter((f) => f.height !== 1080) : formats,
  };
}
