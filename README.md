# Fetchly: a YouTube video and audio downloader

A small web app that runs on your own computer. Paste a YouTube link, see the video's details, and save it as an **MP4** (1080p, 720p, 480p, 360p) or an **MP3** (320 or 128 kbps).

Built with **Node.js + Express** and **yt-dlp** on the server, and **HTML, Tailwind CSS and vanilla JavaScript** in the browser. Made for learning and testing.

![Downlink in light and dark mode](docs/screenshot.png)

## Features

- Paste button, automatic start when you paste a link, and a <kbd>/</kbd> shortcut to jump to the link box
- Instant link checks with clear messages (playlist, channel, other site, incomplete link…)
- Video card with thumbnail, title, channel, duration, views and upload date
- MP4 and MP3 tabs with a size estimate for every quality, and live progress (speed and time left) per download
- Downloads run on the server in a queue, keep going if you look up another video, and can be cancelled
- If a cached download link has expired, the app fetches a fresh one and retries once by itself
- Light and dark mode (follows your system until you choose), works on phones and desktops
- Demo mode with sample data, so you can try the interface before installing anything else

## Requirements

| What | Why | How you get it |
| --- | --- | --- |
| [Node.js](https://nodejs.org) **22 or newer** | Runs the server. yt-dlp also uses it to solve YouTube's JavaScript challenges. | Install the LTS version from nodejs.org |
| [yt-dlp](https://github.com/yt-dlp/yt-dlp) | Reads video details and downloads the streams | `npm run setup` downloads it for you |
| [ffmpeg](https://ffmpeg.org) | Joins HD video with its audio and converts audio to MP3 | Installed automatically by `npm install` |

Check your Node version with `node --version`.

## Quick start

```bash
# 1. Open a terminal in the project folder
cd downlink-yt-downloader

# 2. Install packages (this also downloads ffmpeg, about 80 MB)
npm install

# 3. Download yt-dlp into ./bin and check everything is ready
npm run setup

# 4. Start the app
npm start
```

Then open **http://localhost:3000**. Press <kbd>Ctrl</kbd>+<kbd>C</kbd> in the terminal to stop the server.

Downloaded files go wherever your browser saves downloads (usually your Downloads folder).

## Hybrid Deployment (Vercel + Render)

The frontend is served as static files from Vercel. The Express API, `yt-dlp`, and `ffmpeg` run in the Docker container on Render. The `build:vercel` step copies the shared URL validator into the static output; it does not deploy the Express server as a Vercel Function.

1. **Deploy the API on Render.** Push this project to a GitHub repository yourself, then create a Render **Web Service** from that repository. Select the Docker runtime and the repository-root `Dockerfile`. Set the health check path to `/api/health`. Configure these environment variables in Render:

   | Key | Value |
   | --- | --- |
   | `NODE_ENV` | `production` |
   | `HOST` | `0.0.0.0` |
   | `ALLOWED_ORIGIN` | `https://fetchly.vercel.app,https://*.vercel.app,http://localhost:3000` |
   | `YT_DLP_COOKIES_BASE64` | Optional Base64-encoded Netscape `cookies.txt` (see below) |

   Render supplies `PORT`; the container listens on it. After deployment, copy the service URL, for example `https://fetchly-api.onrender.com`.

2. **Point the frontend at the API.** In `public/js/config.js`, set `PRODUCTION_API_URL` to the exact Render service URL (no trailing slash). Local `localhost` and `127.0.0.1` automatically use relative API paths; other hostnames use this production URL.

3. **Deploy the frontend on Vercel.** Import the same GitHub repository as a Vercel project. Use the repository root, select the **Other** framework preset, and leave the build and output settings to `vercel.json` (`npm run build:vercel`, output directory `public`). The output contains only the static frontend; no backend routes are deployed to Vercel.

4. **Verify the connection.** Visit `https://<your-render-service>.onrender.com/api/health` and confirm it returns HTTP 200 with `"status":"ok"`, then open the Vercel URL and try a YouTube link. If you use a custom Vercel domain, add its exact origin to Render's `ALLOWED_ORIGIN`. Preview subdomains are allowed by the `https://*.vercel.app` entry.

To supply cookies to the cloud backend, encode a local Netscape-format cookie file and set the result as a Render secret; for example, in PowerShell:

```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes(".\cookies.txt"))
```

Never commit the cookie file or encoded value. The backend writes it to `/tmp/cookies.txt` at startup and removes it on graceful shutdown. Cookies expire and should only be used for videos you are authorized to access.

**Operational limits:** CORS controls browser access; it is not authentication. The API is public, so use only trusted origins and monitor usage. Job state is in memory and temporary files are local to one container: run a single backend instance, and expect active jobs/files to be lost when Render restarts or redeploys it. Horizontal scaling requires shared job state and object storage.

### Try it without YouTube first

```bash
npm install
npm run demo
```

Demo mode uses a stand-in for yt-dlp: any video link shows a sample video, and downloads are 6-second test clips. These video IDs trigger specific cases:

| Link | What happens |
| --- | --- |
| `youtu.be/lowResVideo` | The video has no 1080p version |
| `youtu.be/dlFailVideo` | The download fails (HTTP 403), retries once, then shows an error |
| `youtu.be/privateVid1` | "This video is private." |
| `youtu.be/ageRestrict` | Age-restricted video message |
| `youtu.be/unavailable` | Removed video message |

### Other ways to install yt-dlp or ffmpeg

`npm run setup` is the simplest option, but the app also finds yt-dlp and ffmpeg if they're already installed on your system:

| | yt-dlp | ffmpeg |
| --- | --- | --- |
| Windows | `winget install yt-dlp.yt-dlp` | `winget install Gyan.FFmpeg` |
| macOS | `brew install yt-dlp` | `brew install ffmpeg` |
| Debian / Ubuntu | `pip install -U "yt-dlp[default]"` | `sudo apt install ffmpeg` |
| Any (Python 3.10+) | `pip install -U "yt-dlp[default]"` | |

The app looks for yt-dlp in this order: `YTDLP_PATH` in `.env`, then `./bin`, then your PATH, then the Python module. For ffmpeg: `FFMPEG_PATH`, then your PATH, then the bundled `ffmpeg-static` package.

[Deno](https://deno.com) is optional. If it's installed, yt-dlp prefers it over Node.js for YouTube's challenges.

## Keeping it working

YouTube changes often, and yt-dlp releases fixes quickly. **If downloads start failing, run `npm run setup` again**. It only downloads yt-dlp when a newer release is out, and checks the file against the release's SHA-256 checksums. (On Windows, stop the server first.)

## Folder structure

```
downlink-yt-downloader/
├── package.json             Scripts and dependencies
├── .env.example             Optional settings (copy to .env)
├── server/
│   ├── index.js             Starts the server and prints a status summary
│   ├── app.js               Express app: security headers, API, static files
│   ├── config.js            Reads settings from .env
│   ├── routes/api.js        /api/health, /api/info, /api/downloads…
│   ├── services/
│   │   ├── ytdlp.js         Builds and runs yt-dlp commands
│   │   ├── formats.js       Picks streams for each quality, estimates file sizes
│   │   ├── jobs.js          Download queue, progress tracking, temp file cleanup
│   │   ├── info-cache.js    Reuses video details for a few minutes
│   │   └── tools.js         Finds yt-dlp, ffmpeg and a JavaScript runtime
│   └── lib/                 Error messages, file names, child processes, HTTP helpers
├── shared/youtube-url.js    Link checking, used by both the browser and the server
├── public/                  The web page, served as-is
│   ├── index.html
│   ├── css/styles.css       Built Tailwind CSS (already included)
│   ├── js/                  app.js (interface), api.js (server calls), format.js, theme-init.js
│   ├── fonts/               Archivo variable font (SIL Open Font License)
│   └── img/                 Demo thumbnail
├── src/styles.css           Tailwind source: colours, type and components
├── scripts/setup.js         Downloads or updates yt-dlp in ./bin
├── demo/                    Demo mode: stand-in yt-dlp, sample details and clips
├── test/                    Automated tests (node:test)
└── bin/                     yt-dlp, created by "npm run setup"
```

## npm scripts

| Command | What it does |
| --- | --- |
| `npm start` | Starts the app on http://localhost:3000 |
| `npm run dev` | Same, restarting when server files change |
| `npm run demo` | Starts in demo mode (no YouTube, no yt-dlp needed) |
| `npm run setup` | Installs or updates yt-dlp and reports what the app will use |
| `npm test` | Runs the tests (offline, uses demo mode) |
| `npm run build:css` | Rebuilds `public/css/styles.css` from `src/styles.css` |
| `npm run watch:css` | Rebuilds the CSS whenever you edit HTML, JS or `src/styles.css` |

## Settings

Copy `.env.example` to `.env` and uncomment what you want to change. Restart the server afterwards.

| Setting | Default | Meaning |
| --- | --- | --- |
| `HOST` | `127.0.0.1` locally; `0.0.0.0` in production | Address the server listens on |
| `PORT` | `3000` | Port to listen on |
| `ALLOWED_ORIGIN` | | Comma-separated browser origins; `https://*.vercel.app` allows Vercel previews |
| `DEMO` | `false` | Start in demo mode |
| `YTDLP_PATH` / `FFMPEG_PATH` | | Use a specific yt-dlp or ffmpeg program |
| `YTDLP_COOKIES_FROM_BROWSER` | | Browser to read YouTube cookies from, e.g. `firefox` (see below) |
| `YTDLP_COOKIES_FILE` | | A Netscape-format `cookies.txt` file |
| `YT_DLP_COOKIES_BASE64` | | Base64-encoded Netscape cookies for cloud deployment; keep secret |
| `YTDLP_REMOTE_COMPONENTS` | | `ejs:github` lets yt-dlp fetch its challenge solver from GitHub |
| `TMP_DIR` | system temp folder | Where files are prepared before your browser saves them |
| `MAX_CONCURRENT_DOWNLOADS` | `2` | Downloads that run at once; the rest wait in line |
| `FILE_TTL_MINUTES` | `30` | How long a finished file stays available for "Download again" |
| `INFO_CACHE_MINUTES` | `20` | How long video details are reused |
| `INFO_TIMEOUT_SECONDS` | `90` | How long to wait for video details |
| `MAX_DURATION_MINUTES` | `0` | Longest video allowed (`0` = no limit) |
| `RATE_LIMIT_PER_MINUTE` | `40` | Lookups and downloads per minute per visitor |

## How it works

1. **Checking the link.** The browser checks the link as you paste it (`shared/youtube-url.js`), and the server checks it again. Every link is reduced to its 11-character video ID and rebuilt as `https://www.youtube.com/watch?v=ID`, so only real YouTube video URLs ever reach yt-dlp.
2. **Getting details.** `GET /api/info` runs `yt-dlp --dump-single-json` and caches the result. `formats.js` picks the streams for each quality (H.264 video with AAC audio first, for the widest compatibility) and estimates each file's size from the stream sizes YouTube reports. Sizes marked "≈" are estimates from the bitrate.
3. **Downloading.** `POST /api/downloads` creates a job. Jobs wait in a queue, then yt-dlp downloads the chosen streams into a private temp folder, using the cached details so it can start immediately. ffmpeg merges video and audio into an MP4, or converts the audio to MP3 with the title, channel and cover art. If the cached links have expired, the job fetches fresh details and retries once.
4. **Progress.** The page follows each job over Server-Sent Events (`/api/downloads/:id/events`). yt-dlp's progress output is parsed into a percentage, speed and time left.
5. **Saving.** When the file is ready, the browser downloads it from `/api/downloads/:id/file` with a clean file name such as `My video (1080p).mp4`. Finished files are deleted after `FILE_TTL_MINUTES`, and unfinished jobs are stopped if the page that started them is closed.

**Safety measures:** local development listens only on your own computer by default; production binds to `0.0.0.0` so the container platform can reach it. yt-dlp runs without a shell and with `--ignore-config`; links can't add options to the command; downloads stay inside their temp folder; file names are cleaned of characters that are unsafe on Windows, macOS or Linux (while keeping Sinhala, Tamil and emoji intact); and the page is served with a strict Content Security Policy when served by the backend.

**About MP3 quality:** YouTube streams audio at roughly 128 to 160 kbps. Converting to 320 kbps keeps conversion loss to a minimum, but can't add detail that isn't in the original. The audio tab shows the source bitrate for each video.

## API

All responses are JSON. Errors look like `{ "error": { "code": "PRIVATE_VIDEO", "message": "This video is private.", "detail": "…" } }`.

| Method and path | Description |
| --- | --- |
| `GET /api/health` | Server status: yt-dlp, ffmpeg and JavaScript runtime versions, queue counts, limits. Add `?refresh` to look for the tools again |
| `GET /api/info?url=LINK` | Video details and download options |
| `POST /api/downloads` | Start a download. Body: `{ "url": "…", "type": "video", "quality": "1080" }`. `type` is `video` or `audio`; `quality` is `1080`, `720`, `480`, `360` for video or `320`, `128` for audio. Returns `202` with a job, or `200` with an identical job that already finished |
| `GET /api/downloads/:id` | Current job state |
| `GET /api/downloads/:id/events` | Server-Sent Events stream: an `update` event with the job state on every change |
| `GET /api/downloads/:id/file` | The finished file |
| `DELETE /api/downloads/:id` | Cancel a download |

A job looks like this:

```json
{
  "id": "job-3f9c2a1b7d4e8f60",
  "videoId": "aqz-KE-bpKQ",
  "type": "video",
  "quality": "1080",
  "status": "running",
  "stage": "downloading",
  "message": "Downloading video",
  "percent": 42.5,
  "downloadedBytes": 98566144,
  "totalBytes": 235728675,
  "speed": 5242880,
  "eta": 26,
  "fileName": "Big Buck Bunny (1080p).mp4",
  "fileSize": null,
  "fileUrl": null,
  "eventsUrl": "/api/downloads/job-3f9c2a1b7d4e8f60/events",
  "error": null
}
```

`status` is one of `queued`, `running`, `done`, `error` or `cancelled`. While ffmpeg is working, `percent` is `null` and `message` says what's happening ("Merging video and audio", "Converting to MP3"…).

## Troubleshooting

**"yt-dlp isn't installed"**: run `npm run setup`, then restart the server.

**HTTP 403, "Requested format is not available", or qualities missing**: update yt-dlp with `npm run setup`. If formats are still missing after updating, add `YTDLP_REMOTE_COMPONENTS=ejs:github` to `.env` so yt-dlp can download its latest YouTube challenge solver.

**"Confirm you're not a bot"**: YouTube is limiting your network. Wait a while (30 minutes or more), update yt-dlp, and try again. If it keeps happening, see the next section.

**Only 360p works and MP3 is turned off**: ffmpeg is missing. Run `npm install` again, or install ffmpeg with one of the commands above, then restart.

**"Port 3000 is already in use"**: another program is using the port. Add `PORT=3001` to `.env`.

**Updating yt-dlp on Windows says the file is in use**: stop the server with <kbd>Ctrl</kbd>+<kbd>C</kbd>, run `npm run setup`, then start it again.

**Using the app from your phone**: set `HOST=0.0.0.0` in `.env`, restart, and open one of the "Network" addresses the server prints, on the same Wi-Fi. There's no login, so only do this on a network you trust. Browsers only allow the Paste button on `localhost` or HTTPS pages, so on your phone, long-press the link box and choose Paste instead.

**Behind a proxy**: `npm run setup` uses the `HTTPS_PROXY` setting for its download. yt-dlp also follows `HTTPS_PROXY`.

### Sign-in and cookies

Age-restricted and members-only videos, and frequent bot checks, need yt-dlp to use your YouTube sign-in through cookies.

The most reliable way is a `cookies.txt` file. Follow [yt-dlp's guide to exporting YouTube cookies](https://github.com/yt-dlp/yt-dlp/wiki/Extractors#exporting-youtube-cookies) (sign in from a private window, export the cookies, close the window), save the file in the project folder, and add this to `.env`:

```bash
YTDLP_COOKIES_FILE=./cookies.txt
```

A quicker alternative is `YTDLP_COOKIES_FROM_BROWSER=firefox`, which reads the cookies of a browser you're signed in to. Firefox works best for this; on Windows, reading Chrome or Edge cookies often fails while they're open.

Treat `cookies.txt` like a password: anyone who has it can use your account. YouTube can also temporarily or permanently ban accounts used for heavy downloading, so keep the volume low or use a separate account.

## Changing the design

The page uses Tailwind CSS v4. Colours, the font and component styles live in `src/styles.css`, and utility classes are in `public/index.html`. After changing either, rebuild the CSS:

```bash
npm run watch:css     # rebuilds on every save, or run "npm run build:css" once
```

The built `public/css/styles.css` is included, so you only need this when you change the design.

## Legal note

This project is for personal and educational use. Only download videos you own, that are licensed for reuse (for example under Creative Commons), or that you have permission to save. Downloading other content may break YouTube's Terms of Service and copyright law where you live. yt-dlp and ffmpeg are separate projects with their own licenses (Unlicense and LGPL/GPL); the Archivo font is licensed under the SIL Open Font License.
