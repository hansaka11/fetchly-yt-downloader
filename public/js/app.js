import { parseYouTubeUrl } from '/shared/youtube-url.js';
import * as api from './api.js';
import { formatBytes, formatCount, formatDate, formatDuration, formatSpeed, formatTimeLeft, initial } from './format.js';

const $ = (selector, root = document) => root.querySelector(selector);
const TERMINAL = new Set(['done', 'error', 'cancelled']);
const ACTIVE = new Set(['starting', 'queued', 'running']);
const touch = window.matchMedia('(pointer: coarse)').matches;
const mac = /Mac|iPhone|iPad/i.test(navigator.userAgentData?.platform ?? navigator.platform ?? '');
const pasteHint = touch ? 'Long-press the link box and choose Paste.' : `Press ${mac ? '⌘V' : 'Ctrl+V'} to paste.`;
const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const els = {
  themeToggle: $('#theme-toggle'),
  demoBadge: $('#demo-badge'),
  notice: $('#system-notice'),
  form: $('#url-form'),
  slot: $('#url-slot'),
  input: $('#url-input'),
  paste: $('#paste-btn'),
  submit: $('#submit-btn'),
  spinner: $('#submit-btn .spinner'),
  submitLabel: $('#submit-btn .submit-label'),
  hint: $('#url-hint'),
  error: $('#url-error'),
  srStatus: $('#sr-status'),
  skeleton: $('#skeleton'),
  result: $('#result'),
  thumb: $('#thumb'),
  thumbDuration: $('#thumb-duration'),
  title: $('#video-title'),
  avatar: $('#channel-avatar'),
  channelLink: $('#channel-link'),
  channelName: $('#channel-name'),
  statDuration: $('#stat-duration'),
  statViews: $('#stat-views'),
  statUploaded: $('#stat-uploaded'),
  videoNotice: $('#video-notice'),
  tabs: [...document.querySelectorAll('[role="tab"]')],
  videoList: $('#video-options'),
  audioList: $('#audio-options'),
  audioNote: $('#audio-note'),
  template: $('#option-template'),
  toasts: $('#toasts'),
};

const state = {
  info: null,
  infoRequest: null,
  /** Downloads keep running (and still save) when you look up another video. key → DownloadWatcher */
  watchers: new Map(),
};

// ── Small helpers ─────────────────────────────────────────────────────────

/** Sets text, turning `backticks` into <code>. Never uses innerHTML. */
function setRichText(el, text) {
  el.replaceChildren(
    ...String(text)
      .split(/(`[^`]+`)/)
      .filter(Boolean)
      .map((part) => {
        if (!/^`.+`$/.test(part)) return document.createTextNode(part);
        const code = document.createElement('code');
        code.textContent = part.slice(1, -1);
        return code;
      })
  );
}

function toast(text, tone = 'info', timeout = 5000) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.dataset.tone = tone;
  const dot = document.createElement('span');
  dot.className = 'toast-dot';
  dot.setAttribute('aria-hidden', 'true');
  const body = document.createElement('span');
  setRichText(body, text);
  el.append(dot, body);
  els.toasts.append(el);
  while (els.toasts.children.length > 3) els.toasts.firstElementChild.remove();
  requestAnimationFrame(() => requestAnimationFrame(() => el.setAttribute('data-show', '')));
  setTimeout(() => {
    el.removeAttribute('data-show');
    setTimeout(() => el.remove(), 250);
  }, timeout);
}

function showNotice(tone, text) {
  const mark = document.createElement('span');
  mark.className = tone === 'error' ? 'notice-mark bg-danger' : 'notice-mark signal-bars';
  mark.setAttribute('aria-hidden', 'true');
  const body = document.createElement('p');
  setRichText(body, text);
  els.notice.dataset.tone = tone;
  els.notice.setAttribute('role', tone === 'error' ? 'alert' : 'status');
  els.notice.replaceChildren(mark, body);
  els.notice.hidden = false;
}

// ── Theme ────────────────────────────────────────────────────────────────

function savedTheme() {
  try {
    return localStorage.getItem('theme');
  } catch {
    return null;
  }
}

function setTheme(theme, { save = false } = {}) {
  document.documentElement.classList.toggle('dark', theme === 'dark');
  els.themeToggle.setAttribute('aria-label', theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme');
  if (save) {
    try {
      localStorage.setItem('theme', theme);
    } catch {
      // Not persisted; the choice still applies for this visit.
    }
  }
}

setTheme(document.documentElement.classList.contains('dark') ? 'dark' : 'light');
els.themeToggle.addEventListener('click', () => {
  setTheme(document.documentElement.classList.contains('dark') ? 'light' : 'dark', { save: true });
});
window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (event) => {
  if (!savedTheme()) setTheme(event.matches ? 'dark' : 'light');
});

// ── Link input ───────────────────────────────────────────────────────────

function showInputError(message, detail) {
  els.slot.dataset.invalid = '';
  els.input.setAttribute('aria-invalid', 'true');
  $('.error-message', els.error).textContent = message;
  const detailBox = $('.error-detail', els.error);
  $('.error-detail-text', els.error).textContent = detail ?? '';
  detailBox.hidden = !detail;
  detailBox.open = false;
  els.error.hidden = false;
  els.hint.hidden = true;
}

function clearInputError() {
  delete els.slot.dataset.invalid;
  els.input.removeAttribute('aria-invalid');
  els.error.hidden = true;
  els.hint.hidden = false;
}

function setLoading(loading) {
  els.submit.disabled = loading;
  els.spinner.hidden = !loading;
  els.submitLabel.textContent = loading ? 'Getting video' : 'Get video';
  els.skeleton.hidden = !loading;
  if (loading) {
    els.result.hidden = true;
    els.srStatus.textContent = 'Getting video details…';
  }
}

async function analyze(rawValue) {
  const parsed = parseYouTubeUrl(rawValue);
  if (!parsed.ok) {
    showInputError(parsed.message);
    els.input.focus();
    return;
  }
  clearInputError();
  // Show the clean link (drops share text and tracking parameters such as ?si=).
  if (els.input.value.trim() !== parsed.url) els.input.value = parsed.url;

  state.infoRequest?.abort();
  const controller = new AbortController();
  state.infoRequest = controller;
  setLoading(true);

  try {
    const info = await api.getInfo(parsed.url, { signal: controller.signal });
    renderInfo(info);
    const url = new URL(location.href);
    url.searchParams.set('url', parsed.url);
    history.replaceState(null, '', url);
  } catch (err) {
    if (err.name === 'AbortError') return;
    state.info = null;
    els.result.hidden = true;
    els.srStatus.textContent = '';
    showInputError(err.message, err.detail);
  } finally {
    if (state.infoRequest === controller) {
      state.infoRequest = null;
      setLoading(false);
    }
  }
}

els.form.addEventListener('submit', (event) => {
  event.preventDefault();
  analyze(els.input.value);
});

els.input.addEventListener('input', () => {
  if (!els.error.hidden) clearInputError();
});

// Pasting a valid link starts right away.
els.input.addEventListener('paste', () => {
  setTimeout(() => {
    if (parseYouTubeUrl(els.input.value).ok) analyze(els.input.value);
  }, 0);
});

els.paste.addEventListener('click', async () => {
  if (!navigator.clipboard?.readText) {
    els.input.focus();
    toast(`This browser doesn’t allow reading the clipboard here. ${pasteHint}`);
    return;
  }
  try {
    const text = (await navigator.clipboard.readText()).trim();
    if (!text) {
      toast('Your clipboard is empty. Copy a YouTube link first.');
      return;
    }
    els.input.value = text;
    analyze(text);
  } catch {
    els.input.focus();
    toast(`Clipboard access was blocked. ${pasteHint}`);
  }
});

// "/" jumps to the link box (unless you're typing somewhere).
document.addEventListener('keydown', (event) => {
  const typing = event.target.closest?.('input, textarea, [contenteditable="true"]');
  if (event.key === '/' && !typing && !event.ctrlKey && !event.metaKey && !event.altKey) {
    event.preventDefault();
    els.input.focus();
    els.input.select();
  }
});

// ── Video preview ────────────────────────────────────────────────────────

function setThumbnail(info) {
  const img = els.thumb;
  let usedFallback = false;
  const fallback = () => {
    if (usedFallback || !info.thumbnailFallback) return;
    usedFallback = true;
    img.src = info.thumbnailFallback;
  };
  img.onerror = fallback;
  // YouTube answers a missing high-resolution thumbnail with a 120×90 grey placeholder.
  img.onload = () => {
    if (img.naturalWidth > 0 && img.naturalWidth <= 120) fallback();
  };
  img.src = info.thumbnail;
}

function renderInfo(info) {
  state.info = info;

  els.title.textContent = info.title;
  els.title.title = info.title;
  els.avatar.textContent = initial(info.channel);
  if (info.channelUrl) {
    els.channelLink.textContent = info.channel;
    els.channelLink.href = info.channelUrl;
    els.channelLink.hidden = false;
    els.channelName.hidden = true;
  } else {
    els.channelName.textContent = info.channel;
    els.channelName.hidden = false;
    els.channelLink.hidden = true;
  }

  setThumbnail(info);
  const duration = formatDuration(info.duration);
  els.thumbDuration.textContent = duration;
  els.thumbDuration.hidden = !duration;
  els.statDuration.textContent = duration || 'Unknown';
  els.statViews.textContent = formatCount(info.viewCount);
  els.statUploaded.textContent = formatDate(info.uploadDate);

  els.videoNotice.textContent = info.notice ?? '';
  els.videoNotice.hidden = !info.notice;

  renderOptions(els.videoList, info.video, info);
  renderOptions(els.audioList, info.audio, info);

  if (info.sourceAudio?.kbps) {
    els.audioNote.textContent =
      `YouTube streams this video’s audio as ${info.sourceAudio.codec} at about ${info.sourceAudio.kbps} kbps. ` +
      '320 kbps keeps conversion loss to a minimum, but it can’t add detail that isn’t in the original.';
    els.audioNote.hidden = false;
  } else {
    els.audioNote.hidden = true;
  }

  els.result.hidden = false;
  els.srStatus.textContent = `Found “${info.title}”. Choose a format and quality below.`;
  if (els.result.getBoundingClientRect().top > window.innerHeight * 0.65) {
    els.result.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' });
  }
}

// ── Tabs ─────────────────────────────────────────────────────────────────

function selectTab(tab, { focus = false } = {}) {
  for (const candidate of els.tabs) {
    const selected = candidate === tab;
    candidate.setAttribute('aria-selected', String(selected));
    candidate.tabIndex = selected ? 0 : -1;
    document.getElementById(candidate.getAttribute('aria-controls')).hidden = !selected;
  }
  if (focus) tab.focus();
}

els.tabs.forEach((tab, index) => {
  tab.addEventListener('click', () => selectTab(tab));
  tab.addEventListener('keydown', (event) => {
    const target = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: els.tabs.length - 1 }[event.key];
    if (target === undefined) return;
    event.preventDefault();
    selectTab(els.tabs[(target + els.tabs.length) % els.tabs.length], { focus: true });
  });
});

// ── Download options ─────────────────────────────────────────────────────

const keyFor = (videoId, type, quality) => `${videoId}:${type}:${quality}`;
const rowFor = (key) => els.result.querySelector(`.option[data-key="${CSS.escape(key)}"]`);

function renderOptions(list, options, info) {
  list.replaceChildren(...options.map((option) => buildOption(option, info)));
}

function buildOption(option, info) {
  const row = els.template.content.firstElementChild.cloneNode(true);
  const key = keyFor(info.id, option.type, option.quality);
  const name = `${option.label} ${option.type === 'video' ? 'MP4' : 'MP3'}`;
  row.dataset.key = key;
  row.dataset.name = name;
  row.dataset.available = String(option.available);

  $('.option-label', row).textContent = option.label;
  if (option.badge) {
    const badge = $('.option-badge', row);
    badge.textContent = option.badge;
    badge.hidden = false;
  }
  $('.option-details', row).textContent = option.available ? option.details.join(', ') : option.reason;
  $('.option-size', row).textContent = option.available
    ? option.size
      ? `${option.approximate ? '≈ ' : ''}${formatBytes(option.size)}`
      : 'Size unknown'
    : '';
  $('.track', row).setAttribute('aria-label', `${name} progress`);

  const button = $('.option-button', row);
  if (option.available) {
    button.setAttribute('aria-label', `Download ${name}`);
    button.addEventListener('click', () => onOptionClick(option, key));
  } else {
    button.hidden = true; // the reason is shown in the row instead
  }

  const watcher = state.watchers.get(key);
  if (watcher) paintRow(row, watcher.view);
  return row;
}

function onOptionClick(option, key) {
  const watcher = state.watchers.get(key);
  const status = watcher?.view.status;
  if (ACTIVE.has(status)) return watcher.cancel();
  if (status === 'done') return downloadAgain(watcher, option, key);
  startDownload(option, key);
}

/** Saves a finished file again, or downloads it afresh if the server has already cleaned it up. */
async function downloadAgain(watcher, option, key) {
  try {
    const view = await api.getDownload(watcher.view.id);
    if (view.status === 'done') {
      watcher.view = view;
      return watcher.save();
    }
  } catch {
    // Expired or unknown (for example, the server restarted): fall through and start over.
  }
  startDownload(option, key);
}

async function startDownload(option, key) {
  const { info } = state;
  paintKey(key, { status: 'starting', message: 'Starting download', percent: null });
  try {
    const view = await api.createDownload({ url: info.url, type: option.type, quality: option.quality });
    state.watchers.get(key)?.dispose();
    const watcher = new DownloadWatcher(key, view);
    state.watchers.set(key, watcher);
    watcher.start();
  } catch (err) {
    state.watchers.delete(key);
    paintKey(key, { status: 'error', message: err.message, error: { message: err.message } });
  }
}

function setButton(button, text, label, variant = 'btn-outline') {
  button.textContent = text;
  button.setAttribute('aria-label', label);
  button.classList.toggle('btn-outline', variant === 'btn-outline');
  button.classList.toggle('btn-quiet', variant === 'btn-quiet');
}

function paintKey(key, view) {
  const row = rowFor(key);
  if (row) paintRow(row, view);
}

function paintRow(row, view) {
  const { status } = view;
  const name = row.dataset.name;
  const progress = $('.option-progress', row);
  const track = $('.track', row);
  const label = $('.progress-label', row);
  const stats = $('.progress-stats', row);
  const button = $('.option-button', row);

  row.dataset.state = status;
  label.title = '';
  progress.hidden = status === 'cancelled';
  track.hidden = status === 'error';

  const active = ACTIVE.has(status);
  const indeterminate = active && (view.percent === null || view.percent === undefined);
  const percent = status === 'done' ? 100 : view.percent ?? 0;
  track.toggleAttribute('data-indeterminate', indeterminate);
  track.style.setProperty('--progress', `${percent}%`);
  if (indeterminate) track.removeAttribute('aria-valuenow');
  else track.setAttribute('aria-valuenow', String(Math.round(percent)));

  if (active) {
    label.textContent =
      view.stage === 'downloading' && Number.isFinite(view.percent)
        ? `${view.message} ${Math.floor(view.percent)}%`
        : `${view.message ?? 'Working'}…`;
    stats.textContent = [formatSpeed(view.speed), formatTimeLeft(view.eta)].filter(Boolean).join(', ');
    setButton(button, 'Cancel', `Cancel ${name} download`, 'btn-quiet');
  } else if (status === 'done') {
    label.textContent = 'Downloaded';
    stats.textContent = formatBytes(view.fileSize);
    setButton(button, 'Download again', `Download ${name} again`);
  } else if (status === 'error') {
    label.textContent = view.error?.message ?? view.message ?? 'The download failed.';
    label.title = view.error?.detail ?? '';
    stats.textContent = '';
    setButton(button, 'Try again', `Try downloading ${name} again`);
  } else {
    label.textContent = '';
    stats.textContent = '';
    setButton(button, 'Download', `Download ${name}`);
  }
}

/** Follows one server-side download job and saves the file when it's ready. */
class DownloadWatcher {
  constructor(key, view) {
    this.key = key;
    this.view = view;
    this.source = null;
    this.saved = false;
  }

  get active() {
    return !TERMINAL.has(this.view.status);
  }

  start() {
    this.update(this.view);
    if (!this.active) return;
    this.source = api.watchDownload(this.view.id, {
      onUpdate: (view) => this.update(view),
      onLost: () =>
        this.update({
          ...this.view,
          status: 'error',
          error: { message: 'Lost contact with the server. Start the download again.' },
        }),
    });
  }

  update(view) {
    const wasActive = this.active;
    this.view = view;
    paintKey(this.key, view);
    if (this.active) return;

    this.source?.close();
    this.source = null;
    if (view.status === 'done' && !this.saved) {
      this.saved = true;
      this.save({ firstTime: true });
    } else if (view.status === 'error' && wasActive && !rowFor(this.key)) {
      // The row isn't on screen (another video is open), so say it here.
      toast(view.error?.message ?? 'A download failed.', 'error', 8000);
    }
  }

  save({ firstTime = false } = {}) {
    if (!this.view.fileUrl) return;
    const link = document.createElement('a');
    link.href = api.apiUrl(this.view.fileUrl);
    link.download = this.view.fileName ?? '';
    document.body.append(link);
    link.click();
    link.remove();
    toast(firstTime ? `Download ready: ${this.view.fileName}` : `Downloading ${this.view.fileName} again`, 'success');
  }

  async cancel() {
    try {
      this.update(await api.cancelDownload(this.view.id));
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  dispose() {
    this.source?.close();
  }
}

window.addEventListener('beforeunload', (event) => {
  if ([...state.watchers.values()].some((watcher) => watcher.active)) {
    event.preventDefault();
    event.returnValue = '';
  }
});

// ── Start-up ─────────────────────────────────────────────────────────────

async function checkServer() {
  try {
    const health = await api.getHealth();
    els.demoBadge.hidden = !health.demo;
    if (health.demo) {
      showNotice('info', 'Demo mode: you’ll see sample details, and downloads are short test clips. Stop the server and run `npm start` for real videos.');
    } else if (!health.ytdlp.available) {
      showNotice('error', 'yt-dlp isn’t installed, so videos can’t be fetched yet. Run `npm run setup`, then restart the server.');
    } else if (!health.ffmpeg.available) {
      showNotice('error', 'ffmpeg isn’t installed. Until you add it, only 360p video works and MP3 is off. The README has a one-line install for your system.');
    } else if (!health.jsRuntime.supported) {
      showNotice('error', `YouTube downloads need Node.js 22 or newer (or Deno). This server runs Node ${health.node}.`);
    }
  } catch {
    showNotice('error', 'Can’t reach the server. Start it with `npm start`, then reload this page.');
  }
}

checkServer();

const startUrl = new URLSearchParams(location.search).get('url');
if (startUrl) {
  els.input.value = startUrl;
  analyze(startUrl);
}
// Interactive Multi-Color Aurora Motion
(() => {
  const auroraCursor = document.querySelector(".aurora-cursor");
  if (!auroraCursor) return;

  let targetX = window.innerWidth / 2;
  let targetY = window.innerHeight * 0.45;
  let currentX = targetX;
  let currentY = targetY;

  window.addEventListener("pointermove", (e) => {
    targetX = e.clientX;
    targetY = e.clientY;
  }, { passive: true });

  function animateAurora() {
    currentX += (targetX - currentX) * 0.08;
    currentY += (targetY - currentY) * 0.08;

    auroraCursor.style.transform = `translate3d(${currentX - 230}px, ${currentY - 230}px, 0)`;

    requestAnimationFrame(animateAurora);
  }

  requestAnimationFrame(animateAurora);
})();
// Fetchly UI Animations Controller (Equalizer, Options Cascade & Checkmark Morph)
(() => {
  // 1. Spinner එක පෙනෙන විට Logo Equalizer එක ස්වයංක්‍රීයව ක්‍රියාත්මක කිරීම
  function syncAnalyzingState() {
    const activeSpinner = Array.from(document.querySelectorAll(".spinner"))
      .some((el) => !el.hidden && el.offsetParent !== null);
    document.body.classList.toggle("is-analyzing", activeSpinner);
  }

  // 5. Quality Options පිළිවෙළට Cascade කිරීම
  function cascadeOptions(container = document) {
    const options = container.querySelectorAll(".option");
    options.forEach((opt, index) => {
      opt.classList.remove("option-animate");
      void opt.offsetWidth; // Reflow trigger
      opt.style.setProperty("--stagger-delay", `${Math.min(index * 55, 450)}ms`);
      opt.classList.add("option-animate");
    });
  }

  // 6. Download අවසන් වූ විට Morphing SVG Checkmark එක එක් කිරීම
  function injectDoneCheckmark(optionEl) {
    if (optionEl.getAttribute("data-state") !== "done") return;
    const label = optionEl.querySelector(".progress-label");
    if (!label || label.querySelector(".check-morph")) return;

    const svgNS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(svgNS, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("class", "check-morph");
    svg.setAttribute("aria-hidden", "true");

    const circle = document.createElementNS(svgNS, "circle");
    circle.setAttribute("cx", "12");
    circle.setAttribute("cy", "12");
    circle.setAttribute("r", "9.5");

    const path = document.createElementNS(svgNS, "path");
    path.setAttribute("d", "M8.2 12.3l2.6 2.6 5.2-5.4");

    svg.appendChild(circle);
    svg.appendChild(path);
    label.prepend(svg);
  }

  // DOM වෙනස්කම් ස්වයංක්‍රීයව හඳුනා ගැනීම (MutationObserver)
  const uiObserver = new MutationObserver((mutations) => {
    let shouldCascade = false;

    for (const m of mutations) {
      if (m.type === "attributes") {
        if (m.attributeName === "hidden" && m.target.classList?.contains("spinner")) {
          syncAnalyzingState();
        }
        if (m.attributeName === "data-state" && m.target.classList?.contains("option")) {
          injectDoneCheckmark(m.target);
        }
        if (m.attributeName === "hidden" && m.target.classList?.contains("panel") && !m.target.hidden) {
          shouldCascade = true;
        }
      }

      if (m.type === "childList" && m.addedNodes.length > 0) {
        m.addedNodes.forEach((node) => {
          if (node.nodeType !== 1) return;
          if (node.classList?.contains("spinner") || node.querySelector?.(".spinner")) {
            syncAnalyzingState();
          }
          if (node.classList?.contains("option") || node.querySelector?.(".option")) {
            shouldCascade = true;
          }
        });
      }
    }

    if (shouldCascade) {
      cascadeOptions();
    }
  });

  uiObserver.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["hidden", "data-state"]
  });
})();
// Dark / Light Mode Toggle Rotate Trigger
(() => {
  const themeBtn = document.querySelector("header .icon-btn");
  if (!themeBtn) return;

  themeBtn.addEventListener("click", () => {
    themeBtn.classList.remove("theme-spin");
    void themeBtn.offsetWidth; // Animation එක නැවත ආරම්භ කිරීමට (Reflow)
    themeBtn.classList.add("theme-spin");
  });
})();
// Fetchly Premium Motion Suite Controller (1, 2, 3)
(() => {
  // 1. Specular Glass Border Glow (කර්සරය තිබෙන ස්ථානයට අනුව වීදුරු දාරය දිලිසීම)
  document.addEventListener("pointermove", (e) => {
    document.querySelectorAll(".slot, .panel").forEach((card) => {
      if (card.hidden || card.offsetParent === null) return;
      const rect = card.getBoundingClientRect();
      card.style.setProperty("--glow-x", `${(e.clientX - rect.left).toFixed(1)}px`);
      card.style.setProperty("--glow-y", `${(e.clientY - rect.top).toFixed(1)}px`);
    });
  }, { passive: true });

  // 2. Sliding Pill Tab Indicator (MP4 / MP3 ටැබ් අතර සුමටව ලිස්සා යාම)
  function updateTabGliders() {
    document.querySelectorAll(".tabs").forEach((tabsEl) => {
      if (tabsEl.offsetParent === null) return;

      let glider = tabsEl.querySelector(".tab-glider");
      if (!glider) {
        glider = document.createElement("span");
        glider.className = "tab-glider";
        glider.setAttribute("aria-hidden", "true");
        tabsEl.prepend(glider);
        tabsEl.classList.add("has-glider");
      }

      const activeTab = tabsEl.querySelector('.tab[aria-selected="true"]');
      if (activeTab) {
        glider.style.width = `${activeTab.offsetWidth}px`;
        glider.style.transform = `translateX(${activeTab.offsetLeft}px)`;
      }
    });
  }

  // 3. Input Box Paste Light-Sweep (Paste කළ විට ආලෝක ධාරාවක් ගමන් කිරීම)
  function triggerPasteSweep() {
    const slot = document.querySelector(".slot");
    if (!slot) return;
    slot.classList.remove("paste-flash");
    void slot.offsetWidth; // Reflow trigger
    slot.classList.add("paste-flash");
  }

  const slotEl = document.querySelector(".slot");
  if (slotEl) {
    slotEl.addEventListener("paste", triggerPasteSweep);
    slotEl.querySelectorAll('button:not([type="submit"])').forEach((btn) => {
      btn.addEventListener("click", triggerPasteSweep);
    });
  }

  // Tab මාරු වීම් සහ Screen size වෙනස් වීම් නිරීක්ෂණය කිරීම
  const motionObserver = new MutationObserver(() => {
    updateTabGliders();
  });

  motionObserver.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["aria-selected", "hidden"]
  });

  window.addEventListener("resize", updateTabGliders, { passive: true });
  updateTabGliders();
})();