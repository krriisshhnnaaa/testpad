# Testpad Client

A **clean-room Electron desktop assessment client for Windows** (`testpad-client`) modeling the core architecture and workflows of `testpad.exe`, without copying proprietary source code, branding assets, credentials, or native monitoring binaries.

For a full architectural breakdown and IPC surface reference, see [documentation.md](documentation.md).

---

## Download for Windows (`.exe`)

Prebuilt Windows x64 executables are published automatically via GitHub Actions on each release tag:

| Build | Download | Notes |
| --- | --- | --- |
| **Installer (Recommended)** | [Testpad-Client-Setup-1.0.0.exe](https://github.com/krriisshhnnaaa/testpad/releases/latest/download/Testpad-Client-Setup-1.0.0.exe) | NSIS installer with Start Menu & desktop shortcuts |
| **Portable** | [Testpad-Client-Portable-1.0.0.exe](https://github.com/krriisshhnnaaa/testpad/releases/latest/download/Testpad-Client-Portable-1.0.0.exe) | Run directly without installing |

Browse all versions on the [Releases page](https://github.com/krriisshhnnaaa/testpad/releases).

> **Note on Windows SmartScreen:** Release binaries are currently unsigned. On first launch, Windows SmartScreen may show an *"Unknown publisher"* warning — choose **More info → Run anyway** only if you trust the build (or build it yourself from source below).

---

## Features

- **Launcher Window**: Accepts an exam or invite URL, checks connected displays, and provides a camera pre-check before starting.
- **Invite Validation**: Validates URL format, enforces HTTPS (HTTP allowed for `localhost`/`127.0.0.1` only), respects an optional `ALLOWED_EXAM_HOSTS` allowlist, and supports `/invite/` → `/validateToken/` validation.
- **Fullscreen Exam Window**: Loads the remote assessment web app with optional kiosk mode and `setContentProtection(true)`. Falls back to a local retry screen if page loading fails.
- **Segmented Camera & Audio Recording**: Uses Chromium `getUserMedia` + `MediaRecorder` in the preload script and streams recording chunks to the main process (`userData/recordings/<quizId>/<userId>/`).
- **SQLite-Backed Upload Queue**: Stores pending recording metadata in `uploads.sqlite` and retries multipart uploads to a configurable presigned URL endpoint.
- **Hardened Electron Setup**: Runs all windows with `nodeIntegration: false`, `contextIsolation: true`, and `sandbox: true`, plus Electron fuses enabled in `electron-builder.yml`.
- **Multi-Monitor Detection**: Uses Electron's built-in `screen` and `desktopCapturer` APIs instead of external native helper executables.

---

## Quick Start (Local Development)

Requires **Node.js 18+** (Node 20 recommended) on Windows, macOS, or Linux with Electron runtime support.

```bash
git clone https://github.com/krriisshhnnaaa/testpad.git
cd testpad
cp .env.example .env
npm install
npm run check   # Syntax-check all JS files in src/
npm start       # Launch Electron app
```

For verbose Electron logging during development:

```bash
npm run dev
```

---

## Configuration (`.env`)

Copy `.env.example` to `.env` to customize behavior:

| Variable | Default | Description |
| --- | --- | --- |
| `ALLOWED_EXAM_HOSTS` | `localhost,127.0.0.1` | Comma-separated host allowlist (leave empty to allow any HTTPS host) |
| `UPLOAD_PRESIGN_URL` | *(empty)* | Endpoint returning `{ url, fields }` for multipart uploads |
| `STATIC_UPLOAD_BASE_URL` | *(empty)* | Optional base URL for static image uploads |
| `REMOTE_CONFIG_URL` | *(empty)* | Optional remote configuration endpoint |
| `UPDATE_FEED_URL` | *(empty)* | Optional generic `electron-updater` feed URL |
| `EXAM_KIOSK_MODE` | `false` | Enables kiosk, frameless, always-on-top fullscreen enforcement |
| `EXAM_CONTENT_PROTECTION` | `true` | Calls `win.setContentProtection(true)` on the exam window |
| `EXAM_ALLOW_DEVTOOLS` | `false` | Enables Chromium DevTools in app windows |
| `UPLOAD_POLL_INTERVAL_MS` | `15000` | Polling interval for the SQLite upload queue |
| `UPLOAD_MAX_RETRIES` | `5` | Maximum upload retry attempts per segment |
| `UPLOAD_SEGMENT_WAIT_SECONDS` | `120` | Grace period before a queued segment uploads automatically |

---

## Building Windows `.exe` Files

### Locally (on Windows)

```bash
npm run build:win            # Builds Setup + Portable .exe in dist/
npm run build:win:portable   # Builds Portable .exe only in dist/
```

Outputs are written to `dist/`:
- `Testpad-Client-Setup-<version>.exe`
- `Testpad-Client-Portable-<version>.exe`

### Via GitHub Actions

The workflow at [`.github/workflows/build-win.yml`](.github/workflows/build-win.yml) builds both Windows x64 executables on `windows-latest`:

- **Manual build:** Open the **Actions** tab → **Build Windows Release** → **Run workflow** to generate downloadable artifacts.
- **Release build:** Push a version tag matching `v*` (for example, `git tag v1.0.0 && git push origin v1.0.0`) to automatically attach the `.exe` files to a GitHub Release.

---

## Project Structure

```text
testpad/
├── .github/workflows/build-win.yml   # Automated Windows .exe build & release
├── electron-builder.yml              # Packaging targets, artifacts, and Electron fuses
├── package.json                      # Dependencies & npm scripts
├── .env.example                      # Environment variable template
├── documentation.md                  # Architecture, workflows & IPC reference
└── src/
    ├── main/                         # Electron main process (windows, IPC, SQLite, uploads)
    ├── preload/                      # Sandboxed contextBridge APIs & MediaRecorder controller
    └── renderer/                     # Launcher UI and load-failure retry screen
```

---

## Limitations

- Does **not** include an offline IDE, code editor, or compiler (those live in the remote assessment web app).
- Does **not** ship proprietary Windows native hooks, overlay/screenshot inspection helpers, or VM detection binaries.
- Does **not** embed credentials, signing certificates, or production backend endpoints.

## License

[MIT](package.json)
