// Fields we never use; dropping them keeps the cache small (captions alone can be megabytes).
const DROP_KEYS = ['automatic_captions', 'subtitles', 'requested_subtitles', 'heatmap', 'thumbnails_table'];

function trim(info) {
  const copy = { ...info };
  for (const key of DROP_KEYS) delete copy[key];
  return copy;
}

/**
 * Caches yt-dlp metadata per video ID for a short time. Download jobs reuse it
 * (via --load-info-json) so a download starts immediately and YouTube sees one
 * extraction instead of two. Concurrent requests for the same video share one
 * yt-dlp call.
 */
export class InfoCache {
  constructor({ ytdlp, ttlMs, maxEntries = 30 }) {
    this.ytdlp = ytdlp;
    this.ttlMs = ttlMs;
    this.maxEntries = maxEntries;
    this.entries = new Map();
    this.inflight = new Map();
  }

  /** Returns a fresh cached entry ({ info, fetchedAt }) or null. */
  peek(videoId) {
    const entry = this.entries.get(videoId);
    if (!entry) return null;
    if (Date.now() - entry.fetchedAt > this.ttlMs) {
      this.entries.delete(videoId);
      return null;
    }
    return entry;
  }

  /** Returns cached metadata, fetching it with yt-dlp when needed. */
  async get(videoId, { fresh = false } = {}) {
    if (!fresh) {
      const hit = this.peek(videoId);
      if (hit) return hit;
    }
    if (this.inflight.has(videoId)) return this.inflight.get(videoId);

    const request = this.ytdlp
      .fetchInfo(videoId)
      .then((info) => {
        const entry = { info: trim(info), fetchedAt: Date.now() };
        if (this.ttlMs > 0) this.#store(videoId, entry);
        return entry;
      })
      .finally(() => this.inflight.delete(videoId));

    this.inflight.set(videoId, request);
    return request;
  }

  #store(videoId, entry) {
    this.entries.delete(videoId);
    this.entries.set(videoId, entry);
    while (this.entries.size > this.maxEntries) {
      this.entries.delete(this.entries.keys().next().value);
    }
  }
}
