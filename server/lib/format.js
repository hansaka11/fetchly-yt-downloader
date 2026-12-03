const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

// Control characters, zero-width spaces and bidirectional controls. The
// latter can disguise a file extension: "song" + U+202E + "gnp.exe" displays as "songexe.png".
// Zero-width joiners (U+200C/U+200D) are kept: Sinhala conjuncts and emoji sequences need them.
const INVISIBLE = /[\u0000-\u001f\u007f\u061c\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;
const RESERVED = /[<>:"/\\|?*]+/g;
const WINDOWS_DEVICE = /^(con|prn|aux|nul|com\d|lpt\d)$/i;

/**
 * Makes a string safe to use as a file name on Windows, macOS and Linux.
 * Truncates by UTF-8 bytes at grapheme boundaries, so Sinhala, Tamil, emoji
 * and other multi-byte titles are never cut mid-character.
 */
export function sanitizeFileName(name, maxBytes = 180) {
  let clean = String(name ?? '')
    .normalize('NFC')
    .replace(/[\t\n\v\f\r]+/g, ' ') // line breaks and tabs become spaces
    .replace(INVISIBLE, '')
    .replace(RESERVED, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (Buffer.byteLength(clean) > maxBytes) {
    let out = '';
    for (const { segment } of graphemes.segment(clean)) {
      if (Buffer.byteLength(out + segment) > maxBytes) break;
      out += segment;
    }
    clean = out.trim();
  }

  clean = clean.replace(/[. ]+$/, '');
  if (WINDOWS_DEVICE.test(clean)) clean = `_${clean}`;
  return clean;
}

/** "Title (1080p).mp4" or "Title (320kbps).mp3" */
export function buildFileName(title, type, quality) {
  const base = sanitizeFileName(title) || 'youtube-download';
  return type === 'video' ? `${base} (${quality}p).mp4` : `${base} (${quality}kbps).mp3`;
}

/** 754 -> "12:34", 3723 -> "1:02:03" */
export function formatDuration(totalSeconds) {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) return null;
  const seconds = Math.round(totalSeconds);
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

/** "20240131" -> "2024-01-31" */
export function isoDateFromYtdlp(value) {
  const match = /^(\d{4})(\d{2})(\d{2})$/.exec(String(value ?? ''));
  return match ? `${match[1]}-${match[2]}-${match[3]}` : null;
}
