# Plan M6C: Extension & macOS Daemon Full UX Sweep (Audit Findings #3, #4, #5, #11, #12, #13, #16, #17, #20)

Complexity: Medium
Worker Engine: gemini-helium-high
Base SHA: 8fd2878

## Goal
Fix EVERY single `extension/` and `macos-daemon/` UX, shortcut, quiz-spoiler, and focus bug uncovered in `.git/ponytail/audit-ux-8fd2878.md` strictly inside `extension/` and `macos-daemon/` (NO edits outside those two dirs, NO `git commit`):

### Part 1: Extension (`extension/`)
1. **Fix Floating `"DE"` Text-Selection Pill Self-Destruction (#3)**:
   - In `extension/src/reader/webReaderController.ts`:
     - Add `pill.addEventListener("mousedown", (e) => { e.preventDefault(); e.stopPropagation(); });` so clicking `"DE"` does NOT collapse `window.getSelection()`.
     - In `onMouseUp(e)`, return immediately if `this.hostEl && (e.target === this.hostEl || e.composedPath?.().includes(this.hostEl))` so clicks inside our own Shadow DOM never destroy the pill before `click` fires!
2. **Fix DistractionGate & YouTube Study Mode Quiz Answer Leaks (#4)**:
   - In `extension/src/types.ts` (`HabitQuizCard`): add optional `prompt_de?: string`, `explanation_en?: string`, `explanation_vi?: string`.
   - In `extension/src/background/serviceWorker.ts` (`normalizeQuizCards`): preserve `prompt_de`, `explanation_en`, `explanation_vi` from backend `/api/habit/quiz`.
   - In `extension/src/distraction/distractionGate.ts` (`renderModal`):
     - Render `card.prompt_de` (the `"___"` masked sentence) when present!
     - Hide the tested answer until `this.feedback?.ok`:
       - If `card.prompt_type === "chunk_mc"`: hide `card.lemma` header and unmasked `card.example_de` until answered (show `card.prompt` + `card.prompt_de`!).
       - If `card.prompt_type === "article_mc"`: keep `card.article` hidden until answered.
       - If `card.prompt_type === "meaning_mc"`: show `article + lemma` and `prompt`, never reveal `en`/`vi` until answered.
   - In `extension/src/overlay/SubtitleOverlay.ts` (`buildStudyModeElement`):
     - When `this.studyQuizOpen` is true (`"Test Me"` clicked), hide the tested field (`article` on `article_mc`, `lemma`/`example_de` on `chunk_mc`, or `en`/`vi` on `meaning_mc`), AND render `card.prompt` + `card.prompt_de` directly above the 4 choice buttons!
3. **Fix Offline Study Card Save HTTP 422 (#5)**:
   - In `extension/src/data/survivalPack.ts` (`buildOfflineQuizCards`): omit `stage_code: "A1-B1"` (set `stage_code: undefined`) so `POST /api/vocab/save` uses the backend's active unlocked stage instead of failing with HTTP 422!
4. **Fix macOS Option Shortcuts, `Alt+ArrowLeft` Browser Back, and Word-Inspector Auto-Resume (#11)**:
   - In `extension/src/content/youtubeController.ts` (`onKeyDown`):
     - Match `e.code` (`"KeyD"`, `"KeyA"`, `"KeyP"`, `"ArrowLeft"`) instead of `e.key.toLowerCase()` so macOS Option (`∂`, `å`, `π`) works!
     - For `Alt+ArrowLeft`, ALWAYS call `e.preventDefault()` when `this.settings.enabled` on a YouTube video page so it never triggers browser Back navigation!
   - In `handleTokenInspect`: track `this.isInspectingWord = true`; only update `this.pausedByExtension` on the FIRST open (`if (!this.isInspectingWord)`), so clicking word B while word A's inspector is open does NOT overwrite `pausedByExtension = false`! Reset `this.isInspectingWord = false` in `onInspectorClose`.
   - When `this.settings.enabled` becomes `false` in `applySettings`, call `this.overlay?.closeInspector()` and reset `this.isInspectingWord = false` / `this.pausedByExtension = false`.
5. **Fix DistractionGate Key Leakage & `triggerNow()` Concurrency Race (#13)**:
   - In `extension/src/distraction/distractionGate.ts`:
     - Add a `private triggering = false;` guard in `triggerNow()` (early return if `this.triggering || this.hostEl !== null`).
     - While the modal is mounted, register a capture-phase `keydown` and `keyup` listener on `this.deps.win` that stops propagation for non-modifier keys (like `Space`, `KeyK`, `KeyF`, `ArrowLeft/Right`, `KeyM`) so YouTube behind the gate cannot unpause or seek while the user interacts with the quiz! Remove listeners cleanly in `closeModal()`.
6. **Fix Stuck `"Translating..."`, Stale Offline Pill, and Frozen Live Captions (#16)**:
   - In `extension/src/content/youtubeController.ts`:
     - Call `this.overlay?.setOffline(false)` at the start of `handleNavigate`.
     - If progressive enrichment aborts/fails, downgrade any remaining `translation_source === "pending"` cues to `"translation_unavailable"` and re-sync active cue so `"Translating to German..."` never stays stuck forever.
     - In `startLiveObserver`: when `liveText` becomes empty (`""`), clear `this.lastLiveText = ""` and call `this.overlay?.renderCue(null)` so captions clear during silence and repeated phrases still register!
7. **Fix Popup Manual Quiz Feedback & Dynamic Studio Port Exclusion (#17)**:
   - In `extension/src/popup/popup.ts`: when `chrome.tabs.sendMessage` hits `chrome.runtime.lastError` (e.g. `chrome://` or Study Studio tab), display a clear inline status note (`"Open any regular website or YouTube tab to run a quick quiz."`) instead of failing silently.
   - In `extension/src/content/contentScript.ts`: check `isLocalStudioHost(location, settings.backendUrl)` by comparing against the configured `settings.backendUrl` hostname+port (plus default `8765`) instead of hardcoding only `"8765"`.

### Part 2: macOS Swift Daemon (`macos-daemon/`)
1. **Instant Popup Hide on Snooze via `WKScriptMessageHandler` (#12a)**:
   - In `macos-daemon/Sources/DeutschCompanionDaemon/PopupWindow.swift`:
     - Add `WKScriptMessageHandler` for message name `"dcSnooze"` (`webConfig.userContentController.add(self, name: "dcSnooze")`) with a callback `var onSnoozeReceived: ((Date?) -> Void)?`.
     - When JS posts `{ snoozed_until }`, parse the ISO-8601 date, invoke `onSnoozeReceived?(date)`, and immediately `hide()` the popup!
   - In `AppDelegate.swift`: wire `popupWindow.onSnoozeReceived` to call `engine.applySnooze(until:)` immediately (while keeping the 60s ticker poll sync as a backup).
2. **Respect `gamingQuietMode`, Respect `activateApp` Focus Guard, Preserve Offline Status, and Update `CornerHUD` on Display Changes (#12b, #12c, #12d, #20b)**:
   - In `AppDelegate.swift`:
     - Pass effective fullscreen/game state gated by `gamingQuietMode` (when `gamingQuietMode` is `false`, don't treat non-game fullscreen apps as blocking; AND in `GameDetector.swift`, exclude common IDE/meeting/productivity bundle IDs like VS Code `com.microsoft.VSCode`, Xcode `com.apple.dt.Xcode`, Terminal/iTerm/Ghostty, Zoom `us.zoom.xos`, Slack, Discord, Antigravity from fullscreen game detection so exiting fullscreen in a work app never triggers `"Post-Game Warmup"`!).
     - In `PopupWindow.swift` (`show(reason:activateApp:)`): only call `NSApp.activate(ignoringOtherApps: true)` when `activateApp == true` (manual menu-bar click or user click via `FocusablePopupPanel.mouseDown`), so automated background popups appear cleanly without hijacking keystrokes mid-sentence — and the moment the user clicks the popup window, `FocusablePopupPanel.mouseDown` activates the app and focuses `WKWebView` so typing works 100%!
     - In `AppDelegate.swift`: track `private var backendOnline = true` so `pollFrontmostApp()` preserves `"Status: Backend offline"` when the backend is unreachable instead of overwriting it every 5s.
   - In `CornerHUDWindow.swift`: observe `NSApplication.didChangeScreenParametersNotification` and reposition the HUD pill cleanly when displays change.

## Verification (Strict RED -> GREEN TDD)
- Add unit tests in `extension/tests/` (`webReaderController.test.ts`, `distractionGate.test.ts`, `subtitleOverlay.test.ts`, `youtubeController.test.ts`, `popup.test.ts`) and `macos-daemon/Tests/DeutschCompanionCoreTests/TriggerAndGameTests.swift`.
- Run:
  - `cd extension && CI=true GIT_TERMINAL_PROMPT=0 npx --no-install vitest run < /dev/null && npx --no-install -p typescript tsc --noEmit --pretty false && npm run build && npx --no-install prettier --write src/ tests/`
  - `cd macos-daemon && rm -rf .build/out && CI=true GIT_TERMINAL_PROMPT=0 swift test < /dev/null && swift build -c release`
- **STRICT BOUNDARY**: Touch ONLY files inside `extension/` and `macos-daemon/` and do NOT run `git commit`.
