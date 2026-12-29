# Plan M6A: Backend UX & Correctness Sweep (Audit Findings #2, #5, #6, #10, #12, #18, #19, #20)

Complexity: Medium
Worker Engine: gemini-helium-high
Base SHA: 8fd2878

## Goal
Fix every backend bug discovered in `.git/ponytail/audit-ux-8fd2878.md` strictly inside `backend/` (NO edits outside `backend/`, NO `git commit`):
1. **Stop 60s Ticker Poll from Flooding `"Seen words"` (#12e)**:
   - In `backend/app/main.py` (`api_daemon_ticker`), REMOVE the `record_word_encounter(..., source="ticker")` call! Background 60s polls were dumping up to 1,440 unstudied words/day into `encountered_words` and falsely flagging them `"Needs review"`. Keep `record_word_encounter` for real user actions (`learn`, `popup`, `lookup`, `saved`, `habit`).
2. **Fix `habit_service.py` Source Attribution (#20c)**:
   - In `backend/app/services/habit_service.py` (`complete_habit_quiz`), pass `source=source` (instead of hardcoded `"habit"`) to `record_word_encounter`.
3. **Exclude `speaking_repeat` from Written Exams (#6b)**:
   - In `backend/app/services/exam_service.py` (`start_exam`), filter `AND exercise_type != 'speaking_repeat'` when picking questions from `exercise_templates` so written Mock Exams / Limit Tests never render unsolvable `"Say aloud: ..."` text inputs.
4. **Raise `MAX_TTS_CHARS` for Email/Letter Reader (#10c)**:
   - In `backend/app/services/pronunciation.py`, raise `MAX_TTS_CHARS` from `300` to `1200` so the built-in 312-char `"Behördenbrief notice"` and pasted German emails speak cleanly via `/api/tts` without HTTP 400!
5. **Fix `A2`/`B1` CEFR Level-Range Overlap Filter on Resources (#18d)**:
   - In `backend/app/services/knowledge_service.py` (`list_resources`), replace `level_range LIKE ?` with proper CEFR level-range overlap matching (`["A1", "A2", "B1", "B2", "C1", "C2"]` ordered index check): filtering by `A2` or `B1` must match `"A1-B2"`, `"A1-C1"`, `"A1-C2"`, `"A2-B1"`, `"B1"`, `"B1-B2"`, etc.!
6. **Fix Dynamic Vocab Exercise Grammar Rule & `submit_exercise` Idempotency (#19a) + Scoped Video Promotion (#10b)**:
   - In `backend/app/services/exercise_engine.py`:
     - When `source == "youtube"` and `vocab_ids` is passed (or when selecting YouTube-sourced vocab), honor explicit `vocab_ids` FIRST (regardless of whether their ID starts with `yt_` or is an existing curriculum ID!).
     - When generating dynamic noun/article vocab exercises (`_generate_vocab_article_exercise` / dynamic fallback), attach the stage's article/noun concept (e.g. matching `a11_articles` or concept whose `title_de`/`title_en` mentions `Artikel`/`Article`/`Noun`, falling back to `concept_rows[0]`, NOT `rng.choice(concept_rows)`!) so noun drills never display `"W-Questions"` as the grammar rule or corrupt unrelated concept mastery!
     - In `submit_exercise`, check if `exercise_history` row for `exercise_id` ALREADY has `answered_at IS NOT NULL`: if already answered, do NOT double-increment `user_concept_mastery`, `user_vocab_mastery`, or `daemon_state.words_completed_since_snooze`! Return the graded response cleanly idempotently.
7. **Keep Offline Textbook Ledger Status Consistent on Startup (#19b)**:
   - In `backend/app/db.py` (`seed_database`): if deleting any broken `tb_%` rows, also reset `textbook_pages` status to `'pending'` ONLY for pages whose extracted concepts/vocab were all removed (so the Textbooks UI never shows `"Extracted"` with 0 items).
8. **Support `video_id` Filter on `POST /api/immersion/promote` (#10b)**:
   - In `backend/app/main.py` (`ImmersionPromoteRequest` + `api_immersion_promote`) and `backend/app/services/immersion_service.py` (`promote_immersion_words`), accept optional `video_id: str | None = None` so promoting top words from a filtered YouTube video promotes words from *that* video (and returns `vocab_ids` for scoped practice!).

## Verification (Strict RED -> GREEN TDD)
- Add targeted tests in `backend/tests/test_m6_ux_fixes.py` covering all 8 items above (ticker no longer floods `encountered_words`, `exam_service` skips `speaking_repeat`, `MAX_TTS_CHARS` accepts 400-char German letter, `list_resources(level="B1")` matches `"A1-B2"` & `"A1-C2"`, `submit_exercise` duplicate submit is idempotent on `words_completed_since_snooze`, `promote_immersion_words(video_id=...)` filters by video, and `complete_habit_quiz` preserves `source`).
- Run `cd backend && uv run ruff check --fix -q && uv run ruff format -q && CI=true GIT_TERMINAL_PROMPT=0 uv run pytest -q --tb=short --no-header < /dev/null`.
- **STRICT BOUNDARY**: Touch ONLY files inside `backend/` and do NOT run `git commit`.
