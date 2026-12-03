const PRODUCTION_API_URL = 'https://fetchly-yt-downloader-fc530.containers.snapdeploy.app';
const hostname = window.location.hostname.toLowerCase();
const localHosts = new Set(['localhost', '127.0.0.1']);

window.API_BASE_URL = localHosts.has(hostname) ? '' : PRODUCTION_API_URL.replace(/\/+$/, '');
