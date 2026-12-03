// Display helpers. Numbers and dates follow the visitor's browser locale.

const UNITS = ['B', 'KB', 'MB', 'GB', 'TB'];

/** 104857600 -> "100 MB", 1572864 -> "1.5 MB" (binary units, like Windows Explorer). */
export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const digits = unit === 0 || value >= 100 ? 0 : 1;
  return `${value.toFixed(digits)} ${UNITS[unit]}`;
}

export function formatSpeed(bytesPerSecond) {
  return Number.isFinite(bytesPerSecond) && bytesPerSecond > 0 ? `${formatBytes(bytesPerSecond)}/s` : '';
}

/** Seconds -> "12:34" or "1:02:03" */
export function formatDuration(totalSeconds) {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) return '';
  const seconds = Math.round(totalSeconds);
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

/** Seconds -> "8 s left", "3 min left", "1 h 5 min left" */
export function formatTimeLeft(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '';
  if (seconds < 60) return `${Math.max(1, Math.round(seconds))} s left`;
  if (seconds < 3600) return `${Math.round(seconds / 60)} min left`;
  const h = Math.floor(seconds / 3600);
  const m = Math.round((seconds % 3600) / 60);
  return m ? `${h} h ${m} min left` : `${h} h left`;
}

const compact = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 });
export function formatCount(n) {
  return Number.isFinite(n) ? compact.format(n) : 'Not shown';
}

const dateFormat = new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
/** "2024-01-31" -> "31 Jan 2024" (or the visitor's local order) */
export function formatDate(isoDate) {
  if (!isoDate) return 'Unknown';
  const [y, m, d] = isoDate.split('-').map(Number);
  return dateFormat.format(new Date(y, m - 1, d));
}

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
/** First visible character of a name, for the channel avatar (works for complex scripts, emoji, etc.). */
export function initial(name) {
  const first = graphemes.segment(String(name ?? '').trim())[Symbol.iterator]().next().value;
  return first ? first.segment.toLocaleUpperCase() : '?';
}
