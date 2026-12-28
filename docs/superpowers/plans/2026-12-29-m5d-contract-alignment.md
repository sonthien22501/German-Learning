# Plan M5D: Cross-Boundary Contract Alignment & Adversarial QA Verification (`extension` <-> `backend`)

Complexity: Easy
Worker Engine: gemini-helium-low
Base SHA: e69c3ad2880f8f945b4825a98fc4492bce315201

## Goal
Fix 4 exact JSON contract mismatches discovered during Lead cross-boundary inspection between `backend/app/main.py` (`habit_service.py`) and `extension/src/`:
1. **Query param & response array key on `GET /api/habit/quiz`**:
   - `extension/src/background/serviceWorker.ts` sends `?limit=${limit}` and checks `Array.isArray(raw.cards)` to decide `source: "backend" | "offline"`, while `backend/app/main.py` expects `?count=` (`1..5`) and returns `{"items": [...], "count": ...}`.
   - **Fix**:
     - In `backend/app/main.py` (`api_habit_quiz`), accept BOTH `count: int | None = Query(default=None, ge=1, le=20)` and `limit: int | None = Query(default=None, ge=1, le=20)` (using `limit or count or 3`, updating `habit_service.get_habit_quiz` cap to `max(1, min(20, int(count)))`), and include `"cards": items` alongside `"items": items` in `get_habit_quiz` response for backward compatibility.
2. **Card field names (`expected_answer` / `question_en` / `prompt_type` / `vocab_id`)**:
   - `backend/app/services/habit_service.py` returns `expected_answer`, `question_en`, `question_vi`, `prompt_type`, `vocab_id`, `explanation_en`, `explanation_vi`.
   - `extension/src/background/serviceWorker.ts` (`normalizeQuizCards`) checks `rec.correct_answer || rec.answer || en` (MISSING `rec.expected_answer`! On `article_mc`, `expected_answer` is `"der"`, so falling back to `en` breaks `article_mc` and `chunk_mc`!), checks `rec.prompt` (MISSING `rec.question_en`!), and drops `vocab_id` and `prompt_type`!
   - Also in `extension/src/distraction/distractionGate.ts` (`renderModal`), when `card.prompt_type === "article_mc"` (or `card.options` is `der/die/das/den`), do NOT render `card.article` badge at the top of the card before the user answers (`const hideArticle = card.prompt_type === "article_mc" && !this.feedback?.ok`), otherwise the article badge spoils the article quiz! And pass `vocab_ids: this.cards.map(c => c.vocab_id).filter((v): v is string => Boolean(v))` and `source: this.getHostname()` in `COMPLETE_HABIT_QUIZ`!
3. **`POST /api/habit/complete` payload compatibility**:
   - In `backend/app/main.py` (`HabitCompleteRequest`), accept optional `host: str | None = None` (defaulting `source` to `host or source or "habit"`), `completed_count: int | None = None`, `pass_minutes: int | None = None` without failing validation, and in `extension/src/types.ts` + `distractionGate.ts` send `vocab_ids`, `correct_count`, `source` alongside existing fields so `user_vocab_mastery` SM-2 rows AND `daemon_state.words_completed_since_snooze` update seamlessly!
4. **Tests & Rebuild**:
   - Add an explicit integration-contract unit test in `extension/tests/serviceWorker.test.ts` and `extension/tests/distractionGate.test.ts` feeding the **exact** JSON shape produced by `backend/app/services/habit_service.py` (`{"items": [...], "cards": [...]}`, including an `article_mc` card with `expected_answer: "die"`, `question_en`, `vocab_id: "surv_a1_kasse"`, `prompt_type: "article_mc"`) and asserting:
     - `source === "backend"`
     - `correct_answer === "die"` (not `en`!)
     - `prompt` uses `question_en`
     - `distractionGate` hides the `die` article badge before answering `article_mc` and sends `vocab_ids: ["surv_a1_kasse"]` in `COMPLETE_HABIT_QUIZ`.
   - Re-run all 4 test suites + formatters + builds (`backend`, `extension` incl. `npm run build`, `frontend`, `macos-daemon`). Do NOT run `git commit`.
