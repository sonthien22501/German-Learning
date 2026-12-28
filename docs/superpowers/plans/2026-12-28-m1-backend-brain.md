# Milestone 1.1: Local Python Backend Brain Implementation Plan

> **For agentic workers:** Use `auto-ship` (worker dispatch, default) or `executing-plans` (inline fallback).

**Goal:** Build the local FastAPI + SQLite German learning engine (`backend/`) covering A1.1–B2.2 trilingual (DE/EN/VI) curriculum, automatic `[der/die/das]` noun & grammar annotation, unlimited anti-repeat exercises (<3 repeats, fresh variants on mistakes), Revision/Mock/Limit-Test exams, honest German pronunciation diff scoring, and native macOS Anna TTS.
**Architecture:** Single local FastAPI server on `127.0.0.1:8765` backed by SQLite (`deutsch_companion.db`), deterministic offline German NLP/phonetics, native macOS `say`+`ffmpeg` audio synthesis, and optional Gemini API augmentation (`GEMINI_API_KEY`) with seamless offline fallback. Also mounts built `frontend/dist` at `/` when present.
**Tech Stack:** Python 3.13, `uv`, FastAPI, Uvicorn, Pydantic v2, SQLite3, `httpx`, `python-multipart`, `pytest`, `ruff`.
**Spec:** `docs/ARCHITECTURE.md`
**Base SHA:** `725ffa48e8bef0378bb3eab0d659a4db6a2adeb4`
**Complexity:** Medium
**Worker Engine:** gemini-helium-high

## Global Constraints
- Run all commands via `uv` inside `/Users/thiennguyen/teamwork_projects/deutsch-companion/backend`.
- Wrap tests/linters via `/tmp/agy-cmd.log` (`CI=true GIT_TERMINAL_PROMPT=0 ... < /dev/null`).
- Parameterized SQL queries (`?`) exclusively—zero string concatenation.
- Never execute shell commands with `shell=True` (use list args for `say` and `ffmpeg`, sanitize text length <= 300 chars).
- Keep all unit tests 100% deterministic offline (mock or bypass live Gemini HTTP calls in tests; never fail when `GEMINI_API_KEY` is unset).
- Follow `karpathy-guidelines` and strict RED-GREEN TDD.

## Review Focus
1. **Omitted-Article Noun Injection (`Tür offen`)**: Capitalized German nouns without preceding articles (including sentence-initial nouns, plurals, and compound nouns like `Haustür`) must be tagged with `is_noun=True`, exact `article` (`der`/`die`/`das`), and `omitted_article=True`.
2. **Strict Anti-Repeat Invariant (< 3 repeats) & Concept Remediation**: Pulling 25+ exercises in a row must NEVER return the same `question_hash` 3 times, and getting a concept wrong must re-test that `concept_id` using a different vocab/template variant rather than repeating the exact failed question.
3. **Limit-Test Unlock Boundary**: Scoring `< 80%` on a `limit_test` must NOT unlock/master the stage; scoring `>= 80%` must mark the target stage `mastered=True` and unlock both that stage and the next stage in sequence (`A1.1` → `B2.2`).
4. **Honest Pronunciation Trap-Sound Scoring**: Substituting German umlauts/digraphs (`ü`→`u`, `ö`→`o`, `ch`→`k`, `ei`→`ie`, `z`→`s`) must drop the score below 100 and return concrete bilingual EN/VI phonetic tips—never rubber-stamp like Duolingo.
5. **Daemon Snooze Gate & Safe TTS Subprocess**: `POST /api/daemon/snooze` must reject snooze when `words_completed < 3` (`accepted=False`) and accept when `>= 3`; `GET /api/tts` must reject empty or >300 char text with `400` and never allow shell metacharacter injection.

---

### Task 1: Project Scaffold, SQLite Schema & A1.1–B2.2 Trilingual Seed Data

**Files:**
- Create: `backend/pyproject.toml`
- Create: `backend/app/__init__.py`
- Create: `backend/app/db.py`
- Create: `backend/app/seed_data.py`
- Test: `backend/tests/test_db_seed.py`

**Interfaces:**
- Produces:
  - `init_db(db_path: str | Path) -> None`
  - `get_connection(db_path: str | Path) -> sqlite3.Connection` (with `row_factory = sqlite3.Row`, WAL mode, foreign keys ON)
  - `seed_database(conn: sqlite3.Connection) -> None` (idempotent)
  - Tables: `stages`, `grammar_concepts`, `vocab_items`, `exercise_templates`, `user_concept_mastery`, `user_vocab_mastery`, `exercise_history`, `pending_remediation`, `exam_attempts`, `daemon_state`.

- [ ] **Step 1: Initialize `uv` project and write failing test `backend/tests/test_db_seed.py`**
  - Verify `init_db` + `seed_database` creates all 8 stages (`A1.1`, `A1.2`, `A2.1`, `A2.2`, `B1.1`, `B1.2`, `B2.1`, `B2.2`), at least 32 grammar concepts (4 per stage, all with non-empty `title_de`, `title_en`, `title_vi`, `explanation_en`, `explanation_vi`), at least 80 vocab items (every noun has `article in ('der','die','das')` and non-empty `en`/`vi`/`example_de`/`example_en`/`example_vi`), at least 96 exercise templates (3+ variants per grammar concept), and calling `seed_database` twice is idempotent.
- [ ] **Step 2: Verify RED** — Run: `cd backend && CI=true GIT_TERMINAL_PROMPT=0 uv run pytest tests/test_db_seed.py -q --tb=short --no-header < /dev/null > /tmp/agy-cmd.log 2>&1 && echo "✅ PASS" || tail -n 25 /tmp/agy-cmd.log` | Expected: FAIL (`ImportError` / missing module)
- [ ] **Step 3: Implement `backend/app/db.py` and `backend/app/seed_data.py`**
  - Include comprehensive, authentic German A1.1–B2.2 syllabus aligned with *Grammatik aktiv* & Goethe-Zertifikat, with crisp natural Vietnamese + English translations and everyday vocabulary (including `Tür`, `Aufzug`, `Schlüssel`, `Zug`, `Bewerbung`, `Lebenslauf`, `Vertrag`, `Bahnhof`, `Arbeit`, `Termin`, etc.).
- [ ] **Step 4: Verify GREEN & Format** — Run `uv run pytest tests/test_db_seed.py -q` and `uv run ruff check --fix -q && uv run ruff format -q` | Expected: PASS
- [ ] **Step 5: Commit** — `git add backend/ && GIT_EDITOR=true git commit -m "feat(backend): add SQLite schema and A1.1-B2.2 trilingual seed curriculum"`

---

### Task 2: German `[der/die/das]` Noun Tagger & Grammar Highlighter

**Files:**
- Create: `backend/app/nlp/__init__.py`
- Create: `backend/app/nlp/german_tagger.py`
- Test: `backend/tests/test_german_tagger.py`

**Interfaces:**
- Consumes: `get_connection` from `app.db`
- Produces:
  - `annotate_german_text(text: str, conn: sqlite3.Connection | None = None) -> dict` returning `{text: str, tokens: list[dict]}` where each token has `{text, is_noun, lemma, article, plural, omitted_article, grammar_role, en, vi}`.

- [ ] **Step 1: Write failing test `backend/tests/test_german_tagger.py`**
  - Assert `"Tür offen"` tags `"Tür"` with `is_noun=True, lemma="Tür", article="die", omitted_article=True`.
  - Assert `"Die Tür ist offen"` tags `"Die"` with `grammar_role="case_article"` and `"Tür"` with `article="die", omitted_article=False`.
  - Assert `"Ich gehe mit dem Hund in den Park"` tags `"dem"` and `"den"` as `case_article`, `"Hund"` (`der`) and `"Park"` (`der`) with `omitted_article=False`.
  - Assert compound noun `"Haustür"` resolves `article="die"` via right-headed compound suffix match (`tür`).
  - Assert German suffix heuristics resolve unseen nouns (`"Bewerbung"` → `die`, `"Mädchen"` → `das`, `"Optimismus"` → `der`) and connectors (`"weil"`, `"obwohl"`) get `grammar_role="connector"`, and sentence-final separable prefix (`"Der Zug fährt ab"` → `"ab"`) gets `grammar_role="separable_prefix"`.
- [ ] **Step 2: Verify RED** — Run pytest on `tests/test_german_tagger.py` | Expected: FAIL
- [ ] **Step 3: Implement `backend/app/nlp/german_tagger.py`**
  - Embed a 150+ noun core German gender/plural/EN/VI lexicon + merge dynamically with DB `vocab_items`, support inflected/plural lookups, compound right-head matching, suffix rules, determiner lookbehind for `omitted_article`, and grammar role tagging (`case_article`, `connector`, `modal_verb`, `separable_prefix`, `noun`).
- [ ] **Step 4: Verify GREEN & Format** — Run pytest + ruff | Expected: PASS
- [ ] **Step 5: Commit** — `git add backend/app/nlp backend/tests/test_german_tagger.py && GIT_EDITOR=true git commit -m "feat(backend): add German noun article injector and grammar tagger"`

---

### Task 3: Unlimited Anti-Repeat Exercise Engine & Hybrid Gemini Client

**Files:**
- Create: `backend/app/services/__init__.py`
- Create: `backend/app/services/gemini_client.py`
- Create: `backend/app/services/exercise_engine.py`
- Test: `backend/tests/test_exercise_engine.py`

**Interfaces:**
- Consumes: `get_connection` (`app.db`), `annotate_german_text` (`app.nlp.german_tagger`)
- Produces:
  - `GeminiClient.is_enabled() -> bool`
  - `GeminiClient.generate_exercise_variant(concept: dict, excluded_prompts: list[str]) -> dict | None`
  - `get_next_exercise(conn: sqlite3.Connection, stage: str = "A1.1", mode: str = "practice", types: list[str] | None = None, gemini: GeminiClient | None = None) -> dict`
  - `submit_exercise(conn: sqlite3.Connection, payload: dict) -> dict`

- [ ] **Step 1: Write failing test `backend/tests/test_exercise_engine.py`**
  - Test unlimited flow: pull and submit 25 exercises in `A1.1` continuously; assert zero daily cap errors and assert NO `question_hash` appears `>= 3` times across the 25 exercises!
  - Test concept remediation: submit a WRONG answer for a grammar concept (`concept_id`), verify `variant_queued=True`, then fetch subsequent exercises and verify the same `concept_id` returns with a **different `question_hash` / `prompt_de`** (never repeating the exact failed prompt!).
  - Test all 5 exercise types (`article_gender`, `grammar_cloze`, `sentence_order`, `trilingual_translate`, `speaking_repeat`) return valid `annotated_tokens`, `grammar_rule` (with `title_de`/`en`/`vi` and `explanation_en`/`vi`), and umlaut/case-normalized grading in `submit_exercise`.
  - Test SM-2 mastery progression: answering correctly increases `repetitions`, `interval_days`, and `mastery_score` in `user_concept_mastery` / `user_vocab_mastery`.
  - Test `GeminiClient` offline fallback: when `GEMINI_API_KEY` is unset or HTTP fails, engine seamlessly falls back to local templates without raising.
- [ ] **Step 2: Verify RED** — Run pytest on `tests/test_exercise_engine.py` | Expected: FAIL
- [ ] **Step 3: Implement `gemini_client.py` and `exercise_engine.py`**
  - Compute SHA-256 `question_hash` per exercise. Strictly filter out hashes with `shown_count >= 2` (and if all static templates for a concept hit 2, synthesize fresh vocab-substituted variants or call Gemini so the pool never stalls or repeats 3x!).
- [ ] **Step 4: Verify GREEN & Format** — Run pytest + ruff | Expected: PASS
- [ ] **Step 5: Commit** — `git add backend/app/services/gemini_client.py backend/app/services/exercise_engine.py backend/tests/test_exercise_engine.py && GIT_EDITOR=true git commit -m "feat(backend): add unlimited anti-repeat exercise engine and hybrid Gemini client"`

---

### Task 4: Revision, Mock Exam & Limit-Test Service

**Files:**
- Create: `backend/app/services/exam_service.py`
- Test: `backend/tests/test_exam_service.py`

**Interfaces:**
- Consumes: `get_connection`, `annotate_german_text`, `exercise_engine` helpers
- Produces:
  - `start_exam(conn: sqlite3.Connection, stage: str, mode: str) -> dict` (`mode in {"revision", "mock_exam", "limit_test"}`)
  - `submit_exam(conn: sqlite3.Connection, exam_id: str, answers: list[dict]) -> dict`

- [ ] **Step 1: Write failing test `backend/tests/test_exam_service.py`**
  - Test `limit_test` on `A1.1` (or even locked `A2.1`): scoring `70%` (`< 80%`) returns `passed=False, unlocked_next_stage=None` and does NOT mark stage mastered; scoring `90%` (`>= 80%`) returns `passed=True`, marks target stage `mastered=True` and unlocks both target stage and next stage (`A1.2` / `A2.2`)!
  - Test `mock_exam` returns 12 randomized questions with pass threshold `70%` and no duplicate `question_hash` within the exam.
  - Test `revision` prioritizes concepts previously answered wrong in `exercise_history`.
- [ ] **Step 2: Verify RED** — Run pytest on `tests/test_exam_service.py` | Expected: FAIL
- [ ] **Step 3: Implement `backend/app/services/exam_service.py`**
- [ ] **Step 4: Verify GREEN & Format** — Run pytest + ruff | Expected: PASS
- [ ] **Step 5: Commit** — `git add backend/app/services/exam_service.py backend/tests/test_exam_service.py && GIT_EDITOR=true git commit -m "feat(backend): add revision, mock exam, and limit-test skip-ahead service"`

---

### Task 5: Honest German Pronunciation Scorer & Native macOS Anna TTS

**Files:**
- Create: `backend/app/services/pronunciation.py`
- Test: `backend/tests/test_pronunciation.py`

**Interfaces:**
- Produces:
  - `evaluate_pronunciation(target_text: str, spoken_text: str | None = None, audio_bytes: bytes | None = None, filename: str = "audio.webm") -> dict`
  - `synthesize_german_tts(text: str, rate: float = 1.0) -> bytes`
  - `whisper_available() -> bool`

- [ ] **Step 1: Write failing test `backend/tests/test_pronunciation.py`**
  - Exact match `"Die Tür ist offen"` vs `"Die Tür ist offen"` → `overall_score == 100`, all words `status="exact"`.
  - Umlaut error `"Die Tür ist offen"` vs `"Die Tur ist offen"` → `overall_score < 90`, word `"Tür"` flagged `status="close"` with EN & VI phonetic tips mentioning `ü` / rounding lips.
  - `ch`/`k` trap `"Ich möchte Kaffee"` vs `"Ik mochte Kaffee"` → flags `"Ich"` (`ch` tip) and `"möchte"` (`ö` + `ch` tip) with concrete EN & VI explanations.
  - Missing/wrong word `"Der Zug fährt ab"` vs `"Der Zug"` → flags `"fährt"` and `"ab"` as `missed`, `overall_score <= 60`.
  - TTS validation: empty string or >300 chars raises `ValueError`; valid short phrase `"Guten Tag"` produces valid RIFF/WAVE bytes (`b"RIFF"` header) via `say -v Anna` + `ffmpeg` (skip gracefully only if `say` binary missing on non-macOS).
- [ ] **Step 2: Verify RED** — Run pytest on `tests/test_pronunciation.py` | Expected: FAIL
- [ ] **Step 3: Implement `backend/app/services/pronunciation.py`**
  - Implement strict German word alignment + trap-sound analyzer (`ü/u`, `ö/o`, `ä/a`, `ch/k/sch`, `ei/ie`, `z/s`, `ß/s`, `v/f`, `w/v`), optional `faster_whisper` transcription, optional Gemini multimodal audio transcription fallback when audio is provided, and safe list-arg `say -v Anna` + `ffmpeg` WAV synthesis with in-memory LRU cache.
- [ ] **Step 4: Verify GREEN & Format** — Run pytest + ruff | Expected: PASS
- [ ] **Step 5: Commit** — `git add backend/app/services/pronunciation.py backend/tests/test_pronunciation.py && GIT_EDITOR=true git commit -m "feat(backend): add strict German pronunciation scorer and macOS Anna TTS"`

---

### Task 6: FastAPI Application Routes & Full Integration Tests

**Files:**
- Create: `backend/app/main.py`
- Test: `backend/tests/test_api.py`

**Interfaces:**
- Consumes: All modules from Tasks 1–5
- Produces: FastAPI `app` matching every route and JSON key in `docs/ARCHITECTURE.md` (`GET /api/health`, `GET /api/stages`, `GET /api/stages/{code}/curriculum`, `POST /api/annotate`, `GET /api/exercises/next`, `POST /api/exercises/submit`, `POST /api/exams/start`, `POST /api/exams/{exam_id}/submit`, `POST /api/speaking/evaluate`, `GET /api/tts`, `GET /api/daemon/ticker`, `POST /api/daemon/snooze`, `GET /api/stats`).

- [ ] **Step 1: Write failing integration test `backend/tests/test_api.py`** using `fastapi.testclient.TestClient` with an isolated `tmp_path` SQLite DB:
  - Test all 13 endpoints end-to-end: health check, 8 stages, curriculum, `POST /api/annotate` with `"Tür offen"`, exercise next+submit loop, exam start+submit limit-test unlock, speaking evaluate JSON + invalid empty audio handling, TTS WAV response + 400 on >300 chars, daemon ticker rotation, daemon snooze rejection (`words_completed=2` → `accepted=False`) and acceptance (`words_completed=3` → `accepted=True`), and stats accuracy.
- [ ] **Step 2: Verify RED** — Run pytest on `tests/test_api.py` | Expected: FAIL
- [ ] **Step 3: Implement `backend/app/main.py`**
  - Support `DEUTSCH_DB_PATH` env var (default `~/.local/share/deutsch-companion/deutsch_companion.db`), CORS for localhost/127.0.0.1 and `chrome-extension://*`, static mount of `../frontend/dist` at `/` when directory exists (after `/api` routes so SPA fallback never shadows `/api/*`).
- [ ] **Step 4: Verify Full Backend Suite GREEN & Format** — Run `cd backend && CI=true GIT_TERMINAL_PROMPT=0 uv run pytest -q --tb=short --no-header < /dev/null > /tmp/agy-cmd.log 2>&1 && echo "✅ PASS" || tail -n 35 /tmp/agy-cmd.log` and `uv run ruff check --fix -q && uv run ruff format -q` | Expected: PASS
- [ ] **Step 5: Commit** — `git add backend/app/main.py backend/tests/test_api.py && GIT_EDITOR=true git commit -m "feat(backend): wire FastAPI REST routes and integration tests"`

## Worker Handoff
Return a `<200 word` summary: Status, Commit SHAs, Files Changed, Test count & PASS output tail.
