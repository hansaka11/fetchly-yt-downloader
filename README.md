# Fetchly - YouTube Video & Audio Downloader

A modern, fast web app to fetch YouTube video details and save them as **MP4** (1080p, 720p, 480p, 360p) or **MP3** (320 or 128 kbps).

Built with **Node.js + Express**, **yt-dlp**, and **ffmpeg** on the backend, and **HTML, Tailwind CSS, and vanilla JavaScript** featuring an interactive multi-color Aurora Glassmorphism UI on the frontend.

![Fetchly Preview](docs/screenshot.png)

## Features

- **Aurora & Glass UI**: A soft colour-bar aurora behind frosted glass panels. On desktop the aurora drifts slowly, a glow follows your cursor, and panel edges light up where your pointer is.
- **Motion That Answers You**: A one-time page-load sequence; the logo arrow "fetches" while a video loads; the thumbnail tunes in like an old TV; download options cascade in; tabs slide in the direction you move; a colour-bar progress strip; a flash and a drawn tick when a download finishes, a glitch when one fails, and a shake for an invalid link; a circular reveal when you switch themes; toasts you can swipe or tap away (they wait while you hover). All of it respects the system's Reduce Motion setting.
- **Made for Phones**: 44px touch targets, full-width tabs, safe-area padding for notched phones, the keyboard's Go key submits and the keyboard closes afterwards, the browser bar colour follows the theme, and nothing animates in the background, so it's light on battery.
- **Smart Link Handling**: One-click Paste button, automatic lookup upon pasting a valid link, and a <kbd>/</kbd> keyboard shortcut to jump to the link box.
- **Instant Validation**: Clear messages for invalid links, playlists, channels, or unsupported URLs.
- **Rich Video Card**: Displays thumbnail, title, channel link, duration, views, and upload date.
- **MP4 & MP3 Downloads**: Size estimates for every quality with live per-download progress (percentage, speed, and ETA).
- **Queued Background Jobs**: Downloads run in a server-side queue, continue even if you search for another video, and can be cancelled at any time.
- **Auto-Retry on Expired Streams**: Automatically fetches a fresh stream URL and retries once if a cached YouTube link expires.
- **Theme Support**: Smoothly animated Dark and Light mode toggle (follows system preference by default).
- **Demo Mode**: Includes sample data and test clips to preview the interface without downloading from YouTube.

## Requirements

| What | Why | How you get it |
| --- | --- | --- |
| [Node.js](https://nodejs.org) **22 or newer** | Runs the server and solves YouTube's JavaScript challenges for yt-dlp | Install the LTS version from nodejs.org |
| [yt-dlp](https://github.com/yt-dlp/yt-dlp) | Fetches video metadata and downloads streams | `npm run setup` downloads it automatically |
| [ffmpeg](https://ffmpeg.org) | Merges HD video + audio into MP4 and converts audio to MP3 | Installed automatically via `npm install` (`ffmpeg-static`) or system package |

Check your Node version with `node --version`.

## Quick Start (Local Development)

```bash
# 1. Open a terminal in the project folder
cd fetchly-yt-downloader

# 2. Install packages
npm install

# 3. Download yt-dlp into ./bin and verify tools
npm run setup

# 4. Start the server
npm start
```

Open **http://localhost:3000** in your browser. Press <kbd>Ctrl</kbd>+<kbd>C</kbd> in the terminal to stop the server.

## Hybrid Cloud Deployment (Vercel + SnapDeploy / Docker)

Fetchly is configured for a split hybrid architecture where the static UI is served globally from **Vercel**, while the Node.js + `yt-dlp` + `ffmpeg` backend runs inside a **Docker** container on **SnapDeploy** (or Render / Koyeb / any Docker host).

### 1. Deploy the Docker Backend (SnapDeploy)

1. Push this repository (`fetchly-yt-downloader`) to GitHub.
2. Sign in to [SnapDeploy](https://snapdeploy.dev) with GitHub and create a **New Container** pointing to your repository (it automatically detects the root `Dockerfile`).
3. Expose container port **`3000`** and configure the following **Environment Variables**:

   | Key | Value |
   | --- | --- |
   | `NODE_ENV` | `production` |
   | `HOST` | `0.0.0.0` |
   | `PORT` | `3000` |
   | `ALLOWED_ORIGIN` | `https://fetchly-yt-downloader.vercel.app,https://*.vercel.app,http://localhost:3000` (optional: leave it out to allow any site) |
   | `YT_DLP_COOKIES_BASE64` | Base64-encoded Netscape `cookies.txt` (required on cloud IPs to bypass YouTube bot checks) |

4. Deploy the container and copy your public HTTPS backend URL (e.g., `https://fetchly-yt-downloader-fc530.containers.snapdeploy.app`).
5. Verify the backend by opening `https://<your-backend-url>/api/health` in your browser and confirming it returns `{"status":"ok", ...}`.

> **Reverse Proxy & CORS Note:** `server/app.js` enables `app.set('trust proxy', 1)` so rate limiting works accurately behind cloud reverse proxies without false `429 Too Many Requests` errors, and sets `Access-Control-Expose-Headers: Content-Disposition` so cross-origin downloads preserve proper filenames.

### 2. Connect the Frontend to the Backend

Open `public/js/config.js` and update `PRODUCTION_API_URL` with your exact backend HTTPS URL (without a trailing slash):

```javascript
const PRODUCTION_API_URL = "https://fetchly-yt-downloader-fc530.containers.snapdeploy.app";
```

When running on `localhost` or `127.0.0.1`, the app automatically uses relative API paths (`""`); on Vercel or any custom domain, it routes all requests to `PRODUCTION_API_URL`.

### 3. Deploy the Static Frontend (Vercel)

1. Import the GitHub repository into [Vercel](https://vercel.com).
2. Leave the build and output settings to `vercel.json` (`npm run build:vercel`, output directory `public`). Only static assets are deployed to Vercel.
3. Once deployed, if you set `ALLOWED_ORIGIN` on the backend, make sure your live Vercel domain (e.g., `https://fetchly-yt-downloader.vercel.app`) is in it.

### 4. Setting Up Cloud YouTube Cookies (`YT_DLP_COOKIES_BASE64`)

Cloud server IPs often trigger YouTube's *"Sign in to confirm you're not a bot"* check. To authenticate `yt-dlp` safely:

1. Open a Private/Incognito browser window and sign in to YouTube using a secondary Google account.
2. Export your cookies in Netscape format (`cookies.txt`) using an extension like **Get cookies.txt LOCALLY**, then close the private window.
3. Convert `cookies.txt` to a single-line Base64 string (e.g., in Windows PowerShell):
   ```powershell
   [Convert]::ToBase64String([IO.File]::ReadAllBytes("cookies.txt")) | Set-Clipboard
   ```
4. Paste the Base64 string into your backend's `YT_DLP_COOKIES_BASE64` environment variable and redeploy. Delete the local `cookies.txt` file afterward and **never commit it to GitHub**.

At startup, the backend decodes `YT_DLP_COOKIES_BASE64` to `/tmp/cookies.txt` and cleans it up on shutdown.

## Try Demo Mode First

```bash
npm install
npm run demo
```

Demo mode uses a mock `yt-dlp` runner so you can test the interface offline. Special test links:

| Link | Simulated Case |
| --- | --- |
| `youtu.be/lowResVideo` | Video without a 1080p stream |
| `youtu.be/dlFailVideo` | Simulated HTTP 403 failure with auto-retry |
| `youtu.be/privateVid1` | Private video error |
| `youtu.be/ageRestrict` | Age-restricted video error |
| `youtu.be/unavailable` | Removed/unavailable video error |

## Folder Structure

```
fetchly-yt-downloader/
├── Dockerfile               Container image (Node 22 + Python3 + ffmpeg + yt-dlp)
├── .dockerignore            Excludes local/dev files from Docker builds
├── vercel.json              Vercel static hosting & cache headers configuration
├── package.json             Scripts and dependencies
├── .env.example             Environment variable template
├── server/
│   ├── index.js             Entry point: starts HTTP server and logs tool status
│   ├── app.js               Express app: trust proxy, CORS, security headers, API
│   ├── config.js            Environment & runtime configuration
│   ├── routes/api.js        /api/health, /api/info, /api/downloads…
│   ├── services/
│   │   ├── ytdlp.js         Spawns yt-dlp and handles cookie flags
│   │   ├── formats.js       Selects best MP4/MP3 streams and estimates sizes
│   │   ├── jobs.js          In-memory download queue, SSE progress, file cleanup
│   │   ├── info-cache.js    Short-lived metadata cache
│   │   └── tools.js         Detects yt-dlp, ffmpeg, and JS runtime binaries
│   └── lib/                 Error normalization, filename sanitization, HTTP helpers
├── shared/youtube-url.js    Shared YouTube URL parser & validator
├── src/styles.css           Tailwind source for all styles and motion (build it into public/css)
├── public/                  Static frontend served by Vercel or Express
│   ├── index.html           Main UI with Fetchly SVG logo & Aurora backdrop
│   ├── favicon.svg          Vector Play+Download favicon (plus favicon-32.png and apple-touch-icon.png)
│   ├── og-image.jpg         Link preview image for WhatsApp, Facebook, X and others
│   ├── css/styles.css       Built, minified CSS (generated by npm run build:css)
│   ├── js/
│   │   ├── config.js        Environment-aware backend API URL selector
│   │   ├── app.js           UI state, download watchers, toasts
│   │   ├── motion.js        One-off animations: thumbnail tune-in, theme reveal, swipes, pointer glow
│   │   ├── api.js           Fetch & Server-Sent Events (SSE) API client
│   │   ├── format.js        Duration, file size, speed, and ETA formatters
│   │   └── theme-init.js    Prevents flash of wrong theme on load
│   ├── img/                 Demo-mode thumbnail
│   └── fonts/               Archivo variable font (SIL Open Font License)
├── scripts/
│   ├── setup.js             Downloads/updates yt-dlp binary locally
│   └── build-vercel.mjs     Prepares static files for Vercel deployment
├── docs/                    README screenshot and full-size logo
└── test/                    Automated tests (node:test)
```

## npm Scripts

| Command | Description |
| --- | --- |
| `npm start` | Starts the server on `http://localhost:3000` |
| `npm run dev` | Starts the server with auto-reload on file changes |
| `npm run demo` | Starts in demo mode with sample data |
| `npm run setup` | Downloads or updates local `yt-dlp` in `./bin` |
| `npm run build:css` | Builds `src/styles.css` into `public/css/styles.css` (minified) |
| `npm run watch:css` | Rebuilds the CSS every time you save `src/styles.css` |
| `npm run build:vercel` | Copies shared modules into `public/` for Vercel static deployment |
| `npm test` | Runs the automated test suite |

## Changing Styles or Scripts

- Edit styles in `src/styles.css`, then run `npm run build:css` (or keep `npm run watch:css` running). The build overwrites `public/css/styles.css`, so don't edit that file directly.
- Vercel keeps `/css`, `/js` and `/shared` files for an hour. After changing any of them, find and replace `?v=2` with `?v=3` (then 4, and so on) in `public/index.html` and `public/js/app.js`, so visitors get the new files straight away. `npm test` fails if one link was missed.
- To keep phones smooth, animate only `transform` and `opacity`, and put decorative effects inside the `(hover: hover) and (pointer: fine)` block in `src/styles.css`, so they run only with a mouse.

## Environment Settings

| Setting | Default | Description |
| --- | --- | --- |
| `HOST` | `127.0.0.1` (local) / `0.0.0.0` (prod) | Network interface to bind |
| `PORT` | `3000` | HTTP server port |
| `ALLOWED_ORIGIN` | any site | Comma-separated frontend origins allowed to call the API (supports `https://*.vercel.app`). Leave unset or use `*` to allow any site |
| `DEMO` | `false` | Enable demo mode |
| `YT_DLP_COOKIES_BASE64` | | Base64-encoded Netscape cookies for cloud deployments |
| `YTDLP_COOKIES_FILE` | | Path to a local `cookies.txt` file |
| `YTDLP_COOKIES_FROM_BROWSER` | | Read cookies directly from a local browser (e.g., `firefox`) |
| `YTDLP_PATH` / `FFMPEG_PATH` | | Custom binary paths for `yt-dlp` or `ffmpeg` |
| `MAX_CONCURRENT_DOWNLOADS` | `2` | Maximum simultaneous downloads |
| `FILE_TTL_MINUTES` | `30` | Minutes before completed files are deleted from temp storage |
| `INFO_CACHE_MINUTES` | `20` | Minutes to cache video metadata |
| `RATE_LIMIT_PER_MINUTE` | `40` | Max API requests per minute per client IP |

## Troubleshooting

- **"Can't reach the server" on Vercel**: Verify `PRODUCTION_API_URL` in `public/js/config.js` matches your running backend URL, and if `ALLOWED_ORIGIN` is set on the backend, confirm it includes your exact Vercel domain.
- **Old styles or scripts after a deploy**: Bump the `?v=` number as described in [Changing Styles or Scripts](#changing-styles-or-scripts).
- **"Confirm you're not a bot"**: YouTube is rate-limiting or blocking the server's IP. Refresh your `YT_DLP_COOKIES_BASE64` value using fresh cookies from a private browser session.
- **HTTP 429 (Too Many Requests)**: Ensure `app.set('trust proxy', 1)` is active in `server/app.js` when deploying behind a reverse proxy so all users don't share one rate-limit bucket.
- **Only 360p available / MP3 disabled**: `ffmpeg` was not found. Run `npm install` or ensure `ffmpeg` is installed in your Docker image.

## Legal Note

This project is intended for personal and educational use. Only download videos you own, have explicit permission to save, or that are licensed for reuse. Respect YouTube's Terms of Service and applicable copyright laws.
```