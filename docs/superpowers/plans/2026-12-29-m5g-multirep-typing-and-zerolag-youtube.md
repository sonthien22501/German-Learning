# Plan M5G: Multi-Rep Write-to-Remember Customization + Zero-Lag YouTube Trilingual Subtitles

Complexity: Medium
Worker Engine: gemini-helium-high
Base SHA: 97415d1

## Goal
Deliver both user-requested improvements cleanly in one verified pass (building on top of the uncommitted M5F "Seen words" wordbook currently in the working tree — **DO NOT revert or overwrite M5F's `encounter_service.py` or `"Seen words"` view!**):

1. **Customizable Multi-Rep Write-to-Remember in `LearnStudio.tsx`**:
   - Let the user type a word **as many times as they want** (`1x`, `3x`, `5x`, `10x`, or `Unlimited` free reps — persisted in `localStorage` under `"dc_write_rep_target"`, default `3`!).
   - Every time the user types the exact target (`das Bett` / `essen`) and presses **`Enter`** (or clicks a compact `"Log rep"` button):
     - Increments `repCount` (`1 / 3 reps`, `2 / 3 reps`, `3 / 3 reps ✓` — and keeps counting `4 reps`, `5 reps`, `12 reps` even past the target if they want to keep typing!).
     - Plays pronunciation audio (`playTts(expected, 1.0)`) on rep completion, **clears the input box immediately**, and **keeps focus inside the input** so they can rapid-fire type `das Bett` -> `Enter` -> `das Bett` -> `Enter` -> `das Bett` -> `Enter` 10+ times in a row without touching the mouse!
     - Once `repCount >= repTarget` (when target is finite) AND the input is currently empty, pressing **`Enter` on an empty input** advances cleanly to the next word (in `1. Teach`) or marks `"I remember it"` (in `2. Remember`), while typing more characters lets them keep doing bonus reps as long as they want!
2. **Zero-Lag YouTube German/EN/VI Subtitles (`extension/` + `backend/`)**:
   - **Root Cause 1 (Why Vietnamese/English clips showed `"German translation needs Gemini API key..."` AND lagged 1–3s behind the sentence)**:
     - On non-German YouTube videos (like Vietnamese vlogs or English videos), YouTube's caption track `baseUrl` natively supports `&tlang=de`, `&tlang=vi`, and `&tlang=en` (`isTranslatable !== false`), returning the **entire video's translated German, Vietnamese, and English tracks upfront in ~150ms** before playback even reaches sentence 2! Previously, `youtubeController.ts` only fetched `selected.vi` (or `selected.en`), left `text_de = ""`, and forced every sentence to wait 1–3 seconds for live Gemini translation!
     - Even worse, `gemini-3.5-flash-lite` frequently returned HTTP `429` / `503` under burst calls without failing over to `gemini-3.1-flash-lite` / `gemini-3-flash-preview`, AND `translate_to_trilingual_batch` matched responses by `entry["source"] == original` (fragile if Gemini trimmed punctuation) instead of integer index `i`!
     - And when YouTube blocked external `fetch(watch?v=...)` or PO-token track URLs, `youtubeController` fell back to `startLiveObserver` (which only sees a line *after* it appears on screen -> 1–3s Gemini lag!).
   - **3-Layer Zero-Lag Architecture**:
     1. **Layer 1 — Upfront Parallel `tlang` Track Prefetch (`extension/src/youtube/captionExtractor.ts` + `youtubeController.ts`)**:
        - Add `buildTranslatedTrackUrl(baseUrl: string, targetLang: "de" | "vi" | "en"): string` in `captionExtractor.ts` (appends/replaces `tlang=${targetLang}` alongside `fmt=json3`).
        - In `youtubeController.ts` (`handleNavigate`): pick a `primaryTrack = selected.de ?? selected.vi ?? selected.en ?? tracks[0]`. For whichever of `de`, `vi`, `en` does NOT have a native track in `selected`, fetch `buildTranslatedTrackUrl(primaryTrack.baseUrl, missingLang)` in parallel inside `Promise.all([dePromise, viPromise, enPromise])`!
        - Now `deRaw`, `viRaw`, AND `enRaw` are ALL populated upfront in **<200ms** for the **entire video**! `alignAnyPrimaryTrack` immediately aligns `text_de`, `text_vi`, and `text_en` for every timestamp (`0:00` to end of video), and Local Brain `/api/subtitles/enrich` only needs local `[der/die/das]` tagging (~5ms locally, 0 Gemini wait!) when all 3 languages are already present!
        - Also extract `captionTracks` directly from the live page DOM scripts (`Array.from(doc.scripts)` searching `"captionTracks"` in `ytInitialPlayerResponse`) BEFORE making a network `fetch("https://www.youtube.com/watch?v=...")` when `currentVideoId` matches the initial page load (falling back to `fetchHtml` on SPA navigation), cutting another ~400ms!
     2. **Layer 2 — Backend Gemini Multi-Model Auto-Failover & Index-Keyed Fast Translation (`backend/app/services/gemini_client.py` + `subtitle_service.py`)**:
        - Add automatic model failover in `GeminiClient`: create helper `_post_generate(payload, timeout=8.0)` that tries `[self.model, "gemini-3.1-flash-lite", "gemini-3-flash-preview"]` (deduplicated), immediately failing over to the next model on HTTP `429`, `500`, `502`, `503`, `504`, or timeout!
        - Extract the response text from the last non-thought part (`next((p["text"] for p in reversed(parts) if isinstance(p.get("text"), str) and not p.get("thought")), "")`) so Gemini 3 thinking parts never corrupt JSON parsing!
        - In `translate_to_trilingual_batch` and `translate_subtitles_batch`, include integer index `"i": idx` in each prompt item and match returned translations by `"i"` first (with exact `"source"`/`"de"` string fallback) so punctuation tweaks NEVER drop a translated sentence!
        - In `subtitle_service.py`: never return `"needs_gemini"` error text to the user while Gemini is enabled (if a transient error occurs, mark `"translation_unavailable"` and in `SubtitleOverlay.ts` show a subtle `"Translating..."` only while pending, never falsely claiming `"needs Gemini API key"` when `gemini_enabled` is true!).
     3. **Layer 3 — Priority Micro-Window First (`extension/src/content/youtubeController.ts`)**:
        - Make the **first** enrichment batch around `centerIdx` ultra-small (`6` cues covering the current ~18 seconds of video) so even when Gemini translation IS needed, the active sentence + next 5 sentences return in `<0.6s`, while remaining batches enrich in `20`-cue windows ahead of playback! And on `video` `"seeked"`, if the seeked-to cue is not yet enriched, immediately prioritize a 6-cue window at the new `currentTime`!

## Tasks & Verification (Strict RED -> GREEN TDD)
1. **Backend Tests & Implementation (`backend/`)**:
   - Add tests in `backend/tests/test_m5_audit_and_habit.py` (or `test_subtitles.py`) verifying:
     - `GeminiClient` automatically fails over from a `429`/`503` primary model to `gemini-3.1-flash-lite` and parses index-keyed `translate_to_trilingual_batch` responses even if source punctuation differs.
   - Run `cd backend && uv run ruff check --fix -q && uv run ruff format -q && uv run pytest -q --tb=short --no-header`.
2. **Extension Tests, Implementation & Build (`extension/`)**:
   - Add tests in `extension/tests/captionExtractor.test.ts` and `extension/tests/youtubeController.test.ts` verifying:
     - On a Vietnamese-only YouTube video (`tracks = [{ languageCode: "vi", baseUrl: "...timedtext?v=abc&lang=vi" }]`), `youtubeController` automatically fetches `&tlang=de` and `&tlang=en` in parallel and renders `text_de`, `text_vi`, and `text_en` immediately at `0ms` without waiting for Gemini!
     - First enrichment batch around active playback position prioritizes a fast micro-window (`<= 6` cues) before larger lookahead windows.
   - Run `cd extension && npx --no-install vitest run && npx --no-install -p typescript tsc --noEmit --pretty false && npm run build && npx --no-install prettier --write src/ tests/`.
3. **Frontend Multi-Rep Typing Tests, Implementation & Build (`frontend/`)**:
   - Update `LearnStudio.tsx` & `LearnStudio.test.tsx` (preserving all `"Seen words"` M5F code!) to add the customizable rep selector (`1x`, `3x`, `5x`, `10x`, `Unlimited`, default `3x` or `1x`? Make default `1x` in tests if existing tests expect 1 Enter, OR make default `3x`? **IMPORTANT**: Check existing `LearnStudio.test.tsx` tests first! In `LearnStudio.test.tsx`, an existing test types `"das Bett"` once and presses `Enter` expecting to advance to `"essen"`! So default `repTarget` to `1` when `"dc_write_rep_target"` is unset in `localStorage` — OR let the user pick `1x | 3x | 5x | 10x | ∞ Unlimited` right beside the label, persisted in `localStorage`! And EVEN when `repTarget` is `1` (or `3`, `5`, `10`, `∞`), add a `"Type again (+1 rep)"` / Enter behavior:
     - Specifically:
       - Selector options: `1x`, `3x`, `5x`, `10x`, `Unlimited` (`0` = unlimited). Default when unset = `1` (so existing 1-rep test passes cleanly, while the moment the user selects `3x`, `5x`, `10x`, or `Unlimited` in the dropdown, `localStorage` saves it forever!).
       - When `repTarget > 1` or `Unlimited` (`0`): pressing `Enter` on an exact match logs `+1 rep` (`1 / 5 reps`, `2 / 5 reps`...), plays audio, **clears the input**, and keeps focus so they keep typing! Once `repCount >= repTarget` (for finite `3x/5x/10x`), show `"Goal reached (5/5 reps) — keep typing more reps, or press Enter on empty box for next word!"` AND pressing `Enter` when input is empty advances to the next word (or `"I remember it"` in `2. Remember`)!
       - Even when `repTarget === 1`, also provide a subtle `"Repeat (+1)"` button or clear counter (`Reps typed: X`) so switching to `3x / 5x / 10x / Unlimited` is right next to `"Type it once to lock it into memory"` (`"Writing reps: [1x | 3x | 5x | 10x | Unlimited]"` — works identically in BOTH `1. Teach` AND `2. Remember`!).
   - Add dedicated multi-rep unit test in `LearnStudio.test.tsx`: selecting `3x` reps lets the user type `"das Bett"` + `Enter` 3 times in a row (clearing the input after each rep and showing `1 / 3`, `2 / 3`, `3 / 3`), allows a 4th bonus rep if they keep typing, and advances on `Enter` when empty (or clicking Next / I remember it).
   - Run `cd frontend && npx --no-install vitest run && npx --no-install -p typescript tsc --noEmit --pretty false && npm run build && npx --no-install prettier --write src/` + `ui_audit.py frontend/src` + `impeccable detect frontend/src`.
4. Do NOT run `git commit` (Lead will restart `:8765`, run live verification & screenshots, and commit M5F + M5G cleanly).
