# Testpad Desktop Client — Architecture & Documentation

This repository contains a **clean-room Electron desktop client for Windows** (`testpad-client`) modeling the core architecture and workflows observed during static analysis of `testpad.exe` (v`1.2.113`, Electron `38.8.6` / Chromium `140.0.7339.249`), without copying proprietary source code, branding assets, credentials, or native monitoring binaries.

---

## 1. How the Original Testpad Works

### Client vs. Server Split

`testpad.exe` is **not** a standalone IDE or offline compiler. It is a thin **Electron desktop wrapper** that splits responsibilities between the remote web platform and the local machine:

- **Remote / Server-Side (loaded via `window.loadURL(link)`)**:
  - Exam UI, questions, timers, and submission flow
  - The code editor / IDE frontend bundle
  - Code compilation, test-case execution, and grading
  - Session configuration, Jitsi/WebRTC proctoring parameters, and remote actions
- **Local Desktop Client (`testpad.exe` + `resources/extra/`)**:
  - Launcher window validating invite links (`/invite/` → `/validateToken/`)
  - Fullscreen exam `BrowserWindow` with `setContentProtection(true)`
  - `window.api` IPC bridge exposed to the web page
  - Local camera/audio capture (`getUserMedia` + `MediaRecorder`), segmented disk recording, and retry-based uploads backed by a SQLite `Uploads` queue
  - Screen enumeration (`desktopCapturer.getSources({ types: ['screen'] })`), auto-updates (`electron-updater` generic feed), and local environment probes via helper executables

### High-Level Architecture

```mermaid
flowchart LR
  subgraph Launcher["Launcher Window (Local HTML)"]
    L1["Invite / Exam URL input"]
    L2["Display & Camera pre-check"]
  end

  subgraph Exam["Exam Window (BrowserWindow)"]
    E1["Remote Web App & Code Editor"]
    E2["Preload: window.api + MediaRecorder"]
  end

  subgraph Main["Electron Main Process"]
    M1["IPC Handlers"]
    M2["RecordingWriter (fs streams)"]
    M3["SQLite Uploads Queue"]
    M4["Upload Service (retry + presign)"]
    M5["DisplayMonitor (Electron screen API)"]
  end

  subgraph Cloud["Remote Services"]
    C1["Assessment / Exam Server (HTTPS)"]
    C2["Presigned Upload Endpoint"]
    C3["Live Video / Jitsi (config only)"]
  end

  L1 -->|"validateInviteLink / startQuiz"| M1
  L2 -->|"getDisplays"| M5
  M1 -->|"loadURL(examUrl)"| E1
  E1 -->|"HTTPS"| C1
  E1 <-->|"Jitsi config via IPC"| C3
  E2 -->|"chunks via IPC"| M2
  M2 -->|"file path"| M3
  M3 --> M4
  M4 -->|"GET presign + POST multipart"| C2
```

---

## 2. Core Workflows

### A. Startup & Window Lifecycle
1. Acquires a single-instance lock (`app.requestSingleInstanceLock()`).
2. Initializes the local SQLite database (`uploads.sqlite`) and `recordings/` directory under Electron's `userData` path.
3. Registers IPC handlers and starts the background upload queue poller.
4. Starts display topology monitoring via Electron's `screen` events (`display-added`, `display-removed`, `display-metrics-changed`).
5. Opens the **Launcher Window** (`testLinkWindow.js`) displaying `src/renderer/index.html`.
6. Optionally checks for updates using `electron-updater` when packaged and `UPDATE_FEED_URL` is configured.

### B. Invite Validation & Exam Launch
1. The user enters an exam URL or invite link in the launcher UI.
2. `validateInviteLink` checks URL syntax, protocol (`https:`, or `http:` for `localhost`/`127.0.0.1` only), and optional `ALLOWED_EXAM_HOSTS` allowlist.
3. If the URL path contains `/invite/`, the client transforms `/invite/` → `/validateToken/` and fetches validation JSON from the server.
4. `startQuiz` creates the **Exam Window** (`testWindow.js`), applies `setContentProtection(true)` and optional kiosk/fullscreen enforcement, loads the remote exam URL, and destroys the launcher window once ready.
5. If loading fails (`did-fail-load`), the window falls back to `src/renderer/retry.html` with a **Retry** action (`_retry-page-load`).

### C. Camera, Audio & Segmented Recording Pipeline
In the original Testpad client, camera capture runs in the preload script using Chromium media APIs (`navigator.mediaDevices.getUserMedia` + `MediaRecorder`), writing `.mp4` segments with `MultiFileWriter`/`FileWriter`, registering each segment via `_getUploadId`, and triggering uploads via `_uploadFile`. In the original build, `fluent-ffmpeg` timestamping was stubbed out (`ffmpeg-disabled.js`).

In this clean-room recreation, the same pipeline is implemented with sandbox isolation:
1. **`window.api.recorder.start(options)`** (in `src/preload/testWindow.js`) requests **video + audio** via `getUserMedia`, falling back gracefully to **video-only** if audio fails.
2. It picks a supported `MediaRecorder` MIME type (preferring `video/mp4` when available, otherwise `video/webm`).
3. For each segment, the preload opens a file stream in the **main process** via `_recording-open`, which sanitizes `quizId`/`userId`, creates a recording file under `userData/recordings/<quizId>/<userId>/`, and inserts a pending row into the SQLite `Uploads` table with a `max_wait` deadline.
4. As `ondataavailable` fires (default every 10s), chunks are sent over `_recording-write` directly to the main-process write stream.
5. Every `maxSegmentSec` (default 60s), the segment rotates: `_recording-close` flushes the stream, clears `max_wait`, and triggers immediate upload processing.
6. A 5-second health check monitors `track.readyState` and emits `cameraDisconnected` to the main process if the camera drops.

### D. SQLite Upload Queue
The `Uploads` table mirrors the original migration schema (`001-create-upload-db.js`):

| Column | Type | Purpose |
| --- | --- | --- |
| `id` | `INTEGER PK AUTOINCREMENT` | Upload record identifier |
| `quizId` | `TEXT NOT NULL` | Assessment session ID |
| `userId` | `TEXT NOT NULL` | Candidate/user ID |
| `data` | `TEXT NOT NULL` | JSON metadata (`path`, `attempts`, `lastError`, `uploadedAt`) |
| `uploaded` | `INTEGER NOT NULL` | `0` pending, `1` uploaded, `2` failed |
| `max_wait` | `INTEGER` (epoch ms) | Earliest automatic upload time (`NULL` = upload immediately) |
| `createdAt` | `INTEGER` (epoch ms) | Record creation timestamp |
| `updatedAt` | `INTEGER` (epoch ms) | Last update timestamp |

The background poller (`src/main/upload/uploader.js`) periodically picks ready records, calls `UPLOAD_PRESIGN_URL` with `quizId`, `userId`, and `filename`, then uploads the file via multipart `POST` with exponential-backoff retries (`UPLOAD_MAX_RETRIES`). If `UPLOAD_PRESIGN_URL` is unset, segments remain buffered locally in SQLite.

---

## 3. IPC Surface Reference

| Channel | Pattern | Window | Purpose |
| --- | --- | --- | --- |
| `_app-version` | `sendSync` | Both | Returns Electron app version |
| `_appPath` | `sendSync` | Both | Returns app directory path |
| `get-app-packed` | `sendSync` | Launcher | Reports `app.isPackaged` |
| `_quizURL` | `sendSync` | Exam | Returns active exam URL |
| `_quizId` / `_userId` | `sendSync` | Exam | Gets or sets current session IDs |
| `_quiz-status` | `sendSync` | Exam | Gets or sets session status string |
| `_change-closeable-state` | `send` | Exam | Locks/unlocks window close |
| `_close` | `send` | Both | Unlocks and closes active window |
| `_zoom-event` | `send` | Exam | Adjusts zoom factor (`0.5`–`2.0`) |
| `_jitsi-constants` / `_set-jitsi-constants` | `sendSync` | Exam | Stores/reads live proctoring config |
| `_listDevices` | `invoke` | Both | Lists screen sources via `desktopCapturer` |
| `_getDisplays` | `invoke` | Both | Returns connected monitor topology |
| `validateInviteLink` | `invoke` | Launcher | Validates URL & `/validateToken/` response |
| `startQuiz` | `invoke` | Launcher | Opens exam window & closes launcher |
| `_open-url` | `send` | Exam | Navigates active window (validated) |
| `_retry-page-load` | `send` | Exam | Reloads last failed exam URL |
| `_getRecordingPath` | `sendSync` | Exam | Returns sanitized session recording dir |
| `_recording-open` / `_recording-write` / `_recording-close` | `invoke` | Exam | Streams recording chunks to main process |
| `_uploadFile` | `send` | Exam | Marks upload record ready immediately |
| `_upload-all-files` | `invoke` | Exam | Force-uploads all pending session files |
| `cameraDisconnected` | `send` | Exam | Logs camera track loss event |
| `display-changed` | main → renderer | Both | Pushes updated display topology |
| `window-blur` | main → renderer | Exam | Notifies remote page of focus loss |

---

## 4. Original Binary Summary (`resources/extra/` & Hardening)

Static analysis of the original `testpad.exe` installation observed six Windows helper executables under `resources/extra/`:

- `core.exe` — signed (`CODEQUOTIENT PRIVATE LIMITED`); window enumeration & `WinVerifyTrust` checks.
- `core_lib.exe` — signed; window/overlay inspection, display affinity, GDI+/D3D11 capture, and certificate/catalog checks.
- `core_lib2.exe` — signed; Windows hook (`SetWindowsHookExW`) helper with `bcrypt` encryption.
- `monitorDetect.exe` — unsigned; display monitor enumeration via `EnumDisplayMonitors`.
- `sysprobe.exe` — signed; TCP connection, Windows service, token/SID, version, and certificate inspection.
- `license/build/license-win32-x64.exe` — signed; VM detection utility built from `extra/license/src/vm-detect.cpp` (C++20, `vmaware.hpp`, OpenSSL).

### Key Differences & Security Improvements in This Recreation

| Area | Original `testpad.exe` | This Recreation |
| --- | --- | --- |
| `BrowserWindow` isolation | `nodeIntegration: true` (and `contextIsolation: false` on two utility windows) | `nodeIntegration: false`, `contextIsolation: true`, `sandbox: true` on all windows |
| Filesystem access | `fs` writes directly from preload | Strictly in main process (`recordingWriter.js`) with path sanitization |
| Source maps & build artifacts | `.js.map` with full `sourcesContent` and helper C++ source shipped in `app.asar` | Excluded in `electron-builder.yml` (`!src/**/*.map`, `!**/*.jsc`) |
| Electron fuses | `EnableNodeCliInspectArguments` enabled; ASAR integrity & `OnlyLoadAppFromAsar` disabled | Hardened in `electron-builder.yml` (`runAsNode: false`, `enableNodeCliInspectArguments: false`, `enableEmbeddedAsarIntegrityValidation: true`, `onlyLoadAppFromAsar: true`) |
| Navigation & CSP | Remote links opened directly | Strict `ALLOWED_EXAM_HOSTS` / HTTPS validation, popup denial, local CSP |
| Native helper EXEs | 6 external Windows executables (incl. hooks & VM detector) | Omitted; uses Electron's built-in `screen` & `desktopCapturer` APIs |
| Secrets / endpoints | Hardcoded production origins & key-handling constants | Environment-driven via `.env` (see `.env.example`) |

---

## 5. Project Layout

```text
testpad/
├── package.json
├── electron-builder.yml
├── .env.example
├── .gitignore
├── documentation.md
└── src/
    ├── main/
    │   ├── index.js                  # App bootstrap, single-instance lock, updater
    │   ├── config.js                 # Environment-driven configuration
    │   ├── state.js                  # Shared session state
    │   ├── screens/
    │   │   ├── testLinkWindow.js     # Launcher BrowserWindow
    │   │   └── testWindow.js         # Fullscreen/kiosk exam BrowserWindow
    │   ├── handler/
    │   │   └── ipc.js                # Main-process IPC handlers
    │   ├── upload/
    │   │   ├── db.js                 # SQLite Uploads table & queries
    │   │   ├── recordingWriter.js    # Sandboxed main-process chunk writer
    │   │   └── uploader.js           # Retry-based presigned URL uploader
    │   ├── monitor/
    │   │   └── displayMonitor.js     # Multi-monitor watcher (Electron screen API)
    │   └── util/
    │       ├── logger.js             # electron-log configuration
    │       └── urlValidator.js       # URL protocol & host allowlist validator
    ├── preload/
    │   ├── testLinkWindow.js         # Sandboxed launcher contextBridge API
    │   └── testWindow.js             # Sandboxed exam API + MediaRecorder controller
    └── renderer/
        ├── index.html                # Launcher UI
        ├── styles.css                # Launcher & retry styles
        ├── renderer.js               # Launcher logic, camera & display pre-check
        ├── retry.html                # Load-failure fallback screen
        └── retry.js                  # Retry screen controller
```

---

## 6. Setup, Development & Windows Build

> Run these commands on Windows (or a machine with Node.js 18+ and Electron build prerequisites).

```bash
cd testpad
cp .env.example .env
npm install
npm run check          # Verify JavaScript syntax across src/
npm start              # Run locally in Electron
```

### Packaging for Windows

```bash
npm run build:win            # Builds NSIS installer (.exe) and portable (.exe) in dist/
npm run build:win:portable   # Builds portable Windows x64 executable only
```

### Configuration (`.env`)

| Variable | Default | Description |
| --- | --- | --- |
| `ALLOWED_EXAM_HOSTS` | `localhost,127.0.0.1` | Comma-separated host allowlist (empty = any HTTPS host) |
| `UPLOAD_PRESIGN_URL` | *(empty)* | Endpoint returning `{ url, fields }` for multipart uploads |
| `STATIC_UPLOAD_BASE_URL` | *(empty)* | Optional base URL for static image uploads |
| `REMOTE_CONFIG_URL` | *(empty)* | Optional remote configuration endpoint |
| `UPDATE_FEED_URL` | *(empty)* | Optional generic `electron-updater` feed URL |
| `EXAM_KIOSK_MODE` | `false` | Enables kiosk, frameless, always-on-top fullscreen enforcement |
| `EXAM_CONTENT_PROTECTION` | `true` | Calls `win.setContentProtection(true)` |
| `EXAM_ALLOW_DEVTOOLS` | `false` | Enables Chromium DevTools in windows |
| `UPLOAD_POLL_INTERVAL_MS` | `15000` | Interval for polling SQLite upload queue |
| `UPLOAD_MAX_RETRIES` | `5` | Maximum upload retry attempts per segment |
| `UPLOAD_SEGMENT_WAIT_SECONDS` | `120` | Grace window before queued segment uploads automatically |

---

## 7. Known Limitations

- Does not include a built-in IDE, code editor, or compiler (matching the original client, where those live in the remote web application).
- Does not reproduce proprietary native Windows hooks (`SetWindowsHookExW`), overlay/screenshot inspection (`core_lib.exe`), or VM detection (`license-win32-x64.exe`).
- Windows installer packaging (`electron-builder`) and runtime media/SQLite testing were not executed from this WSL2 Linux environment because Electron binaries and Windows native rebuilds are not installed in this folder.
- Code signing certificate configuration is left to the builder's own signing pipeline.
