# Milestone 2 Review Fixes Plan

> **For agentic workers:** Use `auto-ship` (worker dispatch, default) or `executing-plans` (inline fallback).

**Goal:** Fix all confirmed Must Fix (#1, #2) and Should Fix (#3, #4) findings from `.git/ponytail/review-59713ff.md` and document the unpacked-extension CORS tradeoff (#5) in a clean new commit (never amend).
**Architecture:** Debounce and sequence-guard `YouTubeSubtitleController.startLiveObserver`, preserve completed chunks on partial chunk failure in `GeminiClient.translate_subtitles_batch`, always revoke blob URLs in `defaultPlayAudioBase64`, extract duplicated Chrome storage/messaging helpers into `extension/src/chromeBridge.ts`, and document the unpacked local-dev `chrome-extension://.+` CORS shortcut in `backend/app/main.py`.
**Tech Stack:** Python 3.13 (`pytest`, `ruff`), TypeScript 5.8 (`vitest`, `tsc`, Vite `npm run build`, `prettier`).
**Base SHA:** `59713ff`
**Complexity:** Medium
**Worker Engine:** gemini-helium-medium

## Global Constraints
- Create a **new commit** (do NOT amend `59713ff`).
- Follow strict RED→GREEN TDD for every behavioral fix.
- Wrap all test/build commands via `/tmp/agy-cmd.log` (`CI=true GIT_TERMINAL_PROMPT=0 ... < /dev/null`).
- Rebuild `extension/dist/` (`npm run build`) and verify `content.js` still has zero top-level ES `import ` statements.

## Review Focus
1. Live-caption mutations within the debounce window collapse into a single `ENRICH_CUES` call, and out-of-order responses (`reqSeq !== liveRequestSeq`) are dropped instead of overwriting newer cues.
2. Clearing `stopLiveObserver()` / `destroy()` cancels any pending live-caption debounce timer so no orphan requests fire after SPA navigation or teardown.
3. Multi-chunk `translate_subtitles_batch` (>25 lines) preserves translations from succeeded chunks even when a later chunk raises or returns malformed JSON, returning `None` only if zero translations succeed.
4. `defaultPlayAudioBase64` revokes the `blob:` URL on `"ended"`, `"error"`, AND rejected `audio.play()` promise (without double-breaking).
5. Shared `extension/src/chromeBridge.ts` eliminates duplicated `STORAGE_KEY`, storage load/save, and runtime messaging wrappers between `contentScript.ts` and `popup.ts` with zero behavior regressions.

---

### Task 1: Preserve Partial Chunks in `GeminiClient.translate_subtitles_batch` & Mark CORS Shortcut

**Files:**
- Modify: `backend/app/services/gemini_client.py`
- Modify: `backend/app/main.py`
- Test: `backend/tests/test_subtitles.py`

- [ ] **Step 1: Write failing test** in `backend/tests/test_subtitles.py`:
  - `test_gemini_translate_subtitles_batch_preserves_completed_chunks_on_partial_failure`: pass 26 unique German lines (2 chunks: 25 + 1). Mock `httpx.post` so call 1 returns valid JSON for chunk 1 and call 2 raises `httpx.ConnectError("boom")` (and also test malformed JSON on chunk 2). Assert returned dict still contains all 25 chunk-1 translations (not `None`).
- [ ] **Step 2: Verify RED** — Run `cd backend && CI=true GIT_TERMINAL_PROMPT=0 uv run pytest tests/test_subtitles.py -q --tb=short --no-header < /dev/null` | Expected: FAIL (`result is None`).
- [ ] **Step 3: Implement fix**:
  - In `backend/app/services/gemini_client.py:L122-L143`, replace both in-loop `return None` statements (`if not parsed...` and `except Exception:`) with `continue` so completed chunks in `results` are preserved and `return results or None` returns partial results or `None` if all chunks failed.
  - In `backend/app/main.py:L62`, add an inline comment above `allow_origin_regex`: `# shortcut: chrome-extension://.+ allows local unpacked dev extensions whose IDs vary per machine; pin to chrome-extension://<store-id> once published`.
- [ ] **Step 4: Verify GREEN & Format**:
  - `cd backend && CI=true GIT_TERMINAL_PROMPT=0 uv run pytest -q --tb=short --no-header < /dev/null > /tmp/agy-cmd.log 2>&1 && echo "✅ PASS" || { echo "❌ FAIL:"; tail -n 35 /tmp/agy-cmd.log; exit 1; }`
  - `cd backend && uv run ruff check --fix -q && uv run ruff format -q`

---

### Task 2: Debounce + Sequence-Guard Live Observer, Fix Blob URL Leak & Deduplicate Chrome Bridge

**Files:**
- Create: `extension/src/chromeBridge.ts`
- Modify: `extension/src/content/youtubeController.ts`
- Modify: `extension/src/content/contentScript.ts`
- Modify: `extension/src/popup/popup.ts`
- Test: `extension/tests/youtubeController.test.ts`

- [ ] **Step 1: Write failing tests** in `extension/tests/youtubeController.test.ts`:
  - **Debounce & stale-response guard test:** In live-observer fallback mode (passing configurable `liveDebounceMs` option defaulting to `180` ms, or using `vi.useFakeTimers()`), emit two rapid DOM caption mutations (`"Ich"` then `"Ich trinke Kaffee"`) within 50ms -> assert `ENRICH_CUES` is sent only ONCE (for `"Ich trinke Kaffee"`). Next, resolve an earlier slow live request AFTER a newer live request has already resolved -> assert the overlay still displays the newer cue (stale response dropped). Also verify `destroy()` cancels pending debounce timer.
  - **Blob URL cleanup test:** Test `defaultPlayAudioBase64` (export it from `youtubeController.ts`) when `audio.play()` rejects -> assert `URL.revokeObjectURL` is called once.
- [ ] **Step 2: Verify RED** — Run `cd extension && CI=true GIT_TERMINAL_PROMPT=0 npx --no-install vitest run tests/youtubeController.test.ts < /dev/null` | Expected: FAIL.
- [ ] **Step 3: Implement fixes**:
  - In `extension/src/content/youtubeController.ts`:
    - Export `defaultPlayAudioBase64` and ensure `revoke()` helper (idempotent guard `let revoked = false`) runs on `"ended"`, `"error"`, AND in `.catch()` / `finally` when `audio.play()` rejects.
    - Add `liveDebounceMs?: number` (default `180`) to controller options/deps, `private liveDebounceTimer: ReturnType<typeof setTimeout> | null = null`, and `private liveRequestSeq = 0`.
    - In `startLiveObserver`, debounce mutations by `liveDebounceMs`; inside the timer callback, increment `const reqSeq = ++this.liveRequestSeq`, send `ENRICH_CUES`, and before rendering verify `!this.destroyed && gen === this.navGeneration && reqSeq === this.liveRequestSeq`.
    - In `stopLiveObserver`, clear `liveDebounceTimer` and increment `this.liveRequestSeq` so in-flight live responses cannot render after stop/navigation.
    - Ensure existing live-observer test in `extension/tests/youtubeController.test.ts` still passes cleanly (pass `liveDebounceMs: 0` or advance timers appropriately where needed, without weakening any assertion!).
  - Create `extension/src/chromeBridge.ts` exporting `STORAGE_KEY`, `sendRuntimeMessage`, `loadChromeSettings`, `saveChromeSettings`, and `subscribeChromeSettings`, and refactor `extension/src/content/contentScript.ts` and `extension/src/popup/popup.ts` to import from `../chromeBridge`.
- [ ] **Step 4: Verify GREEN, Format & Build**:
  - `cd extension && CI=true GIT_TERMINAL_PROMPT=0 npx --no-install vitest run < /dev/null > /tmp/agy-cmd.log 2>&1 && echo "✅ PASS" || { echo "❌ FAIL:"; tail -n 35 /tmp/agy-cmd.log; exit 1; }`
  - `cd extension && CI=true GIT_TERMINAL_PROMPT=0 npx --no-install -p typescript tsc --noEmit --pretty false && npm run build < /dev/null > /tmp/agy-cmd.log 2>&1 && echo "✅ PASS" || { echo "❌ FAIL:"; tail -n 35 /tmp/agy-cmd.log; exit 1; }`
  - Verify `grep -nE "^import " extension/dist/content.js` returns empty (no top-level imports).
  - Run `cd extension && npx --no-install prettier --write src/ tests/`.
- [ ] **Step 5: Commit (new commit, never amend)**:
  - `git add backend/app/services/gemini_client.py backend/app/main.py backend/tests/test_subtitles.py extension/src/ extension/tests/ docs/superpowers/plans/2026-12-28-m2-review-fixes.md && git commit -m "fix(m2): debounce live captions, preserve Gemini chunks, revoke blob URLs, dedupe chrome bridge"`

## Worker Completion Protocol
Return a `<200 word` summary: Status, Commit SHA, Files Changed, Backend + Extension Test Output tails.
