# Plan M5I: Teach -> Write-to-Remember -> Exercise Mini-Flow Inside macOS Break Popup + Purge `[DE]` Textbook Placeholders

Complexity: Medium
Worker Engine: gemini-helium-high
Base SHA: 994f356

## Goal
1. **Fix the `[DE] Verben` / `[DE] Endungen` Untranslated Textbook Exercise Bug** (`backend/`):
   - In `backend/app/db.py` (`seed_database`), delete any `exercise_templates` where `id LIKE 'tb_%' AND (prompt_en LIKE '%[DE]%' OR prompt_vi LIKE '%[DE]%')` (alongside the existing `vocab_items` `[DE]%` cleanup!).
   - In `backend/app/services/exercise_engine.py` (`_pick_static_template`) and `backend/app/services/exam_service.py` (where `exercise_templates` are selected), add `AND prompt_en NOT LIKE '%[DE]%' AND prompt_vi NOT LIKE '%[DE]%'` so raw untranslated textbook OCR templates NEVER leak into Practice, Popup, or Exams!
   - In `backend/app/services/pdf_ingestor.py`, do NOT insert `exercise_templates` whose `prompt_en` or `prompt_vi` still contains `[DE]`.
2. **Upgrade `PopupMode.tsx` (`/?mode=popup` — the macOS 20-Min Break / Post-Game / Unlock Window) into a Compact 3-Step `1. Teach -> 2. Remember (Write) -> 3. Exercise` Flow** (`frontend/`):
   - Currently `PopupMode.tsx` jumps straight into a cold quiz (`Quick 3-word check`) on words the user was never taught!
   - Add a clean top mode toggle or make **Guided 3-Word Mini-Lesson (`1. Teach · 2. Remember · 3. Exercise`)** the primary experience inside `PopupMode.tsx` (with a compact segmented switch: `"Learn & Quiz"` [default!] | `"Quick Quiz"`, or if `getCurriculum` is mocked/unavailable in legacy unit tests, gracefully fall back — **IMPORTANT**: inspect `frontend/src/pages/PopupAndExam.test.tsx` first so all existing `PopupAndExam.test.tsx` tests either work seamlessly or are cleanly updated while adding dedicated `1. Teach -> 2. Remember -> 3. Exercise` popup tests!):
   - Specifically, here is the cleanest UX for `PopupMode.tsx`:
     - Segmented mode switch at top of the main card: **`Learn 3 words`** (`1. Teach · 2. Remember · 3. Exercise` — **default**!) vs **`Quick check`** (direct 3-exercise quiz).
     - **Wait — check `PopupAndExam.test.tsx` compatibility**: existing tests in `PopupAndExam.test.tsx` render `<PopupMode activeStage="A1.1" />` and look for `die` / `Check answer`! If `"Learn 3 words"` is default:
       - Check how many tests in `PopupAndExam.test.tsx` render `<PopupMode />` (read the entire `PopupAndExam.test.tsx` first!). If `getCurriculum` returns 3 words, `Learn 3 words` runs `1. Teach -> 2. Remember -> 3. Exercise`; update or add tests in `PopupAndExam.test.tsx` cleanly (never weaken assertions — keep every anti-bypass, hideArticles, and snooze test intact on `"Quick check"`, PLUS add full tests for the default `"Learn 3 words"` `1. Teach -> 2. Remember -> 3. Exercise` flow!).
   - **Exact 3-Step Mini-Flow inside `PopupMode.tsx` (`"Learn 3 words"` default tab)**:
     - Picks a bite-sized **3-word mini-round** for `activeStage` (prioritizing unmastered / seen / stage words via `getCurriculum(activeStage)` + `recordWordEncounter` so every popup word is recorded in `"Seen words"` too! Add `"Next 3 words"` refresh button).
     - **Step `1. Teach` (Word 1 of 3 .. 3 of 3)**:
       - Shows `[der/die/das]` badge + German word + plural + **Listen** / **Slow** audio buttons (`playGermanTts`) + English + Tiếng Việt + compact example sentence.
       - Includes the **Write-to-Remember typing box** (`UmlautBar` + customizable `1x / 3x / 5x` reps shared with `dc_write_rep_target` in `localStorage`!) so the user can type it out right inside the macOS popup (`Enter` logs rep & advances!).
       - `"Next word"` -> after word 3, transitions to **`2. Remember`**.
     - **Step `2. Remember` (Write from memory — 3 words)**:
       - Shows **English + Tiếng Việt** (`pos` hint: `Noun: include der/die/das`), hides the German word, and makes the user **type the German word down** (`#popup-remember-input` + `UmlautBar` + `"Check"` / `"Reveal"`).
       - Just like `LearnStudio`, if they click `"Reveal"` or miss it, they must **write it down once** to unlock `"I remember it"` (or click `"Ask again"` to re-queue it in the 3-word loop!).
       - Completing each word in `2. Remember` records real SRS progress via `completeHabitQuiz` (`POST /api/habit/complete` with `vocab_ids: [word.id], correct_count: 1, source: "popup"` — add `completeHabitQuiz` helper in `frontend/src/api/client.ts`!) so completing the 3 words in `Learn -> Remember -> Exercise` genuinely increments `daemon_state.words_completed_since_snooze` on the backend and unlocks **`Snooze 30m`**!
     - **Step `3. Exercise` (Final quick exercise on those 3 words)**:
       - Fetches `getNextExercise(activeStage, "practice", ["article_gender", "grammar_cloze", "trilingual_translate"], "stage", roundWordIds)` scoped to `vocab_ids` of the 3 words just learned!
       - Answering it gives instant green/red explanation feedback and lights up **`Snooze 30m`** (`3/3 ready`) so the user earns their 30-minute break after actually being **Taught -> Writing from Memory -> Exercising**!

## Tasks & Verification (Strict RED -> GREEN TDD)
1. **Backend (`backend/`)**:
   - Write RED -> GREEN test in `backend/tests/test_m5_audit_and_habit.py` inserting a `tb_test` row into `exercise_templates` with `prompt_en = "Choose the article for 'Verben' ([DE] Verben)"` and asserting:
     - `generate_next_exercise` and `start_exam` NEVER pick `[DE]` templates.
     - `seed_database` purges `tb_%` `[DE]` templates from SQLite.
   - Run `cd backend && uv run ruff check --fix -q && uv run ruff format -q && uv run pytest -q --tb=short --no-header`.
2. **Frontend (`frontend/`)**:
   - Update `frontend/src/api/client.ts`, `frontend/src/pages/PopupMode.tsx`, and `frontend/src/pages/PopupAndExam.test.tsx`.
   - Keep all existing `Quick check` security/spoiler tests in `PopupAndExam.test.tsx` (switching to the `"Quick check"` mode tab in those tests) AND add comprehensive tests for the default `"Learn 3 words"` (`1. Teach` with typing reps -> `2. Remember` forced writing -> `3. Exercise` -> `Snooze 30m` unlocked).
   - Run `cd frontend && npx --no-install vitest run && npx --no-install -p typescript tsc --noEmit --pretty false && npm run build && npx --no-install prettier --write src/` + `ui_audit.py frontend/src` + `impeccable detect frontend/src`.
3. Do NOT run `git commit` (Lead will `launchctl kickstart -k` the live backend so existing `[DE]` templates are purged from `~/.local/share/deutsch-companion/deutsch_companion.db`, capture a live screenshot of `/?mode=popup`, and commit).
