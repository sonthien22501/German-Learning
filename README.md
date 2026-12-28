# DeutschCompanion

Local-first German study companion (A1.1–B2.2) with trilingual DE/EN/VI annotations, unlimited anti-repeat exercises, pronunciation coaching, and a game-aware native macOS menu-bar daemon.

## Architecture

- **`backend/`** — Python 3.13 + FastAPI + SQLite (`uv`), served at `http://127.0.0.1:8765`. Provides REST API, German `[der/die/das]` tagger, SM-2 exercise engine, exams, macOS `say -v Anna` TTS, and static frontend serving when built.
- **`frontend/`** — Vite + React 19 + TypeScript + Tailwind CSS v4. Supports full studio view and compact popup mode (`/?mode=popup`).
- **`macos-daemon/`** — Native Swift 6 menu-bar & background daemon (`DeutschCompanionCore` + `DeutschCompanionDaemon`). Shows rotating `[der/die/das]` vocabulary in the menu bar and optional click-through corner HUD pill, stays quiet during games and non-browser fullscreen apps, and triggers micro-practice popups after games, screen unlocks, or 20-minute browser sessions.
- **`extension/`** — Brave / Chromium Manifest V3 YouTube extension (`extension/dist/`). Overlays 3-language parallel subtitles (DE with `[der/die/das]` noun badges & grammar highlights, VI, EN) in an isolated Shadow DOM container with click-to-inspect word popovers, Anna TTS playback, and 1-click Save to Study Deck.

## Quick Start (Foreground Dev)

```bash
./scripts/start-dev.sh
```

Starts the backend at `http://127.0.0.1:8765`, opens the studio UI in Brave (or your default browser), and launches the Swift daemon in the foreground.

## Auto-Start with macOS `launchd`

Generate and validate plists without touching `~/Library/LaunchAgents/`:

```bash
./macos-daemon/scripts/install-launchd.sh --dry-run /tmp/dc-plists
```

Build frontend + Swift release binary and install/start both `KeepAlive` LaunchAgents:

```bash
./macos-daemon/scripts/install-launchd.sh
```

Unload and remove both LaunchAgents:

```bash
./macos-daemon/scripts/uninstall-launchd.sh
```

Logs are written to `/tmp/deutschcompanion-engine.{out,err}.log` and `/tmp/deutschcompanion-daemon.{out,err}.log`.

## Load Brave YouTube Extension

```bash
cd extension && npm install && npm run build
```

1. Open `brave://extensions` in Brave and enable **Developer mode**.
2. Click **Load unpacked** and select `extension/dist/`.
3. Open any German YouTube video with the Local Brain running (`http://127.0.0.1:8765`). Shortcuts: `Alt+D` toggle overlay, `Alt+A` toggle all `[der/die/das]` badges, `Alt+←` replay current cue.

## Ingest Local Textbooks (Zero-Skip Ledger)

Place your local German textbook PDFs (`A1.1.pdf`–`B1.2.pdf`, `Grammatikaktiv.pdf`) inside `./German/` (gitignored), then scan and ingest pages via the **Textbooks** tab in the Web Studio UI or via CLI:

```bash
# Scan all PDFs into the zero-skip page ledger and verify 0 page gaps
cd backend && uv run python -m app.cli_ingest --scan --verify

# Ingest all remaining pages offline (macOS Vision de-DE OCR; add --use-gemini for Gemini Vision)
cd backend && uv run python -m app.cli_ingest --book all --all --verify --strict-complete
```

## Verification Commands

```bash
# Backend
cd backend && uv run pytest -q --tb=short --no-header

# Frontend
cd frontend && npx --no-install vitest run && npm run build

# Brave Extension
cd extension && npx --no-install vitest run && npm run build

# macOS Daemon
cd macos-daemon && swift test && swift build -c release
```

> **Note:** On Macs with Command Line Tools only (without full Xcode), `TriggerAndGameTests.swift` uses Swift 6's native `Testing` framework (`import Testing`) instead of `XCTest`.
