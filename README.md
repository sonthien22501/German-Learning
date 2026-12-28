# DeutschCompanion

Local-first German study companion (A1.1–B2.2) with trilingual DE/EN/VI annotations, unlimited anti-repeat exercises, pronunciation coaching, and a game-aware native macOS menu-bar daemon.

## Architecture

- **`backend/`** — Python 3.13 + FastAPI + SQLite (`uv`), served at `http://127.0.0.1:8765`. Provides REST API, German `[der/die/das]` tagger, SM-2 exercise engine, exams, macOS `say -v Anna` TTS, and static frontend serving when built.
- **`frontend/`** — Vite + React 19 + TypeScript + Tailwind CSS v4. Supports full studio view and compact popup mode (`/?mode=popup`).
- **`macos-daemon/`** — Native Swift 6 menu-bar & background daemon (`DeutschCompanionCore` + `DeutschCompanionDaemon`). Shows rotating `[der/die/das]` vocabulary in the menu bar and optional click-through corner HUD pill, stays quiet during games and non-browser fullscreen apps, and triggers micro-practice popups after games, screen unlocks, or 20-minute browser sessions.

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

## Verification Commands

```bash
# Backend
cd backend && uv run pytest -q --tb=short --no-header

# Frontend
cd frontend && npx --no-install vitest run && npm run build

# macOS Daemon
cd macos-daemon && swift test && swift build -c release
```

> **Note:** On Macs with Command Line Tools only (without full Xcode), `TriggerAndGameTests.swift` uses Swift 6's native `Testing` framework (`import Testing`) instead of `XCTest`.
