// Small client for the server's JSON API (see server/routes/api.js).

export class ApiError extends Error {
  constructor(message, { code, detail, status } = {}) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.detail = detail;
    this.status = status;
  }
}

export function apiUrl(path) {
  const baseUrl = String(window.API_BASE_URL || '').replace(/\/+$/, '');
  const relativePath = String(path).replace(/^\/+/, '');
  return `${baseUrl}/${relativePath}`;
}

async function request(path, { method = 'GET', body, signal } = {}) {
  let response;
  try {
    response = await fetch(apiUrl(path), {
      method,
      signal,
      headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    throw new ApiError("Can't reach the server. Check that it's still running in your terminal, then try again.", { code: 'NETWORK' });
  }

  let data = null;
  try {
    data = await response.json();
  } catch {
    // Not JSON; handled below.
  }
  if (!response.ok) {
    const error = data?.error;
    throw new ApiError(error?.message || `The server returned an error (HTTP ${response.status}).`, {
      code: error?.code,
      detail: error?.detail,
      status: response.status,
    });
  }
  if (!data) throw new ApiError('The server sent a response that could not be read.');
  return data;
}

export const getHealth = () => request('/api/health');

export const getInfo = (url, { signal } = {}) => request(`/api/info?url=${encodeURIComponent(url)}`, { signal });

export const createDownload = ({ url, type, quality }) =>
  request('/api/downloads', { method: 'POST', body: { url, type, quality } });

export const getDownload = (id) => request(`/api/downloads/${encodeURIComponent(id)}`);

export const cancelDownload = (id) => request(`/api/downloads/${encodeURIComponent(id)}`, { method: 'DELETE' });

/**
 * Follows a download's progress over Server-Sent Events.
 * @returns {EventSource} call .close() to stop listening
 */
export function watchDownload(id, { onUpdate, onLost }) {
  const source = new EventSource(apiUrl(`/api/downloads/${encodeURIComponent(id)}/events`));
  source.addEventListener('update', (event) => {
    try {
      onUpdate(JSON.parse(event.data));
    } catch {
      // Ignore a malformed message; the next one will carry the full state again.
    }
  });
  // The browser retries on its own while CONNECTING; CLOSED means the job is gone (e.g. server restarted).
  source.addEventListener('error', () => {
    if (source.readyState === EventSource.CLOSED) onLost?.();
  });
  return source;
}
