# Milestone 1.3: Native Swift macOS Daemon & LaunchAgents Implementation Plan

> **For agentic workers:** Use `auto-ship` (worker dispatch, default) or `executing-plans` (inline fallback).

**Goal:** Build the lightweight native Swift macOS menu-bar & background daemon (`macos-daemon/`) that rotates passive German words (`[der/die/das]` + VI + EN) in the menu bar and optional click-through corner HUD pill, stays completely quiet during fullscreen games, triggers automatic micro-exercise popups when a game ends / Mac unlocks / browser timer expires, and installs macOS `launchd` agents (`KeepAlive: true`) so both engine and daemon auto-start and auto-relaunch.
**Architecture:** Swift 6 Package with two targets: (1) `DeutschCompanionCore` (pure testable library for `GameDetector`, `TriggerEngine`, `DaemonConfig`, `BackendClient`) and (2) `DeutschCompanionDaemon` (AppKit + WebKit macOS executable with `NSStatusItem`, `NSPanel` click-through Corner HUD, `WKWebView` Popup Panel). Plus shell scripts (`install-launchd.sh` / `uninstall-launchd.sh`) managing `~/Library/LaunchAgents/`.
**Tech Stack:** Swift 6.4 (SwiftPM), AppKit, WebKit, Foundation, XCTest, `launchd` plists.
**Spec:** `docs/ARCHITECTURE.md`
**Base SHA:** `725ffa48e8bef0378bb3eab0d659a4db6a2adeb4`
**Complexity:** Medium
**Worker Engine:** gemini-helium-high

## Global Constraints
- Target macOS 13+ (`platforms: [.macOS(.v13)]` in `Package.swift`).
- Keep ALL business logic (`GameDetector`, `TriggerEngine`, `DaemonConfig`, `BackendClient`) inside `DeutschCompanionCore` with zero AppKit UI dependency so `swift test` runs fast and headlessly.
- Never install `launchd` agents during automated tests (scripts should support `--dry-run` for verification without touching the user's live `~/Library/LaunchAgents/` until the user chooses to install!).
- Wrap `swift test` / `swift build` via `/tmp/agy-cmd.log` (`CI=true GIT_TERMINAL_PROMPT=0 ... < /dev/null`).
- Follow `karpathy-guidelines` and strict RED-GREEN TDD.

## Review Focus
1. **Zero Game Interruptions**: While `isPlayingGame == true` (matched by known game bundle/process OR non-browser fullscreen window), `TriggerEngine` must NEVER emit `.showPopup` for timer or unlock events.
2. **Post-Game Cooldown Trigger**: Transitioning `isPlayingGame` from `true` → `false` must schedule/emit `.showPopup(reason: .postGame)` once the cooldown elapses (and NOT repeatedly spam popups while staying idle!).
3. **Browser/YouTube Timer Trigger**: Accumulating `browserTriggerSeconds` (default 1200s / 20m) in Brave/Safari/Chrome while not snoozed must emit `.showPopup(reason: .browserBreak)` and reset the accumulator.
4. **Snooze Enforcement**: While `now < snoozedUntil`, `TriggerEngine` must suppress automatic `.showPopup` triggers (while still allowing explicit manual "Practice Now" from the menu bar).
5. **Safe LaunchAgent Plists**: `install-launchd.sh --dry-run` must generate valid XML plists (validated with `plutil -lint`) containing `KeepAlive: true`, `RunAtLoad: true`, absolute paths to the repo's `uv` backend and release Swift binary, and `uninstall-launchd.sh` must cleanly unload and remove both agents.

---

### Task 1: SwiftPM Scaffold & `DeutschCompanionCore` (`DaemonConfig`, `GameDetector`, `TriggerEngine`, `BackendClient`)

**Files:**
- Create: `macos-daemon/Package.swift`
- Create: `macos-daemon/Sources/DeutschCompanionCore/DaemonConfig.swift`
- Create: `macos-daemon/Sources/DeutschCompanionCore/GameDetector.swift`
- Create: `macos-daemon/Sources/DeutschCompanionCore/TriggerEngine.swift`
- Create: `macos-daemon/Sources/DeutschCompanionCore/BackendClient.swift`
- Test: `macos-daemon/Tests/DeutschCompanionCoreTests/TriggerAndGameTests.swift`

**Interfaces:**
- Produces:
  - `AppSnapshot { bundleId: String, appName: String, isFullscreen: Bool }`
  - `GameDetector.isGameActive(_ snapshot: AppSnapshot) -> Bool`
  - `GameDetector.isBrowserActive(_ snapshot: AppSnapshot) -> Bool` (matches Brave `com.brave.Browser`, Safari `com.apple.Safari`, Chrome `com.google.Chrome`, Arc `company.thebrowser.Browser`)
  - `TriggerAction` enum: `.none`, `.showPopup(reason: TriggerReason)` (`postGame`, `screenUnlock`, `browserBreak`)
  - `TriggerEngine.tick(now: Date, snapshot: AppSnapshot) -> TriggerAction`
  - `TriggerEngine.handleScreenUnlock(now: Date, snapshot: AppSnapshot) -> TriggerAction`
  - `TriggerEngine.applySnooze(until: Date)`
  - `TickerWord: Codable` matching `GET /api/daemon/ticker` JSON (`vocab_id`, `article`, `lemma`, `plural`, `en`, `vi`, `stage`, `example_de`, `example_en`, `example_vi`) and formatted `menuBarTitle` (e.g. `[die] Tür · cửa`).

- [ ] **Step 1: Create `Package.swift` and write failing XCTest suite `TriggerAndGameTests.swift`** covering all 5 Review Focus cases:
  - Steam / League of Legends / Valorant / Roblox / Minecraft / fullscreen non-browser app detected as `isGameActive == true`, while Brave fullscreen (watching YouTube!) is detected as `isBrowserActive == true` and `isGameActive == false`!
  - While gaming, `tick` and `handleScreenUnlock` return `.none`.
  - Exiting game (`true` -> `false`) emits `.showPopup(reason: .postGame)` after cooldown (5s), and subsequent idle ticks return `.none` (no spam).
  - Spending `browserTriggerSeconds` in Brave emits `.showPopup(reason: .browserBreak)` and resets timer.
  - Snoozing suppresses automatic triggers until `snoozedUntil` expires.
  - `TickerWord` decodes exact backend JSON and formats `[die] Tür · cửa` cleanly.
- [ ] **Step 2: Verify RED** — Run `cd macos-daemon && CI=true GIT_TERMINAL_PROMPT=0 swift test < /dev/null > /tmp/agy-cmd.log 2>&1 && echo "✅ PASS" || tail -n 30 /tmp/agy-cmd.log` | Expected: FAIL
- [ ] **Step 3: Implement `DaemonConfig.swift`, `GameDetector.swift`, `TriggerEngine.swift`, `BackendClient.swift`**
- [ ] **Step 4: Verify GREEN** — Run `swift test` | Expected: PASS
- [ ] **Step 5: Commit** — `git add macos-daemon/ && GIT_EDITOR=true git commit -m "feat(macos): add Swift game detector, trigger engine, and backend client"`

---

### Task 2: Native AppKit Menu Bar, Click-Through Corner HUD & Floating `WKWebView` Popup

**Files:**
- Create: `macos-daemon/Sources/DeutschCompanionDaemon/main.swift`
- Create: `macos-daemon/Sources/DeutschCompanionDaemon/AppDelegate.swift`
- Create: `macos-daemon/Sources/DeutschCompanionDaemon/CornerHUDWindow.swift`
- Create: `macos-daemon/Sources/DeutschCompanionDaemon/PopupWindow.swift`

**Interfaces:**
- Consumes: `DeutschCompanionCore` (`DaemonConfig`, `GameDetector`, `TriggerEngine`, `BackendClient`)
- Produces: Native macOS executable `DeutschCompanionDaemon` (`NSApplication.shared.setActivationPolicy(.accessory)` so it lives cleanly in the menu bar without Dock clutter).

- [ ] **Step 1: Implement `CornerHUDWindow.swift`** — Borderless, floating, click-through (`ignoresMouseEvents = true`), non-activating `NSPanel` anchored bottom-right showing a clean translucent pill (`[der] Schlüssel · chìa khóa · key`) with German gender color accent; auto-hides if user disables HUD or during fullscreen games when quiet-HUD mode is active.
- [ ] **Step 2: Implement `PopupWindow.swift`** — Floating `NSPanel` (`480x620`) hosting a `WKWebView` pointing at `http://127.0.0.1:8765/?mode=popup` (with an offline fallback HTML banner if backend is restarting), plus a helper to open the full studio (`http://127.0.0.1:8765`) in Brave/default browser.
- [ ] **Step 3: Implement `AppDelegate.swift` and `main.swift`**
  - `NSStatusItem` rotating `TickerWord.menuBarTitle` every 60s via `BackendClient`.
  - 5-second background `Timer` polling `NSWorkspace.shared.frontmostApplication` + `CGWindowListCopyWindowInfo` fullscreen bounds → feeds `TriggerEngine.tick`.
  - Listens to `DistributedNotificationCenter.default()` for `com.apple.screenIsUnlocked` and `NSWorkspace.screensDidWakeNotification` → feeds `TriggerEngine.handleScreenUnlock`.
  - Menu items: *Practice Now (Popup)*, *Open Full Studio*, *Next Word*, *Toggle Corner HUD*, *Gaming Quiet Mode*, *Status*, *Quit (note: LaunchAgent will relaunch if installed)*.
- [ ] **Step 4: Verify Release Build & All Swift Tests PASS** — Run `cd macos-daemon && CI=true GIT_TERMINAL_PROMPT=0 swift test && swift build -c release < /dev/null > /tmp/agy-cmd.log 2>&1 && echo "✅ PASS" || tail -n 35 /tmp/agy-cmd.log` | Expected: PASS
- [ ] **Step 5: Commit** — `git add macos-daemon/Sources/DeutschCompanionDaemon/ && GIT_EDITOR=true git commit -m "feat(macos): add menu-bar ticker, click-through corner HUD, and WebView popup"`

---

### Task 3: One-Command Setup, `launchd` Auto-Relaunch Scripts & Root README

**Files:**
- Create: `macos-daemon/scripts/install-launchd.sh`
- Create: `macos-daemon/scripts/uninstall-launchd.sh`
- Create: `scripts/start-dev.sh`
- Create: `README.md`

**Interfaces:**
- Produces:
  - `install-launchd.sh` (supports `--dry-run <outdir>` to generate & `plutil -lint` both plists without installing, or default mode to build frontend + Swift release binary and install/load `com.deutschcompanion.engine.plist` + `com.deutschcompanion.daemon.plist` in `~/Library/LaunchAgents/`).
  - `uninstall-launchd.sh` (cleanly unloads and deletes both LaunchAgents).
  - `scripts/start-dev.sh` (starts backend + opens browser + runs daemon in foreground for quick testing).

- [ ] **Step 1: Write `install-launchd.sh`, `uninstall-launchd.sh`, `scripts/start-dev.sh`, and `README.md`**, `chmod +x` scripts.
- [ ] **Step 2: Verify Dry-Run Plist Generation & `plutil -lint`**
  - Run `macos-daemon/scripts/install-launchd.sh --dry-run /tmp/dc-plists && plutil -lint /tmp/dc-plists/com.deutschcompanion.engine.plist && plutil -lint /tmp/dc-plists/com.deutschcompanion.daemon.plist && rm -rf /tmp/dc-plists` | Expected: `OK` for both plists.
- [ ] **Step 3: Commit** — `git add macos-daemon/scripts scripts README.md && GIT_EDITOR=true git commit -m "feat(macos): add launchd auto-relaunch installer and quick-start scripts"`

## Worker Handoff
Return a `<200 word` summary: Status, Commit SHAs, Files Changed, `swift test` + `swift build -c release` + `plutil -lint` results.
