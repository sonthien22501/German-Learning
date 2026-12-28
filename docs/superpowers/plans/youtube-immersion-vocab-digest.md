# Plan: YouTube Immersion Vocab Miner → Learn Digest → Targeted Practice

- **Base SHA**: `e8a4f5e`
- **Branch**: `feat/extension-dock-placement`
- **Complexity**: Medium
- **Worker Engine**: `gemini-helium-high`
- **Surface Mode**: Operate / Read
- **Skills to Follow**: `frontend-design`, `karpathy-guidelines`

## Goal
Automatically mine high-value German vocabulary from every YouTube video the user watches (German, English→German, or Vietnamese→German), summarize those words into a **"From your videos"** Learn digest in the Web Studio, and let the user promote them into targeted **My YouTube words** exercises in 1 click.

## Files to Create / Modify

### Part 1: Backend Schema, Immersion Miner & Targeted Practice (`backend/`)
1. `backend/app/db.py`
   - Add two tables inside `SCHEMA_SQL`:
     ```sql
     CREATE TABLE IF NOT EXISTS watched_videos (
         video_id TEXT PRIMARY KEY,
         title TEXT NOT NULL DEFAULT '',
         cue_count INTEGER NOT NULL DEFAULT 0,
         first_watched_at TEXT NOT NULL,
         last_watched_at TEXT NOT NULL
     );

     CREATE TABLE IF NOT EXISTS immersion_vocab_hits (
         id INTEGER PRIMARY KEY AUTOINCREMENT,
         lemma TEXT NOT NULL,
         article TEXT NOT NULL DEFAULT '',
         plural TEXT NOT NULL DEFAULT '',
         en TEXT NOT NULL DEFAULT '',
         vi TEXT NOT NULL DEFAULT '',
         example_de TEXT NOT NULL DEFAULT '',
         example_en TEXT NOT NULL DEFAULT '',
         example_vi TEXT NOT NULL DEFAULT '',
         video_id TEXT NOT NULL DEFAULT '',
         video_title TEXT NOT NULL DEFAULT '',
         hit_count INTEGER NOT NULL DEFAULT 1,
         distinct_videos INTEGER NOT NULL DEFAULT 1,
         video_ids_json TEXT NOT NULL DEFAULT '[]',
         last_seen_at TEXT NOT NULL,
         UNIQUE(lemma, article)
     );
     ```
2. `backend/app/services/immersion_service.py` (NEW)
   - `record_immersion_cues(conn: sqlite3.Connection, video_id: str | None, video_title: str, enriched_cues: list[dict[str, Any]]) -> int`:
     - No-op if `video_id` is empty/whitespace or `enriched_cues` is empty.
     - Upsert `watched_videos` (increment `cue_count` by number of cues with non-empty `text_de`; update `title` when non-empty; set `last_watched_at`).
     - Iterate over `enriched_cues`: for each token where `token.get("is_noun")` is truthy and `lemma = (token.get("lemma") or token.get("text") or "").strip()` has length >= 3 and `lemma.isalpha()` (skipping trivial stopwords):
       - Normalize `article = (token.get("article") or "").strip().lower()` (`"der"|"die"|"das"|""`).
       - Upsert into `immersion_vocab_hits` keyed by `(lemma, article)` (case-insensitive check on `lower(lemma)` + `article` so `Kaffee` / `kaffee` merge cleanly!):
         - Increment `hit_count` by 1.
         - Merge `video_id` into `video_ids_json` (JSON list of unique IDs) and update `distinct_videos = len(video_ids)`.
         - Preserve/fill non-empty `plural`, `en`, `vi`, and store the cue's `text_de`/`text_en`/`text_vi` as `example_de`/`example_en`/`example_vi` (preferring concise sentences <= 140 chars when filling or upgrading empty examples).
         - Update `video_id`, `video_title` (if non-empty), `last_seen_at`.
     - Commit and return number of recorded hits.
   - `get_immersion_digest(conn: sqlite3.Connection, limit: int = 30, video_id: str | None = None) -> dict[str, Any]`:
     - Query `watched_videos` ordered by `last_watched_at DESC` (limit 20).
     - Query `immersion_vocab_hits` (optionally filtered to rows whose `video_ids_json` contains `video_id` when `video_id` is provided).
     - Cross-check each row against `vocab_items` (`lower(lemma)` + `coalesce(article, '')`) to attach `already_saved: bool` and `vocab_id: str | None`.
     - Sort words: unsaved first (`already_saved ASC`), then `distinct_videos DESC`, then `hit_count DESC`, then `last_seen_at DESC`; slice to `limit`.
     - Return `{total_videos, total_mined_words, saved_count, videos: [...], words: [...]}`.
   - `promote_immersion_words(conn: sqlite3.Connection, words: list[dict[str, str]] | None = None, top_n: int = 10, stage_code: str | None = None) -> dict[str, Any]`:
     - If `words` is provided (list of `{lemma, article?}`), look up matching rows in `immersion_vocab_hits` (or use provided fields) and call `save_vocab_item(conn, ...)` for each.
     - If `words` is None/empty, pick the top `top_n` unsaved mined words from `get_immersion_digest(conn, limit=max(top_n, 1))` and promote each via `save_vocab_item(conn, ...)`.
     - Return `{promoted_count, already_saved_count, vocab_ids: [...], items: [...]}`.
3. `backend/app/services/exercise_engine.py`
   - Add optional `source: str | None = None` parameter to `get_next_exercise(conn, stage="A1.1", mode="practice", types=None, gemini=None, source=None)`.
   - When `source == "youtube"`:
     - Fetch `yt_vocab = conn.execute("SELECT * FROM vocab_items WHERE id LIKE 'yt_%' ORDER BY rowid DESC").fetchall()`.
     - If `yt_vocab` is non-empty, prioritize generating the exercise using `yt_vocab` (passing those vocab rows into the candidate builder for `article_gender`, `grammar_cloze`, `trilingual_translate`, `speaking_repeat`, respecting `allowed_types` and anti-repeat `< 3` hash limit, skipping unrelated stage remediation when `source == "youtube"`!).
     - If `yt_vocab` is empty, gracefully fall back to normal stage exercises.
4. `backend/app/main.py`
   - Add `video_title: str | None = None` to `SubtitleEnrichRequest`.
   - In `api_subtitles_enrich`: if `payload.video_id`, call `record_immersion_cues(conn, payload.video_id, payload.video_title or "", result["cues"])`.
   - Add `source: str | None = Query(default=None)` to `GET /api/exercises/next` and pass `source=source` to `get_next_exercise(...)`.
   - Add endpoints:
     - `GET /api/immersion/digest?limit=30&video_id=` -> `get_immersion_digest(conn, limit=limit, video_id=video_id or None)`
     - `POST /api/immersion/promote` with Pydantic `ImmersionPromoteRequest(words: list[dict[str, str]] | None = None, top_n: int = Field(default=10, ge=1, le=50), stage_code: str | None = None)` -> `promote_immersion_words(...)`.

### Part 2: Extension Video Title Capture (`extension/`)
5. `extension/src/types.ts`, `extension/src/background/serviceWorker.ts`, `extension/src/content/youtubeController.ts`
   - Add optional `videoTitle?: string | null` to `ENRICH_CUES` in `BackgroundRequest` (`types.ts`).
   - Forward `video_title: msg.videoTitle ?? null` in the POST body of `ENRICH_CUES` in `serviceWorker.ts`.
   - In `youtubeController.ts`, extract clean video title `this.deps.doc.title.replace(/\s*-\s*YouTube\s*$/i, "").trim() || null` and include `videoTitle` on both track-based and live-observer `ENRICH_CUES` messages.

### Part 3: Frontend "From Your Videos" Learn Digest & YouTube Practice Focus (`frontend/`)
6. `frontend/src/types.ts` & `frontend/src/api/client.ts`
   - Add TypeScript interfaces: `WatchedVideoSummary`, `ImmersionVocabWord`, `ImmersionDigestResponse`, `ImmersionPromoteResponse`, and `PracticeSource = "stage" | "youtube"`.
   - Update `getNextExercise(stage, mode, types, source?: PracticeSource)` to append `&source=youtube` when `source === "youtube"`.
   - Add `getImmersionDigest(limit?: number, videoId?: string)` (`GET /api/immersion/digest`) and `promoteImmersionWords(payload)` (`POST /api/immersion/promote`).
7. `frontend/src/pages/LearnStudio.tsx`
   - Add a 3rd segmented view button beside `Grammar lessons` and `Vocabulary`: **`From your videos`**!
   - When `From your videos` is active:
     - Fetches `getImmersionDigest(30, selectedVideoId)`.
     - Shows a clean single-row summary (`{total_videos} videos watched · {total_mined_words} words mined`) + primary CTA **`Add top 10 & practice`** (calls `promoteImmersionWords({ top_n: 10, stage_code: activeStage })` and invokes `onStartPractice(activeStage, "youtube")`) + secondary **`Practice saved`** button when `saved_count > 0`.
     - If `videos.length > 0`, displays a compact horizontal filter row (`All videos` + video title pills) to filter words by video.
     - Displays mined German words in a clean responsive grid (`grid-cols-1 sm:grid-cols-2 gap-4`), each showing:
       - Color-coded `[der/die/das]` badge + `lemma` + optional plural
       - Quiet count text: `Seen {hit_count}× · {distinct_videos} video(s)`
       - EN & VI meanings + the real YouTube example sentence (`example_de`, `example_en`, `example_vi`)
       - **Listen** (Anna TTS) button + **Save word** / **Saved** button (calls `promoteImmersionWords({ words: [{ lemma, article }], stage_code: activeStage })`).
     - If `total_mined_words === 0`, displays a helpful calm empty state explaining: *"Watch any German or English YouTube video with the DeutschCompanion extension enabled, and your encountered German vocabulary will appear here automatically."*
8. `frontend/src/pages/PracticeArena.tsx` & `frontend/src/App.tsx`
   - Add optional `practiceSource?: PracticeSource` and `onPracticeSourceChange?: (src: PracticeSource) => void` props to `PracticeArena` (default `"stage"`).
   - Add a clean compact toggle button in `PracticeArena`'s toolbar: `Focus: Stage` / `Focus: YouTube words` (or `<select>`), passing `source` to `getNextExercise(...)`.
   - In `App.tsx`, track `practiceSource` state so clicking **`Add top 10 & practice`** in `LearnStudio` switches straight to `Practice` with `practiceSource = "youtube"`!

## TDD Execution Steps
1. **RED (Backend)**: Add tests in `backend/tests/test_immersion.py` covering:
   - `record_immersion_cues` mines German nouns across 2 watched videos, increments `hit_count` and `distinct_videos`, stores real YouTube example sentences, and skips non-nouns.
   - `POST /api/subtitles/enrich` with `video_id` + `video_title` automatically populates `GET /api/immersion/digest`.
   - `POST /api/immersion/promote` promotes top unsaved words into `vocab_items` + `user_vocab_mastery` idempotently.
   - `GET /api/exercises/next?stage=A1.1&source=youtube` generates exercises targeting promoted `yt_*` vocabulary!
2. **RED (Extension)**: Add test in `extension/tests/youtubeController.test.ts` verifying `videoTitle` (stripped of ` - YouTube`) is passed on `ENRICH_CUES`, and in `extension/tests/serviceWorker.test.ts` verifying `video_title` is posted to `/api/subtitles/enrich`.
3. **RED (Frontend)**: Add tests in `frontend/src/pages/LearnStudio.test.tsx` and `frontend/src/pages/PracticeArena.test.tsx` covering:
   - `LearnStudio` `From your videos` tab renders watched count, mined words, Save word, and `Add top 10 & practice` triggering `promoteImmersionWords` + `onStartPractice(activeStage, "youtube")`.
   - `PracticeArena` passes `source="youtube"` to `getNextExercise` when YouTube focus is active.
4. **GREEN**: Implement all changes cleanly across backend, extension, and frontend.
5. **Verify, Format & Build (All 3 Packages)**:
   - Backend: `cd backend && uv run ruff check --fix -q && uv run ruff format -q && uv run pytest -q --tb=short --no-header`
   - Extension: `cd extension && npx --no-install prettier --write src/ tests/ && npx --no-install -p typescript tsc --noEmit --pretty false && npx --no-install vitest run && npm run build`
   - Frontend: `cd frontend && npx --no-install prettier --write src/ && npx --no-install -p typescript tsc --noEmit --pretty false && npx --no-install vitest run && npm run build`
   - Static UI audits (separate with `;`):
     - `~/.gemini/skills/impeccable/scripts/impeccable detect frontend/src`
     - `python3 ~/.gemini/skills/ui-ux-pro-max/scripts/ui_audit.py frontend/src`
6. **Commit**: Stage modified files (`backend/`, `extension/`, `frontend/`) and commit cleanly on `feat/extension-dock-placement`.

## Review Focus (Top 5 Edge Cases)
1. **Cross-video ranking**: Words seen across multiple videos rank above one-off words, and unsaved words rank above already-saved words.
2. **Zero latency / failure isolation on subtitles**: Mining cues during `/api/subtitles/enrich` is fast SQLite-only work and never breaks enrichment if `video_id` is omitted.
3. **Idempotent promotion**: Promoting the same mined word twice returns `already_saved_count` without creating duplicate `vocab_items`.
4. **Graceful empty fallback**: `GET /api/exercises/next?source=youtube` cleanly falls back to stage vocabulary when no `yt_*` words have been saved yet, never throwing 500.
5. **Dark/Light UI craft**: `From your videos` view uses existing theme tokens (`>= 4.5:1`), `min-h-11` buttons, `gap > 0`, `whitespace-nowrap`, and passes `impeccable detect` + `ui_audit.py` with 0 violations.
