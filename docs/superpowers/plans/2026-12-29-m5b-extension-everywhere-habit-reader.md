# Plan M5B: Bulletproof Everywhere Browser Extension (YouTube Fixes + No-Subs Study Bar + Distraction Gate + Web/Email Reader)

Complexity: Medium
Worker Engine: gemini-helium-high
Base SHA: e69c3ad2880f8f945b4825a98fc4492bce315201

## Goal
Turn `extension/` from a YouTube-only caption overlay with edge-case bugs into a **zero-error, habit-forcing German learning companion across the browser**:
1. **Fix all 7 Extension Audit Bugs** (#6 Shorts & late-mount live observer, #7 native captions hidden when no usable subs + Home SPA exit, #8 overlapping/unsorted ASR cues dropping lines, #9 long-video 15s enrichment timeout & false offline pill, #10 browser `speechSynthesis` `de-DE` fallback when `/api/tts` is offline, #16 case-sensitive word lookup cache, #17 live-mode Replay, #18 `Extension context invalidated` crash guard).
2. **No-Subtitle YouTube Active Study Mode**: When a YouTube video has **NO subtitles/captions at all** (and live DOM caption check finds nothing after 3s), NEVER leave the user with a dead blank bar or hidden captions — switch the dock cleanly into a compact **No-Subs Active Study Bar** showing a rotating seen/survival German word card (from `/api/habit/quiz` or built-in offline survival pack) with 1-click **Listen (`de-DE`)**, **Quick Quiz**, and **Next Word** so watching uncaptioned videos still teaches German!
3. **Habit-Forcing Distraction Interrupter Gate**: When the user opens or scrolls distracting sites (`facebook.com`, `instagram.com`, `tiktok.com`, `reddit.com`, `x.com`, `twitter.com`, or bingeing `youtube.com/shorts/*` / mindless YouTube after configurable timer, default 10 min on YouTube or immediate/2-min grace on social media), pause media & display a crisp Shadow DOM **Quick German Check Gate** ("Pause 30s — review 2 words you've seen before scrolling!"). User answers 2 quick multiple-choice cards (with German audio pronunciation!) from `/api/habit/quiz` (with built-in offline survival fallback if backend is down!), posts `/api/habit/complete`, and unlocks a 15-minute distraction pass (stored in `chrome.storage.local`). Toggleable in extension popup (`distractionGateEnabled: true` by default, `distractionPassMinutes: 15`).
4. **Read Anything German Immersion (Emails, Messages, Articles)**: On non-YouTube pages (or when user clicks/selects text on articles, Gmail/Outlook webmail, Slack/Discord/WhatsApp Web, news, docs):
   - **Selection / Alt+Click Instant German Helper**: Selecting a German word/short phrase (or holding `Alt` and clicking any word) opens a lightweight Shadow DOM floating mini-card with **Listen (`de-DE` audio)**, `[der/die/das]` + EN + VI lookup (`/api/lookup` with offline fallback), and **Save to Deck**.
   - **Optional Subtle Reading Immersion (`readingImmersionEnabled: true` by default)**: On readable article/message pages (skipping inputs, `<textarea>`, `[contenteditable="true"]`, `<code>`, `<pre>`, `<script>`, `<style>`, password/payment fields!), subtly underline up to 8 high-value matched English or German words per screen from the user's `/api/habit/wordlist` (or built-in survival glossary) with a discreet dotted accent underline (e.g. `appointment` -> hover/click badge shows `[der] Termin · lịch hẹn` + Listen button!) so reading everyday English/German emails or articles gently reinforces German vocabulary without breaking page layout or React editors!

## Mandatory Rules
- **STRICT BOUNDARY: Touch ONLY files inside `extension/`!** (Backend `/api/habit/quiz`, `/api/habit/complete`, `/api/habit/wordlist` are being built in parallel — design the serviceWorker bridge with clean typed responses AND a built-in 20-item offline A1–B1 survival fallback deck so the extension works 100% error-free even when `127.0.0.1:8765` is offline!)
- Follow `karpathy-guidelines` & `frontend-design`: clean Shadow DOM tokens, high contrast in both light & dark themes, zero emoji clutter, accessible buttons, zero uncaught exceptions.
- Run tests & build silently:
  - `cd extension && CI=true GIT_TERMINAL_PROMPT=0 npx --no-install vitest run < /dev/null`
  - `cd extension && CI=true GIT_TERMINAL_PROMPT=0 npx --no-install -p typescript tsc --noEmit --pretty false < /dev/null && npm run build`
  - `cd extension && npx --no-install prettier --write src/ tests/`
- **DO NOT run `git commit`** — leave `extension/` (including rebuilt `extension/dist/`) clean and passing for Lead integration.

## Tasks (Strict RED -> GREEN TDD)

### Task 1: Fix All 7 Extension Audit Bugs (#6, #7, #8, #9, #10, #16, #17, #18)
Inspect `extension/src/chromeBridge.ts`, `extension/src/youtube/captionExtractor.ts`, `extension/src/background/serviceWorker.ts`, `extension/src/content/youtubeController.ts`, `extension/src/overlay/SubtitleOverlay.ts`.
Add unit tests in `extension/tests/` FIRST, then implement:
1. **Reload Safety (`chromeBridge.ts`, #18)**: Wrap `chrome.runtime.sendMessage`, `chrome.storage.sync.get/set`, and `chrome.storage.local.get/set` in `try/catch` handling `"Extension context invalidated"` cleanly (`{ ok: false, offline: true, error: "Extension reloaded" }`) with zero uncaught throws.
2. **Overlapping & Unsorted ASR Cues (`captionExtractor.ts`, #8)**:
   - Sort primary cues by `start_ms` ascending in `alignAnyPrimaryTrack` / cue normalization.
   - Clamp overlapping ASR `end_ms` (if `cue[i].end_ms > cue[i+1].start_ms` on single-speaker track, or improve `findActiveCue` to binary-search rightmost cue with `start_ms <= timeMs` and scan backward up to 4 cues for `timeMs < cue.end_ms`) so overlapping YouTube auto-captions NEVER flicker blank mid-sentence.
3. **Progressive Windowed Enrichment & No False Offline (`serviceWorker.ts` + `youtubeController.ts`, #9)**:
   - Lower enrichment batch size to `20` cues.
   - In `youtubeController.ts`, enrich progressively in windows starting around `video.currentTime` first, merging each completed 20-cue batch immediately into rendered cues instead of sending 400 cues in one blocking message.
   - In `serviceWorker.ts`, give `ENRICH_CUES` a 25s timeout per 20-cue batch, return partial succeeded cues if a later batch times out, and do NOT set `offline: true` on `AbortError` timeout when `/api/health` is reachable.
4. **YouTube Shorts, Late Player Mount, Native Captions Guard & Home Exit (`youtubeController.ts`, #6, #7, #17)**:
   - Support both `#movie_player` and active Shorts player (`ytd-reel-video-renderer[is-active] #shorts-player, #shorts-player`).
   - If `startLiveObserver` is requested before `this.player` mounts, store `pendingLiveObserverGen = gen` and start it immediately inside `attachToPlayer()`.
   - Set `this.lastCue = liveCue` in `startLiveObserver` so `Replay` and `Alt+ArrowLeft` work in live-caption mode (#17).
   - Apply `dc-hide-native-captions` ONLY when `enabled && hideNativeCaptions && this.hasRenderableSubtitles` (true only when enriched/aligned cues > 0 or live observer actually captured caption text). Never hide YouTube's native captions when we have nothing to show!
   - Fix `urlPollTimer`: check `if (nextId !== this.currentVideoId)` (including when `nextId === null` on navigating back to YouTube Home) and hide/cleanup the subtitle dock cleanly on Home.
5. **Case-Sensitive Lookup Cache & Browser `speechSynthesis` Fallback (#10, #16)**:
   - Key `lookupCache` in `serviceWorker.ts` by case-preserved trimmed word (`Essen` != `essen`).
   - Add a shared TTS helper `speakGermanWithFallback(text, rate)` in `extension/src/`: tries `SPEAK_TTS` (`/api/tts` Anna WAV), and if offline or error, automatically speaks using `window.speechSynthesis` (`SpeechSynthesisUtterance` with best `de-DE` voice and matching `rate`) so pronunciation ALWAYS works!

### Task 2: No-Subtitle YouTube Active Study Mode
- When a `/watch` or `/shorts` video has 0 usable caption tracks AND live caption observer captures 0 cues within 3.5 seconds of playback:
  - Keep native captions unhidden.
  - Switch `SubtitleOverlay` into a compact, non-intrusive **No-Captions Study Mode** card inside the dock:
    - Clear status label: `"No captions on this video — Daily German Micro-Card"`
    - Shows a German survival/seen word (`[der/die/das] Lemma · EN · VI` + short daily example sentence) fetched via `FETCH_HABIT_QUIZ` / `FETCH_WORDLIST` (with built-in 20-word offline survival deck fallback).
    - Buttons: **Listen** (`speakGermanWithFallback`), **Test Me (1-click inline 4-option check)**, **Save**, and **Next Card**.

### Task 3: Distraction Interrupter Gate + Read-Anything Web/Email Immersion
Update `extension/manifest.json` (`host_permissions` + `content_scripts` on `<all_urls>` excluding `http://127.0.0.1:8765/*` and `http://localhost:8765/*` so we don't inject on the DeutschCompanion Studio itself!), update `extension/src/types.ts` & `popup/`, and add clean modular controllers:
1. **`extension/src/distraction/distractionGate.ts`**:
   - Detects distraction surfaces:
     - Social media hosts: `facebook.com`, `instagram.com`, `tiktok.com`, `reddit.com`, `x.com`, `twitter.com` -> triggers gate after a short configurable grace window (default `2` minutes of active tab time, or immediate on `/shorts/` after `5` Shorts swiped / `3` minutes).
     - Mindless YouTube browsing: `youtube.com/shorts/*` (after 3 minutes) or `youtube.com` watch/home after `15` minutes without interacting with German learning controls.
   - Checks `chrome.storage.local` for `distractionPassUntil` timestamp. If expired:
     - Pauses active `<video>` elements on the page and mounts an isolated Shadow DOM modal (`z-index: 2147483646`) with clean dark/light surface styling.
     - Header: `"Quick German Break (2 words)"` + subtitle showing why (`"Before continuing on Facebook — review 2 words you've seen"`).
     - Renders a 2-question step-by-step interactive quiz from `FETCH_HABIT_QUIZ` (with built-in offline A1-B1 survival quiz fallback if backend is offline!).
     - Every question plays/offers **Listen (German pronunciation)** on the German word/example, gives instant green/red explanation feedback (EN + VI), requires answering correctly (if wrong, lets user retry/confirm the right answer so they actually learn it!), calls `COMPLETE_HABIT_QUIZ`, and unlocks a **15-minute pass** (`distractionPassUntil = Date.now() + passMinutes * 60_000`).
     - Includes an emergency `"5m urgent work bypass"` button (rate-limited to once per hour) so it never traps the user during a real work emergency.
2. **`extension/src/reader/webReaderController.ts`**:
   - Runs on non-YouTube pages (excluding `localhost:8765` / `127.0.0.1:8765`).
   - **Never mutates or touches** editable contexts (`input`, `textarea`, `select`, `[contenteditable="true"]`, `[role="textbox"]`, `code`, `pre`, `script`, `style`, `noscript`, SVG, canvas) — critical so Gmail compose boxes, Slack chat inputs, and GitHub editors NEVER break!
   - **Alt+Click or Double-Click/Select German Popup**: Holding `Alt` + clicking any word (or selecting 1–3 words and clicking a tiny floating `"DE 🔊"` pill that appears near the selection) opens a crisp Shadow DOM mini-popover showing:
     - Pronunciation button (**Listen** + **Slow 0.8x** via `speakGermanWithFallback`)
     - Meaning & grammar (`POST /api/lookup` -> `[der/die/das]` + EN + VI + usage note, with offline dictionary fallback)
     - **Save to Study Deck** button (`POST /api/vocab/save`).
   - **Gentle Inline Reading Immersion** (when `settings.readingImmersionEnabled` is true):
     - Scans visible `<p>`, `<li>`, `<article>` text blocks (`TreeWalker(NodeFilter.SHOW_TEXT)`, max 6 replacements/highlights per page, skipping any interactive/editable/React-controlled input subtree) for exact whole-word matches from the user's seen/survival wordlist (`FETCH_WORDLIST` / offline survival glossary).
     - Wraps matched word in a harmless `<span class="dc-inline-word" data-dc-lemma="...">` showing subtle dotted underline + small inline German badge on hover/click (e.g. reading `"appointment"` in an email/article lets you click it to see & hear `der Termin — lịch hẹn`!).
3. **Extension Popup Controls (`extension/src/popup/`)**:
   - Update popup UI cleanly so the user can toggle:
     - YouTube 3-Language Subtitles & Dock Placement
     - **Force-Learn Distraction Gate** (On/Off + "Trigger 2-Word Quiz Now" test button + active pass countdown)
     - **Web & Email Reading Helper** (Inline German hints On/Off + Alt-Click pronunciation tip).

## Review Focus (Top 5 Edge Cases to Verify in Tests)
1. Editable areas (`[contenteditable="true"]`, `<textarea>`, `<input>`, `<code>`) are NEVER modified by `webReaderController`, preserving Gmail/Slack/WhatsApp message typing.
2. YouTube video with zero caption tracks neither hides native captions nor crashes, and transitions cleanly to the No-Captions Study Mode card.
3. Overlapping ASR cues (`0..5000ms` followed by `1000..3000ms`) never return `-1` at `3500ms` in `findActiveCue`.
4. Distraction gate works both when Local Brain is online (`/api/habit/quiz`) AND when Local Brain is completely offline (built-in 20-card survival quiz + `window.speechSynthesis` fallback).
5. `chromeBridge.ts` catches synchronous `"Extension context invalidated"` throws without unhandled rejections.
