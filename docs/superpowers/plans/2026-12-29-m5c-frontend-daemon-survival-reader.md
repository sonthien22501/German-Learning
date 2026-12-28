# Plan M5C: Frontend Zero-Bug Fixes, Survival & Daily Life Hub, and Native macOS Daemon Hardening

Complexity: Medium
Worker Engine: gemini-helium-high
Base SHA: e69c3ad2880f8f945b4825a98fc4492bce315201

## Goal
Fix every `frontend/` and `macos-daemon/` bug found in the full-repo `ponytail-audit` (findings #1, #2, #3, #4, #10, #11, #12, #13, #14, #16, #19) AND upgrade the Web Studio & Popup for an A0→B2 learner (English + Vietnamese):
1. **Frontend Bug Fixes**:
   - `PopupMode.tsx` (#2, #4): Hide articles (`hideArticles`) before answering `article_gender`/`grammar_cloze`, hide `prompt_de` before answering `trilingual_translate`, disable `"Check answer"` once `result !== null`, and increment `completedCount` ONLY when `res.correct === true`. Handle server-rejected `/api/daemon/snooze` (`accepted === false`) honestly.
   - `App.tsx` (#14): Fetch `getStats()` even when `isPopup === true` so `PopupMode` practices the user's real `active_stage` (not hardcoded `A1.1`), while allowing stage selector / URL `?stage=` override.
   - `ExamCenter.tsx` (#3): Render clickable word chips (`q.options`) with click-to-append and Backspace/Clear chip controls for `sentence_order` questions in exams so Mock Exams and Limit Tests are 100% solvable!
   - `PracticeArena.tsx` (#13): Disable `"Check answer"` once `result !== null` (preventing double-submit SM-2 inflation) and call `submitExercise()` once when `speaking_repeat` returns a `SpeakingLab` result (`score >= 60` -> correct answer submission) so speaking exercises count toward daily stats and mastery!
   - `SpeakingLab.tsx`, `GermanAnnotatedText.tsx`, `LearnStudio.tsx` (#10, #11, #16):
     - Add shared `playGermanTts(text, rate)` helper (`frontend/src/utils/tts.ts`) that plays `/api/tts` WAV and automatically falls back to `window.speechSynthesis` (`de-DE`) if `/api/tts` fails or backend is offline — zero silent failures!
     - In `SpeakingLab.tsx`, reset `userBlob`, `userAudioUrl`, and `spokenText` whenever `targetText` changes; derive uploaded filename extension from `userBlob.type` (`audio/mp4` -> `recording.mp4`, `audio/ogg` -> `recording.ogg`, default `recording.webm`); and if backend returns `503` (no offline Whisper/Gemini ASR configured), offer instant browser Web Speech API (` webkitSpeechRecognition` / `SpeechRecognition` `de-DE`) live transcript capture or clear guidance instead of a fake `0%` score!
     - In `GermanAnnotatedText.tsx`, keep lookup cache key case-sensitive (`word.trim()`, preserving `Essen` vs `essen`).
2. **Daily Survival & Real-World Reader/Pronunciation Quick Mode (Inside `LearnStudio` / `KnowledgeHub`)**:
   - Add a **Real-Life Reader & Email/Message Decoder** panel inside `LearnStudio.tsx` (or a clean sub-mode toggle inside `LearnStudio`: `"Guided Lesson"` | `"Daily Survival & Email Reader"`):
     - Pre-loaded interactive real-world German scenarios for A0→B2 learners (Supermarket checkout dialogue, Landlord/Office Email, Sick-leave `Krankmeldung` message, `Behördenbrief` with `Frist`/`Bescheid`, B1/B2 Job Interview email) PLUS a **"Paste any German email, message, or text"** box!
     - Clicking **"Analyze & Read"** calls `POST /api/annotate` so every noun gets `[der/die/das]` color badges, every word is clickable for EN + VI lookup & instant German pronunciation (`playGermanTts` at 1.0x or 0.8x slow), and **1-click Save to Deck** works on any word in an email or WhatsApp message!
3. **macOS Daemon Hardening (`macos-daemon/`)**:
   - **End-to-End Snooze Sync (#1)**: Decode `snoozed_until` (optional ISO-8601 string) in `TickerItem` (`BackendClient.swift`). In `AppDelegate.swift`, whenever `refreshTicker()` receives a future `snoozed_until` date, parse it with `ISO8601DateFormatter` and call `engine.applySnooze(until: date)` (and if the popup is open and snooze just became active, auto-hide the popup!).
   - **Multi-Monitor Fullscreen & Wake Debounce (#12)**:
     - In `AppDelegate.swift` (`isAppFullscreen`), check whether the window fills *any* screen in `NSScreen.screens` (matching intersection/origin & size against each `screen.frame`), not just `NSScreen.main`.
     - Debounce `handleUnlockEvent()` (ignore duplicate wake/unlock notifications within 8 seconds) AND in `PopupWindow.show()`, if `panel.isVisible` is already `true`, bring to front WITHOUT calling `loadPopup()` so an in-progress answer is never wiped!
   - **Distraction Browser Awareness + Safe `say` CLI Guard (#19)**:
     - In `AppDelegate.swift` (`speakGerman`), pass `"--"` before `trimmed` (`["-v", "Anna", "-r", String(rate), "--", trimmed]`) with fallback to `["-r", String(rate), "--", trimmed]` if Anna exits non-zero.

## Mandatory Rules
- **STRICT BOUNDARY: Touch ONLY files inside `frontend/` and `macos-daemon/`!** Do NOT touch `backend/` or `extension/`.
- Follow `frontend-design` (Operate mode) and `karpathy-guidelines`:
  - Keep navigation on a single compact line (do NOT add extra top-level tabs that overflow mobile/desktop nav — integrate `"Survival & Email Reader"` cleanly as a segmented mode switch inside `LearnStudio.tsx`!).
  - Strict theme contrast (`>= 4.5:1` in both Light and Dark modes using project CSS variables `var(--bg)`, `var(--surface)`, `var(--text)`, `var(--muted)`, `var(--border)` — zero split-brain raw Tailwind gray text collisions that fail `ui_audit.py`!).
  - Zero decorative chips/eyebrows, zero emoji icons (use `lucide-react` SVGs only), `>= 44px` or clean accessible buttons with `whitespace-nowrap`/`shrink-0` on action buttons.
- Run tests & static UI audits silently:
  - `cd frontend && CI=true GIT_TERMINAL_PROMPT=0 npx --no-install vitest run < /dev/null`
  - `cd frontend && CI=true GIT_TERMINAL_PROMPT=0 npx --no-install -p typescript tsc --noEmit --pretty false < /dev/null && npm run build`
  - `python3 ~/.gemini/skills/ui-ux-pro-max/scripts/ui_audit.py frontend/src`
  - `~/.gemini/skills/impeccable/scripts/impeccable detect frontend/src`
  - `cd frontend && npx --no-install prettier --write src/`
  - `cd macos-daemon && CI=true GIT_TERMINAL_PROMPT=0 swift test < /dev/null && swift build -c release`
- **DO NOT run `git commit`** — leave `frontend/` and `macos-daemon/` clean, formatted, and passing for Lead integration.

## Review Focus (Top 5 Edge Cases to Verify in Tests)
1. `PopupMode` hides `[der/die/das]` badges before answering `article_gender`, disables `"Check answer"` after submitting, and does NOT increment `completedCount` on a wrong answer.
2. `ExamCenter` renders clickable word chips on `sentence_order` questions and submits the assembled sentence properly.
3. `LearnStudio`'s `"Survival & Email Reader"` mode annotates pasted German emails/messages via `/api/annotate` and plays audio with `speechSynthesis` fallback when `/api/tts` fails.
4. `macos-daemon` parses `snoozed_until` from `/api/daemon/ticker` and updates `TriggerEngine.applySnooze(until:)`, suppressing popups until expiry.
5. `ui_audit.py frontend/src` passes with `0` violations and `swift test` passes 100%.
