# Milestone 2.1: Backend Subtitle Enrichment & Vocab-Save API

> **For agentic workers:** Use `auto-ship` (worker dispatch, default) or `executing-plans` (inline fallback).

**Goal:** Add SQLite-cached trilingual subtitle enrichment (`POST /api/subtitles/enrich`) and one-click vocabulary saving (`POST /api/vocab/save`) to the FastAPI Local Brain so the Brave YouTube extension can render `[der/die/das]`-annotated 3-language subtitles offline or with Gemini.
**Architecture:** Extend `backend/app/db.py` with a `subtitle_cache` table, add batch translation (`translate_subtitles_batch`) to `GeminiClient`, implement `backend/app/services/subtitle_service.py` (orchestrating `annotate_german_text`, YouTube-provided tracks, SQLite cache, Gemini batching, and deterministic local lexicon gloss fallback), and wire both endpoints plus YouTube-compatible CORS into `backend/app/main.py`.
**Tech Stack:** Python 3.13, FastAPI, Pydantic v2, SQLite, `httpx`, `uv`, `pytest`, `ruff`.
**Spec:** `docs/ARCHITECTURE.md` (Milestone 2)
**Base SHA:** `bf202202e5b7300b8ba1369bffbc1da8a3853e3c`
**Complexity:** Medium
**Worker Engine:** gemini-helium-high

## Global Constraints
- Run all test/lint commands wrapped via `/tmp/agy-cmd.log` (`CI=true GIT_TERMINAL_PROMPT=0 <cmd> < /dev/null > /tmp/agy-cmd.log 2>&1`).
- Use parameterized SQL queries (`?`) exclusively — zero string interpolation in SQL.
- Preserve strict offline usability: when `GEMINI_API_KEY` is unset or Gemini fails, `POST /api/subtitles/enrich` must still return 200 with `[der/die/das]` tokens and deterministic offline EN/VI glosses.
- Never break any existing Milestone 1 tests (`cd backend && uv run pytest -q --tb=short --no-header`).
- Follow `karpathy-guidelines`: surgical diffs, zero orphan code, run `uv run ruff check --fix -q && uv run ruff format -q` before every commit.

## Review Focus
1. **Batch bounds & empty cues:** Batches with `len(cues) > 100` must fail with HTTP 422; whitespace-only cues must return empty `tokens: []` without calling Gemini or polluting `subtitle_cache`.
2. **YouTube track preservation:** If a cue already carries non-empty `text_en` and `text_vi` from YouTube's native tracks, preserve them verbatim (`translation_source: "youtube"`), skipping Gemini and offline gloss; if only one language is missing, fill only the missing one (`translation_source: "mixed"`).
3. **Cache hit & offline-gloss upgrade:** Cached `"gemini"` or `"youtube"` translations must be returned as `translation_source: "cache"` on repeat requests; cached `"offline_gloss"` entries must be upgraded automatically if Gemini is later enabled.
4. **Idempotent `/api/vocab/save`:** Saving a word whose `(lower(lemma), coalesce(article, ''))` already exists in `vocab_items` (seeded or saved) must return `already_saved: true` with the existing `vocab_id` and never insert duplicate rows; invalid `article` (not in `der|die|das|""`) or unknown `stage_code` must return HTTP 422.
5. **CORS & security hygiene:** Keep `allow_origin_regex` restricted to `localhost`, `127.0.0.1`, `chrome-extension://.+`, and `https://www.youtube.com` (never `*` with credentials).

---

### Task 1: SQLite `subtitle_cache` Schema & `GeminiClient.translate_subtitles_batch`

**Files:**
- Modify: `backend/app/db.py`
- Modify: `backend/app/services/gemini_client.py`
- Test: `backend/tests/test_subtitles.py`

**Interfaces:**
- Consumes: `get_connection`, `init_db`, `GeminiClient`
- Produces:
  - Table `subtitle_cache(text_hash TEXT PRIMARY KEY, text_de TEXT NOT NULL, text_en TEXT NOT NULL DEFAULT '', text_vi TEXT NOT NULL DEFAULT '', source TEXT NOT NULL DEFAULT 'offline_gloss', updated_at TEXT NOT NULL)`
  - `GeminiClient.translate_subtitles_batch(self, lines: list[str]) -> dict[str, dict[str, str]] | None` (maps exact input German string -> `{"en": str, "vi": str}`)

- [ ] **Step 1: Write the failing test** in `backend/tests/test_subtitles.py`:
  ```python
  import sqlite3
  from pathlib import Path
  from unittest.mock import patch

  from app.db import get_connection, init_db
  from app.services.gemini_client import GeminiClient


  def test_subtitle_cache_table_created(tmp_path: Path) -> None:
      db_path = tmp_path / "test.db"
      init_db(db_path)
      with get_connection(db_path) as conn:
          row = conn.execute(
              "SELECT name FROM sqlite_master WHERE type='table' AND name='subtitle_cache'"
          ).fetchone()
          assert row is not None


  def test_gemini_translate_subtitles_batch_offline_returns_none() -> None:
      client = GeminiClient(api_key="")
      assert client.translate_subtitles_batch(["Ich lerne Deutsch."]) is None


  def test_gemini_translate_subtitles_batch_parses_json_response() -> None:
      client = GeminiClient(api_key="test-key")
      fake_resp_body = {
          "candidates": [
              {
                  "content": {
                      "parts": [
                          {
                              "text": '{"translations": [{"de": "Ich lerne Deutsch.", "en": "I am learning German.", "vi": "Tôi đang học tiếng Đức."}]}'
                          }
                      ]
                  }
              }
          ]
      }

      class FakeResp:
          def raise_for_status(self) -> None:
              return None

          def json(self) -> dict:
              return fake_resp_body

      with patch("app.services.gemini_client.httpx.post", return_value=FakeResp()):
          result = client.translate_subtitles_batch(["Ich lerne Deutsch."])
      assert result == {
          "Ich lerne Deutsch.": {
              "en": "I am learning German.",
              "vi": "Tôi đang học tiếng Đức.",
          }
      }
  ```
- [ ] **Step 2: Verify RED** — Run: `cd backend && CI=true GIT_TERMINAL_PROMPT=0 uv run pytest tests/test_subtitles.py -q --tb=short --no-header < /dev/null` | Expected: FAIL (`subtitle_cache` missing / `translate_subtitles_batch` not defined).
- [ ] **Step 3: Implement schema & batch method**:
  - In `backend/app/db.py`, add `CREATE TABLE IF NOT EXISTS subtitle_cache (...)` inside `SCHEMA_SQL`.
  - In `backend/app/services/gemini_client.py`, add `translate_subtitles_batch(self, lines: list[str]) -> dict[str, dict[str, str]] | None`:
    - Return `None` immediately if `not self.is_enabled()` or `not lines`.
    - Deduplicate non-empty lines, chunk up to 25 lines per request, request strict JSON `{"translations": [{"de": "...", "en": "...", "vi": "..."}]}`, validate each entry has non-empty strings, return mapping `{de: {"en": en, "vi": vi}}` (or `None` on network/JSON error).
- [ ] **Step 4: Verify GREEN & Format** — Run `pytest tests/test_subtitles.py` + `ruff check --fix -q && ruff format -q` | Expected: PASS.
- [ ] **Step 5: Commit** — `git add backend/app/db.py backend/app/services/gemini_client.py backend/tests/test_subtitles.py && git commit -m "feat(backend): add subtitle_cache schema and Gemini batch translation"`

---

### Task 2: Subtitle Enrichment Service, Vocab Save Service, and FastAPI Routes

**Files:**
- Create: `backend/app/services/subtitle_service.py`
- Modify: `backend/app/main.py`
- Modify: `backend/tests/test_subtitles.py`

**Interfaces:**
- Consumes: `annotate_german_text`, `GeminiClient.translate_subtitles_batch`, `vocab_items`, `user_vocab_mastery`, `subtitle_cache`, `stages`
- Produces:
  - `enrich_subtitles(conn: sqlite3.Connection, cues: list[dict[str, Any]], gemini: GeminiClient | None = None, include_translations: bool = True) -> dict[str, Any]`
  - `save_vocab_item(conn: sqlite3.Connection, payload: dict[str, Any]) -> dict[str, Any]`
  - `POST /api/subtitles/enrich` -> `{video_id: str | None, gemini_enabled: bool, cues: [{index, start_ms, end_ms, text_de, text_en, text_vi, translation_source, tokens: [...]}]}`
  - `POST /api/vocab/save` -> `{vocab_id, already_saved, stage_code, lemma, article, plural, en, vi, example_de, example_en, example_vi}`

- [ ] **Step 1: Write failing tests** in `backend/tests/test_subtitles.py` covering ALL 5 Review Focus items using FastAPI `TestClient`:
  - `test_enrich_subtitles_offline_annotates_nouns_and_builds_gloss`: posts `[{"index": 0, "start_ms": 0, "end_ms": 2500, "text_de": "Ich trinke Kaffee am Tisch."}]` with `GEMINI_API_KEY=""`; asserts 200, noun tokens `Kaffee` (`der`, `omitted_article: True`) and `Tisch` (`der`) are annotated, `text_en` and `text_vi` are non-empty strings, and `translation_source == "offline_gloss"`.
  - `test_enrich_subtitles_preserves_youtube_tracks_and_handles_mixed`: posts cue with `text_en="I drink coffee."`, `text_vi="Tôi uống cà phê."` -> asserts exact strings preserved and `translation_source == "youtube"`; posts cue with `text_en="I drink coffee."`, `text_vi=""` -> asserts `text_en` preserved, `text_vi` filled, `translation_source == "mixed"`.
  - `test_enrich_subtitles_caches_gemini_and_upgrades_offline_gloss`: first call offline stores `offline_gloss`; second call with mocked `GeminiClient` enabled upgrades to `"gemini"`; third call (even with Gemini disabled/spy asserting 0 calls) returns cached translations with `translation_source == "cache"`.
  - `test_enrich_subtitles_rejects_over_100_cues_and_handles_whitespace`: 101 cues -> HTTP 422; whitespace cue `"   "` -> HTTP 200 with `tokens == []`, `text_en == ""`, `text_vi == ""`, `translation_source == "none"`.
  - `test_save_vocab_inserts_new_word_and_deduplicates_idempotently`: saves `{"lemma": "Untertitel", "article": "der", "plural": "Untertitel", "en": "subtitle", "vi": "phụ đề", "example_de": "Der Untertitel hilft."}` -> HTTP 200, `already_saved is False`, row exists in `vocab_items` AND `user_vocab_mastery` (`next_review_at` set); saving again (even lowercase `"untertitel"`) returns `already_saved is True` with same `vocab_id` and count remains 1; invalid `article="xyz"` or unknown `stage_code="C9"` -> HTTP 422.
  - `test_cors_allows_youtube_and_chrome_extension`: OPTIONS preflight with `Origin: https://www.youtube.com` and `Origin: chrome-extension://abcdef123456` both return matching `access-control-allow-origin`.
- [ ] **Step 2: Verify RED** — Run `pytest tests/test_subtitles.py` | Expected: FAIL (404 / ImportError).
- [ ] **Step 3: Implement `backend/app/services/subtitle_service.py` and wire `backend/app/main.py`**:
  - `subtitle_service.py`:
    - Helper `_hash_de(text: str) -> str`: `hashlib.sha256(" ".join(text.split()).lower().encode("utf-8")).hexdigest()`.
    - Local fallback gloss helper `_build_offline_gloss(tokens: list[dict[str, Any]]) -> tuple[str, str]`: combines a compact built-in German high-frequency function-word map (pronouns, common verbs, prepositions, conjunctions, negation -> EN & VI) with token `en`/`vi` already resolved by `annotate_german_text` (or preserves original capitalized/unknown word) so offline mode produces readable gloss lines.
    - `enrich_subtitles(...)`:
      1. For each cue, normalize `text_de = cue["text_de"].strip()`. If empty -> `tokens=[]`, `text_en=""`, `text_vi=""`, `translation_source="none"`.
      2. Run `annotate_german_text(text_de, conn=conn)["tokens"]`.
      3. Check caller-provided `text_en` / `text_vi`. Collect cues still needing EN or VI translation.
      4. Query `subtitle_cache` by `text_hash`. Use cached values when `source != 'offline_gloss'` OR when Gemini is not enabled.
      5. For remaining uncached (or upgradeable `offline_gloss` when Gemini is enabled) unique German texts, call `gemini.translate_subtitles_batch(missing)` once and upsert results into `subtitle_cache` with `source='gemini'`.
      6. For anything still missing, compute `_build_offline_gloss(tokens)` and cache with `source='offline_gloss'` (only if no higher-priority cache row exists).
      7. Determine `translation_source`: `"youtube"` if both came from caller; `"mixed"` if caller provided one and backend filled the other; `"cache"` if filled from non-upgraded cache; `"gemini"` if newly translated via Gemini; `"offline_gloss"` if glossed locally.
    - `save_vocab_item(conn, payload)`:
      - Validate `lemma` non-empty, `article` in `{"der", "die", "das", ""}` (raise `ValueError`), `stage_code` optional (defaults to highest unlocked stage in `stages`, falling back to `"A1.1"`; if provided, verify it exists in `stages`, else raise `ValueError`).
      - Check existing row: `SELECT id, stage_code, lemma, article, plural, en, vi, example_de, example_en, example_vi FROM vocab_items WHERE lower(lemma) = lower(?) AND coalesce(article, '') = ? LIMIT 1`.
      - If found, ensure `user_vocab_mastery` row exists (`INSERT OR IGNORE`) and return `already_saved: True`.
      - Otherwise insert `vocab_items` with `id = f"yt_{uuid.uuid4().hex[:10]}"`, `pos = "noun" if article else "word"`, and upsert `user_vocab_mastery` with `next_review_at = now_iso` so it immediately enters SM-2 review & daemon ticker.
  - `backend/app/main.py`:
    - Update `CORSMiddleware` `allow_origin_regex` to `r"^(https?://(localhost|127\.0\.0\.1)(:\d+)?|chrome-extension://.+|https://www\.youtube\.com)$"`.
    - Add Pydantic models `SubtitleCueInput`, `SubtitleEnrichRequest` (`cues: list[SubtitleCueInput] = Field(..., max_length=100)`), `SaveVocabRequest`.
    - Add `POST /api/subtitles/enrich` and `POST /api/vocab/save` (converting `ValueError` to `HTTPException(status_code=422, detail=str(exc))`).
- [ ] **Step 4: Verify GREEN & Format**:
  - Run full backend test suite: `cd backend && CI=true GIT_TERMINAL_PROMPT=0 uv run pytest -q --tb=short --no-header < /dev/null > /tmp/agy-cmd.log 2>&1 && echo "✅ PASS" || { echo "❌ FAIL:"; tail -n 35 /tmp/agy-cmd.log; exit 1; }`
  - Run formatter/linter: `cd backend && uv run ruff check --fix -q && uv run ruff format -q`
  - Re-verify `pytest` passes with 0 failures.
- [ ] **Step 5: Commit** — `git add backend/app/services/subtitle_service.py backend/app/main.py backend/tests/test_subtitles.py && git commit -m "feat(backend): add /api/subtitles/enrich and /api/vocab/save endpoints"`

## Worker Completion Protocol
Return a `<200 word` summary containing: Status, Commit SHAs, Files Changed, and Test Output tail.
