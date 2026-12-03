/**
 * YouTube link parsing, shared by the browser (instant feedback) and the
 * server (the source of truth). Plain ES module with no dependencies.
 *
 * Every accepted link is reduced to its 11-character video ID and rebuilt as
 * a canonical https://www.youtube.com/watch?v=ID URL. The server only ever
 * hands that canonical URL to yt-dlp, so arbitrary sites, playlists or
 * crafted arguments can never reach it.
 */

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const PATH_ID = /^\/(?:shorts|embed|live|v|e)\/([^/?#]+)/;
const LINK_IN_TEXT =
  /(?:https?:\/\/)?(?:[\w-]+\.)*(?:youtube\.com|youtu\.be|youtube-nocookie\.com)\/\S+/i;

function isYouTubeHost(host) {
  return (
    host === 'youtube.com' ||
    host.endsWith('.youtube.com') ||
    host === 'youtu.be' ||
    host === 'www.youtu.be' ||
    host === 'youtube-nocookie.com' ||
    host.endsWith('.youtube-nocookie.com')
  );
}

function ok(id) {
  return { ok: true, id, url: `https://www.youtube.com/watch?v=${id}` };
}

function fail(code, message) {
  return { ok: false, code, message };
}

/**
 * @param {unknown} input A pasted link (or text containing one), or a bare video ID.
 * @returns {{ok: true, id: string, url: string} | {ok: false, code: string, message: string}}
 */
export function parseYouTubeUrl(input) {
  let raw = String(input ?? '').trim();
  if (!raw) return fail('EMPTY', 'Paste a YouTube link first.');

  // Share sheets often add text around the link ("Check this out https://youtu.be/…").
  if (/\s/.test(raw)) {
    const match = raw.match(LINK_IN_TEXT);
    if (!match) return fail('INVALID_URL', invalidMessage());
    raw = match[0];
  }

  if (VIDEO_ID.test(raw)) return ok(raw);

  let url;
  try {
    url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return fail('INVALID_URL', invalidMessage());
  }

  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    return fail('INVALID_URL', invalidMessage());
  }

  const host = url.hostname.toLowerCase();
  if (!isYouTubeHost(host)) {
    return fail('NOT_YOUTUBE', "That link isn't from YouTube. Paste a youtube.com or youtu.be link.");
  }

  let id = null;
  if (host === 'youtu.be' || host === 'www.youtu.be') {
    id = url.pathname.split('/').filter(Boolean)[0] ?? null;
  } else {
    id = url.searchParams.get('v') || url.pathname.match(PATH_ID)?.[1] || null;
  }

  if (!id) {
    if (url.pathname.startsWith('/playlist') || url.searchParams.has('list')) {
      return fail(
        'PLAYLIST',
        "Playlist links aren't supported. Open one video from the playlist and copy its link."
      );
    }
    if (/^\/(?:@|c\/|channel\/|user\/)/.test(url.pathname)) {
      return fail('CHANNEL', "That's a channel link. Open a video and copy its link instead.");
    }
    return fail('NO_VIDEO_ID', "This YouTube link doesn't point to a video. Copy the link from a video page.");
  }

  if (!VIDEO_ID.test(id)) {
    return fail('BAD_VIDEO_ID', 'That video link looks incomplete. Copy the full link and try again.');
  }

  return ok(id);
}

function invalidMessage() {
  return "That doesn't look like a YouTube link. Use a link like youtube.com/watch?v=… or youtu.be/….";
}
