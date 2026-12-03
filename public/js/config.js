// Where the page finds the API. On your own computer (localhost) it's the same server that
// serves this page. Anywhere else (the Vercel site) it's the backend container below.
const PRODUCTION_API_URL = 'https://fetchly-yt-downloader-fc530.containers.snapdeploy.app';
const hostname = window.location.hostname.toLowerCase();
const localHosts = new Set(['localhost', '127.0.0.1']);
window.API_BASE_URL = localHosts.has(hostname) ? '' : PRODUCTION_API_URL.replace(/\/+$/, '');

// Start connecting to a separate backend now, so the first request doesn't wait for the
// DNS lookup and TLS handshake (noticeable on mobile networks).
if (window.API_BASE_URL && window.document) {
  const hint = document.createElement('link');
  hint.rel = 'preconnect';
  hint.href = window.API_BASE_URL;
  hint.crossOrigin = '';
  document.head.append(hint);
}
