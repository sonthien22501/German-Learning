# Plan M5F: Unified "Words I've Seen" Personal Wordbook (`backend` + `frontend`)

Complexity: Medium
Worker Engine: gemini-helium-high
Base SHA: 97415d1

## Goal
Build a dedicated, searchable **"Seen words"** personal wordbook so every word the learner has ever encountered — whether **viewed/remembered in Guided Learn**, **practiced in Exercises/Exams/Distraction Gate**, **heard in YouTube videos**, **clicked in the Dictionary/Web Reader**, or **shown on the macOS Menu Bar Ticker** — is automatically recorded and browsable in one place whenever they forget a word and want to look it up or drill weak words again.

## Mandatory Rules (`karpathy-guidelines` + `frontend-design`)
- Surgical diffs, zero dead code, reuse existing SQLite connection & CSS tokens.
- Keep `frontend-design` strict:
  - Single unified filter/search toolbar row (`search` input + `source/status` `<select>` + `"Practice weak words"` primary CTA — NO multi-row stacked filter clutter, NO decorative non-interactive chips/eyebrows!).
  - Maintain `>= 4.5:1` contrast in both Light and Dark themes (`ui_audit.py` = 0 violations, `impeccable detect` = 0 anti-patterns).
- Do NOT run `git commit` (Lead will run live `:8765` verification & commit).

## Tasks (Strict RED -> GREEN TDD)

### Task 1: Backend Encounter Tracking & `GET /api/vocab/encountered` (`backend/`)
1. **New lightweight table `encountered_words` in `backend/app/db.py` (`SCHEMA_SQL`)**:
   ```sql
   CREATE TABLE IF NOT EXISTS encountered_words (
       word_key TEXT PRIMARY KEY,
       vocab_id TEXT,
       lemma TEXT NOT NULL,
       article TEXT NOT NULL DEFAULT '',
       plural TEXT NOT NULL DEFAULT '',
       pos TEXT NOT NULL DEFAULT '',
       stage_code TEXT NOT NULL DEFAULT 'A1.1',
       en TEXT NOT NULL DEFAULT '',
       vi TEXT NOT NULL DEFAULT '',
       example_de TEXT NOT NULL DEFAULT '',
       example_en TEXT NOT NULL DEFAULT '',
       example_vi TEXT NOT NULL DEFAULT '',
       sources_json TEXT NOT NULL DEFAULT '[]',
       seen_count INTEGER NOT NULL DEFAULT 1,
       first_seen_at TEXT NOT NULL,
       last_seen_at TEXT NOT NULL
   );
   ```
2. **Service `backend/app/services/encounter_service.py`**:
   - `record_word_encounter(conn, *, vocab_id=None, lemma="", article="", plural="", pos="", stage_code="A1.1", en="", vi="", example_de="", example_en="", example_vi="", source="learn")`:
     - If `vocab_id` is given (and fields are empty), hydrate from `vocab_items WHERE id = ?`.
     - Compute stable `word_key = f"{article.strip().lower()}:{lemma.strip()}"` (preserving German capitalization on `lemma`). Skip empty `lemma`.
     - Upsert into `encountered_words`: merge `source` (`"learn" | "practice" | "youtube" | "lookup" | "ticker" | "habit"`) into `sources_json` (deduplicated JSON list), increment `seen_count`, update `last_seen_at`, fill any previously blank `en`/`vi`/`example_de`/`vocab_id`.
   - **Auto-record hooks (non-intrusive, 1-line calls)**:
     - `POST /api/vocab/encounter` `{vocab_ids?: list[str], words?: list[dict], source: str = "learn"}` -> records encounters when the user views/remembers words in `LearnStudio` Guided Session (`1. Teach` / `2. Remember`)!
     - Hook into `api_lookup` (`backend/app/main.py` / `lookup_service.py`) when a valid German word with `en` or `vi` meaning is looked up (`source="lookup"`).
     - Hook into `api_vocab_save` (`source="saved"`).
     - Hook into `complete_habit_quiz` (`source="habit"`).
   - **`GET /api/vocab/encountered?search=&filter=all&stage=&limit=200`** (`filter`: `"all" | "weak" | "learned" | "media" | "lookup"`):
     - Builds a unified, deduplicated view across **all words already encountered** (merging `encountered_words` + `user_vocab_mastery` + `immersion_vocab_hits` + `word_lookup_cache` so even words the user encountered BEFORE this table existed show up immediately!):
       - Joins mastery data from `user_vocab_mastery` (`attempts`, `correct_count`, `mastery_score`, `last_reviewed_at`) when `vocab_id` or `(lemma, article)` matches `vocab_items`.
       - Computes `status`: `"mastered"` (`mastery_score >= 0.75`), `"learning"` (`attempts > 0` and `mastery_score < 0.75`, or accuracy < 75%), or `"seen"` (`attempts == 0`).
       - Filters by `search` (case-insensitive substring match against `lemma`, `article + " " + lemma`, `en`, `vi`, or `example_de`), `stage` (optional), and `filter`:
         - `"all"`: everything encountered
         - `"weak"`: items with `attempts > 0 and (mastery_score < 0.65 or correct_count < attempts)` OR items seen `>= 2` times with `0` practice attempts
         - `"learned"`: items from `"learn"` / `"practice"` / `user_vocab_mastery`
         - `"media"`: items from `"youtube"` / `immersion_vocab_hits`
         - `"lookup"`: items from `"lookup"` / `"saved"` / `word_lookup_cache`
       - Sorts by `last_seen_at DESC` (most recently encountered first).
     - Returns:
       `{total, counts: {all, weak, mastered, media, lookup}, items: [{word_key, vocab_id, lemma, article, plural, pos, stage_code, en, vi, example_de, example_en, example_vi, sources: [...], seen_count, attempts, correct_count, mastery_score, status, last_seen_at}]}`
3. **Tests (`backend/tests/test_encountered_words.py`)**:
   - RED -> GREEN tests verifying:
     1. Recording via `POST /api/vocab/encounter` and `/api/lookup` deduplicates by `(article, lemma)`, increments `seen_count`, and merges `sources`.
     2. Existing rows in `user_vocab_mastery` and `immersion_vocab_hits` automatically appear in `GET /api/vocab/encountered` with accurate `status` (`mastered` vs `learning` vs `seen`), `search` filtering (German, English, and Vietnamese queries!), and `filter=weak`.

### Task 2: Frontend "Seen words" Personal Wordbook (`frontend/`)
1. **API Client & Types (`frontend/src/types.ts`, `frontend/src/api/client.ts`)**:
   - Add `EncounteredWordItem`, `EncounteredWordsResponse`, `getEncounteredWords({ search, filter, stage })`, and `recordWordEncounter({ vocab_ids, source })`.
2. **Auto-Record Guided Learn Words (`frontend/src/pages/LearnStudio.tsx`)**:
   - When `activeTeachWord` is displayed in `1. Teach` (or when `handleRemembered` runs), fire-and-forget `void recordWordEncounter({ vocab_ids: [activeTeachWord.id], source: "learn" }).catch(() => undefined)` (deduplicated per session via a `useRef<Set<string>>` so re-renders don't spam requests!).
3. **Dedicated `"Seen words"` Sub-View in `LearnStudio.tsx` (`type StudyView = "guided" | "seen" | "grammar" | "vocab" | "videos" | "reader"`)**:
   - Place `"Seen words"` right next to `"Guided session"` in the study view segmented bar so it's 1 click away!
   - **Single Unified Toolbar Row** (`frontend-design` Law 5):
     - Search input (`aria-label="Search encountered words"`, placeholder `"Search German, English, or Tiếng Việt..."`)
     - Filter `<select>` (`All encountered (${counts.all})`, `Needs review (${counts.weak})`, `Studied & practiced`, `From videos`, `Looked up`)
     - 1 Primary CTA button: `"Drill weak words"` (takes up to 10 weak/unmastered `vocab_id`s—or saves/promotes if needed—and launches `Guided session` or `onStartPractice(activeStage, "stage", focusIds)`!).
   - **Clean Wordbook List / Grid**:
     - Each card displays:
       - `[der/die/das]` color badge (or `pos` label) + bold German `lemma` + `plural`
       - **Listen** (`1.0x`) & **Slow** (`0.75x`) pronunciation buttons
       - Clear **English** + **Tiếng Việt** meaning + German example sentence
       - Subtle plain-text footer line (NO decorative chips/pills!): e.g. `A1.1 · Seen 3x · Video, Learn · 80% accuracy` (or `Seen in Learn · Not practiced yet`) + an interactive **"Practice writing"** toggle/inline input on the card if the user wants to test typing that forgotten word right on the spot!
4. **Tests & Verification**:
   - Add RED -> GREEN unit tests in `frontend/src/pages/LearnStudio.test.tsx` verifying:
     - Viewing `1. Teach` calls `recordWordEncounter` once per word.
     - Switching to `"Seen words"` renders encountered words with DE/EN/VI, filters by search query (e.g. Vietnamese or German), plays TTS, lets user practice typing a forgotten word inline, and launches `"Drill weak words"`.
   - Run all backend & frontend tests, formatters, builds, and UI audits:
     - `cd backend && uv run ruff check --fix -q && uv run ruff format -q && uv run pytest -q --tb=short --no-header`
     - `cd frontend && npx --no-install vitest run && npx --no-install -p typescript tsc --noEmit --pretty false && npm run build && npx --no-install prettier --write src/`
     - `python3 ~/.gemini/skills/ui-ux-pro-max/scripts/ui_audit.py frontend/src`
     - `~/.gemini/skills/impeccable/scripts/impeccable detect frontend/src`
