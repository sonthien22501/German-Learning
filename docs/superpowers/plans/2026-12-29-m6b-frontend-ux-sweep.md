# Plan M6B: Frontend Full-App UX & State-Machine Sweep (Audit Findings #1, #2, #6, #7, #8, #9, #10, #14, #15, #18, #20)

Complexity: Hard
Worker Engine: gemini-helium-high
Base SHA: 8fd2878

## Goal
Fix EVERY single frontend UX, disabled-button, keyboard, and async-race bug uncovered in `.git/ponytail/audit-ux-8fd2878.md` strictly inside `frontend/` (NO edits outside `frontend/`, NO `git commit`):

### 1. `PopupMode.tsx` (#1, #2, #20a) — Highest Priority!
- **Step 2 (`2. Remember`) Rep UX & Unstuck `I remember it` (#1)**:
  - Always render the `Reps` `<select>` (`renderRepTargetSelect`) AND the clear rep progress status line (e.g., `Rep 1 of 3 — type 2 more to unlock "I remember it"`, or `Goal reached (3/3) — press Enter or click "I remember it"`, or `Unlimited reps: 1 logged — keep typing or click "I remember it"`).
  - **CRITICAL FIX for `canMarkRemembered`**:
    - When `repTarget === 0` (`Unlimited`) OR `repTarget === 1`: enable `I remember it` immediately once `rememberBanner?.kind === "ok" || postStatus === "exact" || rememberRepCount >= 1`!
    - When `repTarget > 1`: clearly show `I remember it (1/3 reps)` inside/near the button OR show the exact `"1 / 3 reps logged — type 2 more (or lower Reps above)"` banner AND keep `Enter` on an empty box advancing whenever `canMarkRemembered` is true! Also allow pressing `Enter` when `showPostInput === false && canMarkRemembered` (global/section key handler on Step 2 revealed card) to immediately click `I remember it`!
- **Snooze Counter Sync & Reset (#2a, #2b)**:
  - In `loadTicker()`, sync `completedCount` upward from `next.words_completed_since_snooze` (`setCompletedCount((prev) => Math.max(prev, next.words_completed_since_snooze ?? 0))`) so if the user already earned >=3 words (via Studio, Popup, or Extension), `Snooze 30m` is immediately enabled!
  - In `handleSnooze()`, when `res.accepted === true`: reset `setCompletedCount(0)` (so clicking Snooze a second time won't hit a stale rejection), and if `window.webkit?.messageHandlers?.dcSnooze` exists, call `window.webkit.messageHandlers.dcSnooze.postMessage({ snoozed_until: res.snoozed_until })` so the macOS popup hides immediately instead of waiting 60 seconds!
- **Separate `Quick check` and Step 3 Exercise State (#2c) + Keyboard `Enter` (#20a)**:
  - Keep `quickExercise / quickAnswer / quickResult` separate from `step3Exercise / step3Answer / step3Result` (or reload cleanly on tab switch) so switching to `Quick check` NEVER clobbers Step 3's 3-word scoped exercise!
  - Add `Enter` support on choice questions (when an option is selected and `!result`, `Enter` submits; when `result !== null`, `Enter` loads the next exercise). Disable `"Next 3 words"` when `stageVocab.length <= REQUIRED_WORDS`.

### 2. `LearnStudio.tsx` (#10a, #10b, #10c, #10d, #20a, #20c)
- **Add `popup: "Popup"` to `ENCOUNTER_SOURCE_LABELS` (#20c)**.
- **Fix `handleDrillWeakWords` (#10a)**: Save ALL unsaved weak items (`vocab_id === null`) via `saveVocabWord` and combine their newly saved IDs WITH the existing `vocab_id`s into one complete `focusIds` array (do NOT return early if only 1 already had a `vocab_id`!).
- **Fix `handlePromoteTopAndPractice` (#10b)**: Pass `video_id: selectedVideoId || undefined` to `promoteImmersionWords(...)` (update `frontend/src/api/client.ts` signature to accept optional `video_id`), and pass the returned `res.vocab_ids` directly to `onStartPractice(activeStage, "youtube", res.vocab_ids)` so Practice drills the exact promoted words from that selected video!
- **Fix `Survival & Email Reader` Stale Tokens (#10c)**: Whenever `readerText` changes in the `<textarea>`, clear `setReaderTokens(null)` so stale annotated tokens never disagree with edited text.
- **Fix `Seen words` Inline Practice Writing Spoiler & Enter/TTS (#10d)**: While `isPracticing` is true on a `Seen words` card, hide the German article + lemma + example on that card (showing only English + Tiếng Việt + POS hint), wire `Enter` to check/log + play `playGermanThenVietnameseTts`, and show a `"Reveal"` toggle if they forgot it!
- **Disable Step 3 `"Next batch of words"` when `vocab.length <= batchSize` (#20a)**.
- **Preserve/advance `batchOffset` when returning from `"Next word batch"` in `PracticeArena` (#8e)**: Accept optional `initialBatchAdvance?: number` prop from `App.tsx` (incremented when clicking `"Next word batch"` in `PracticeArena`), advancing `batchOffset` cleanly instead of resetting to Batch 1!

### 3. `PracticeArena.tsx` (#8a, #8b, #8c, #8d, #8e)
- **Retry on initial load error (#8a)**: When `!exercise && !loading && error`, render a clear `"Retry"` button calling `void loadNext()`.
- **No double-submit on `Enter` & sequence guard (#8b)**: Check `if (submitting || loading || result !== null) return;` inside `handleSubmit` and `onKeyDown`; add a request sequence ref to `loadNext` so stale responses never overwrite a newer exercise.
- **Disable ALL answer inputs after grading (#8c)**: Disable choice buttons, sentence-order word chips (and Backspace/Clear), `#practice-answer`, and `UmlautBar` once `result !== null`.
- **Fix `speaking_repeat` submission race & visible result (#8d)**: In `SpeakingLab` `onResult`, call `submitExercise` first (guarded by `speakingSubmittedRef` per `exercise.exercise_id`), wait for it to resolve, THEN increment `sessionCount` / `correctCount`, set `result(res)` (so SM-2 next-review feedback renders!), and call `onExerciseCompleted()`.

### 4. `ExamCenter.tsx` (#6a, #6c)
- **Protect multiple-choice answers from `UmlautBar` (#6a)**: Track `focusedQuestionId` ONLY for questions whose answer input is a free-text `<input>` (NOT `hasChoices` or `sentence_order`!). Disable `UmlautBar` when the focused question is not a text input, and never modify a choice question's answer in `insertUmlaut`.
- **Mutual locking & request sequence guard (#6c)**: Disable `Start`, `Submit exam`, stage selector, and mode selector while `loading || submitting`, guard `handleStart` / `handleSubmit` with a request sequence ref, and disable `Submit exam` when `answeredCount === 0` (showing helper text `"Answer at least 1 question before submitting"`).

### 5. `Textbooks.tsx` & `App.tsx` & `KnowledgeHub.tsx` (#7, #9, #18)
- **`KnowledgeHub` `"Resources"` button (#9)**: In `App.tsx`, lift `textbooksInitialView: "pdfs" | "resources"` (default `"pdfs"`). Clicking top nav `"Textbooks"` sets `"pdfs"`; clicking `"Resources"` inside `KnowledgeHub` sets `"resources"` and opens `Textbooks` directly on the **Grammar & Vocab Resources** tab!
- **`Textbooks.tsx` pagination & race fixes (#7)**:
  - Whenever `loadLedger` receives `offset > 0 && res.pages.length === 0 && res.total_matching > 0` (or `offset >= res.total_matching`), automatically clamp `offset` back (`Math.max(0, Math.floor((res.total_matching - 1) / PAGE_LIMIT) * PAGE_LIMIT)`) and re-fetch!
  - Render pagination controls whenever `offset > 0 || totalMatching > PAGE_LIMIT` so `Prev` is NEVER hidden when stranded at `offset > 0`!
  - Disable `"Ingest next batch"` when `selectedBook.pending_pages === 0`.
  - Add request sequence refs to `loadLedger` and `inspectPage`, and disable switching book cards while `ingesting` is in progress.
- **`KnowledgeHub.tsx`, `ResourcesPanel.tsx`, `Roadmap.tsx`, `RandomTipSpotlight.tsx` (#18a–c)**:
  - Add request sequence guards to `KnowledgeHub`, `ResourcesPanel`, and `Roadmap` async fetches (and show an error banner on `Roadmap` curriculum fetch failure instead of blank expanded rows).
  - Add per-item busy ID sets (`busyIds`) on Pin, Bookmark, and Delete buttons to prevent double-click 404 errors.
  - On creating a note/resource, reload the filtered list (or only prepend if it matches active filters) and bump `spotlightSignal` on delete/pin so deleted notes never linger in `RandomTipSpotlight`.

### 6. `SpeakingLab.tsx`, `GermanAnnotatedText.tsx`, `utils/tts.ts` (#14, #15)
- **`SpeakingLab.tsx` (#14)**:
  - Clear `recorder.onstop = null` before calling `recorder.stop()` during `targetText` change or unmount, track `userAudioUrlRef` so cleanup revokes the real current URL, disable `"Evaluate speech"` while `recording === true`, and add a request sequence ref to `handleEvaluate` so stale evaluations are discarded on `targetText` change.
- **`utils/tts.ts` (#14)**:
  - Store `activeCallbacks` alongside `activeAudioEl` so `stopActiveAudio()` calls `prevCallbacks?.onEnd?.()` on preemption (preventing stuck `"Playing..."` labels in `SpeakingLab`, `GermanAnnotatedText`, and `LearnStudio` Reader!), and guard browser `speechSynthesis` `onend`/`onerror` with `token === playbackToken`.
- **`GermanAnnotatedText.tsx` (#15)**:
  - Add `useEffect(() => { setActiveIndex(null); }, [tokens])` so popovers never leak open across sentence changes, and key `lookupCacheRef` by `${queryWord}::${sentenceDe ?? ""}`.

## Verification (Strict RED -> GREEN TDD)
- Update/add focused tests in `PopupAndExam.test.tsx`, `PracticeArena.test.tsx`, `LearnStudio.test.tsx`, `Textbooks.test.tsx`, `KnowledgeHub.test.tsx`, `GermanAnnotatedText.test.tsx`, `tts.test.ts` verifying the critical fixes (#1 Popup Step 2 rep counter & `I remember it`, #2 snooze counter sync/reset, #6 ExamCenter UmlautBar choice protection, #7 Textbooks pagination clamp, #8 PracticeArena Retry & disabled-after-grade, #9 KnowledgeHub Resources view, #14 TTS preemption `onEnd`, #15 popover reset on tokens change).
- Run:
  - `cd frontend && CI=true GIT_TERMINAL_PROMPT=0 npx --no-install vitest run < /dev/null`
  - `cd frontend && CI=true GIT_TERMINAL_PROMPT=0 npx --no-install -p typescript tsc --noEmit --pretty false < /dev/null && npm run build`
  - `cd frontend && npx --no-install prettier --write src/`
  - `python3 ~/.gemini/skills/ui-ux-pro-max/scripts/ui_audit.py frontend/src`
  - `~/.gemini/skills/impeccable/scripts/impeccable detect frontend/src`
- **STRICT BOUNDARY**: Touch ONLY files inside `frontend/` and do NOT run `git commit`.
