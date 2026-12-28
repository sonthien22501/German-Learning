# Milestone 3 (Backend): PDF Textbook Ingestor & Zero-Skip Ledger Plan

> **For agentic workers:** Use `auto-ship` (worker dispatch, default) or `executing-plans` (inline fallback).

**Goal:** Build a resumable, idempotent, page-by-page zero-skip PDF textbook ingestor for `A1.1.pdf`–`B1.2.pdf` and `Grammatikaktiv.pdf` with SQLite ledger provenance, multi-tier OCR/Vision extraction, REST endpoints, and a CLI runner.

**Architecture:** Extend `backend/app/db.py` with three normalized ledger/provenance tables (`textbook_sources`, `textbook_pages`, `textbook_extractions`) that pre-populate contiguous `1..total_pages` rows on registration so zero pages can ever be silently dropped. Implement `backend/app/services/pdf_ingestor.py` using `pymupdf` for PDF inspection/rendering, `GeminiClient.extract_textbook_page` for optional Vision structured extraction, and an offline macOS Vision (`VNRecognizeTextRequest` `de-DE`) / Tesseract OCR + deterministic German heuristic parser fallback that feeds extracted concepts, vocabulary, and exercises directly into the existing `grammar_concepts`, `vocab_items`, and `exercise_templates` tables. Expose bounded REST endpoints in `backend/app/main.py` and a full-featured CLI in `backend/app/cli_ingest.py`.

**Tech Stack:** Python 3.13, FastAPI, SQLite, PyMuPDF (`pymupdf>=1.25.0`), `httpx`, macOS Vision Framework (Swift CLI helper cached on disk) / Tesseract fallback, `pytest`, `ruff`, `uv`.

**Base SHA:** `cfcd984cc0a54b7e4f4f490589faa7a06e441945`
**Complexity:** Hard
**Worker Engine:** gemini-4-neon-medium

## Global Constraints
- Use parameterized SQL exclusively (`?` placeholders); zero SQL string interpolation.
- Validate all PDF paths strictly resolve inside the configured books root (`DEUTSCH_BOOKS_DIR` or `<repo_root>/German`); reject path traversal (`..`) and symlinks escaping the root.
- Preserve all existing tables, seed data, routes, and passing backend tests; do NOT commit large PDFs or `.db` files.
- Wrap all test/lint/build commands via `/tmp/agy-cmd.log` (silent-on-success) and run `cd backend && uv run ruff check --fix -q && uv run ruff format -q` after GREEN before committing.
- Never hardcode `GEMINI_API_KEY` or require network calls in unit tests; all unit tests must run 100% deterministically offline using synthetic PyMuPDF-generated test PDFs and injected mock OCR/Gemini callables.

## Review Focus
1. **Zero-skip contiguous ledger invariant:** Registering a `N`-page PDF pre-populates `1..N` rows in `textbook_pages`; blank/cover pages become `no_content` and OCR/parse errors become `failed` — never deleted or skipped — and `verify_ledger_integrity` detects any missing page gap.
2. **Idempotent re-ingestion:** Running `scan` twice or `ingest_page(..., force=True)` twice produces zero duplicate rows in `vocab_items`, `grammar_concepts`, `exercise_templates`, or `textbook_extractions`.
3. **Path traversal & input boundary guards:** Symlinks/paths outside `books_dir` are ignored/rejected; invalid `book_id` returns `404`; out-of-range `page_number` (`<=0` or `>total_pages`) returns `404`; HTTP `max_pages > 25` or `< 1` returns `422`.
4. **Multi-level stage inference & FK safety (`Grammatikaktiv.pdf`):** Page headers mentioning `A1`, `A2`, `B1`, `A1.2`, `B1.2` map strictly to valid `stages.code` values (`A1.1`..`B2.2`) so foreign keys never fail even on unexpected text.
5. **Per-page fault isolation & retry:** If page 2 of a 3-page batch raises an OCR/extraction error, page 2 is marked `status='failed'` with `error_message`, pages 1 and 3 still commit cleanly, and `retry_failed=True` retries only page 2.

---

### Task 1: Dependency Setup & Zero-Skip SQLite Ledger Schema

**Files:**
- Modify: `backend/pyproject.toml`
- Modify: `backend/app/db.py`
- Test: `backend/tests/test_pdf_ingestor.py`

**Interfaces:**
- Consumes: `backend/app/db.py` (`SCHEMA_SQL`, `init_db`, `get_connection`)
- Produces: SQLite tables `textbook_sources`, `textbook_pages`, `textbook_extractions` + indexes `idx_textbook_pages_book_status`, `idx_textbook_extractions_book_page`

- [ ] **Step 1: Add `pymupdf>=1.25.0` to `backend/pyproject.toml`** and sync environment (`cd backend && uv sync`).
- [ ] **Step 2: Write the failing schema test** in `backend/tests/test_pdf_ingestor.py`:
  ```python
  from app.db import get_connection, init_db


  def test_textbook_ledger_tables_exist(tmp_path):
      db_path = tmp_path / "test.db"
      init_db(db_path)
      conn = get_connection(db_path)
      tables = {
          row["name"]
          for row in conn.execute(
              "SELECT name FROM sqlite_master WHERE type='table'"
          ).fetchall()
      }
      assert {"textbook_sources", "textbook_pages", "textbook_extractions"} <= tables
      conn.close()
  ```
- [ ] **Step 3: Verify RED** — Run: `cd backend && CI=true GIT_TERMINAL_PROMPT=0 uv run pytest -q --tb=short --no-header tests/test_pdf_ingestor.py < /dev/null > /tmp/agy-cmd.log 2>&1 && echo "✅ PASS" || { echo "❌ FAIL:"; tail -n 25 /tmp/agy-cmd.log; exit 1; }` | Expected: FAIL (`AssertionError`).
- [ ] **Step 4: Add tables to `SCHEMA_SQL` in `backend/app/db.py`**:
  - `textbook_sources(id TEXT PRIMARY KEY, filename TEXT NOT NULL UNIQUE, file_path TEXT NOT NULL, file_sha256 TEXT NOT NULL DEFAULT '', default_stage_code TEXT NOT NULL REFERENCES stages(code), book_kind TEXT NOT NULL DEFAULT 'coursebook', total_pages INTEGER NOT NULL DEFAULT 0, registered_at TEXT NOT NULL, updated_at TEXT NOT NULL)`
  - `textbook_pages(id INTEGER PRIMARY KEY AUTOINCREMENT, book_id TEXT NOT NULL REFERENCES textbook_sources(id) ON DELETE CASCADE, page_number INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'pending', extraction_method TEXT NOT NULL DEFAULT '', detected_stage_code TEXT NOT NULL DEFAULT '', chapter_label TEXT NOT NULL DEFAULT '', raw_text TEXT NOT NULL DEFAULT '', page_hash TEXT NOT NULL DEFAULT '', concepts_count INTEGER NOT NULL DEFAULT 0, vocab_count INTEGER NOT NULL DEFAULT 0, exercises_count INTEGER NOT NULL DEFAULT 0, error_message TEXT NOT NULL DEFAULT '', processed_at TEXT, UNIQUE(book_id, page_number))`
  - `textbook_extractions(id INTEGER PRIMARY KEY AUTOINCREMENT, book_id TEXT NOT NULL REFERENCES textbook_sources(id) ON DELETE CASCADE, page_number INTEGER NOT NULL, item_type TEXT NOT NULL, item_id TEXT NOT NULL, created_at TEXT NOT NULL, UNIQUE(book_id, page_number, item_type, item_id))`
  - Add indexes `idx_textbook_pages_book_status ON textbook_pages(book_id, status)` and `idx_textbook_extractions_book_page ON textbook_extractions(book_id, page_number)`.
- [ ] **Step 5: Verify GREEN & Format** — Run pytest on `tests/test_pdf_ingestor.py` + `uv run ruff check --fix -q && uv run ruff format -q` | Expected: PASS.
- [ ] **Step 6: Commit** — `git add backend/pyproject.toml backend/uv.lock backend/app/db.py backend/tests/test_pdf_ingestor.py && git commit -m "feat(backend): add pymupdf dependency and textbook zero-skip ledger schema"`

---

### Task 2: Gemini Vision Page Extractor in `GeminiClient`

**Files:**
- Modify: `backend/app/services/gemini_client.py`
- Test: `backend/tests/test_pdf_ingestor.py`

**Interfaces:**
- Consumes: `GeminiClient._endpoint()`, `GeminiClient._extract_json_object()`, `GeminiClient.is_enabled()`
- Produces: `GeminiClient.extract_textbook_page(self, image_bytes: bytes, *, book_name: str, page_number: int, default_stage_code: str, book_kind: str = "coursebook", mime_type: str = "image/jpeg") -> dict[str, Any] | None`

- [ ] **Step 1: Write failing tests** in `backend/tests/test_pdf_ingestor.py`:
  - `test_gemini_extract_textbook_page_disabled_returns_none`: `GeminiClient(api_key="").extract_textbook_page(b"img", book_name="A1.1.pdf", page_number=1, default_stage_code="A1.1") is None`.
  - `test_gemini_extract_textbook_page_parses_structured_json`: monkeypatch `httpx.post` to return a valid Gemini response JSON containing `raw_text`, `chapter_label`, `detected_stage_code`, `has_learning_content`, `concepts`, `vocab`, `exercises`; verify normalized dict output and verify malformed JSON or HTTP errors safely return `None`.
- [ ] **Step 2: Verify RED** — Run pytest | Expected: FAIL (`AttributeError: 'GeminiClient' object has no attribute 'extract_textbook_page'`).
- [ ] **Step 3: Implement `extract_textbook_page` in `backend/app/services/gemini_client.py`**:
  - Send inline base64 image + concise German textbook extraction prompt asking for strict JSON: `{raw_text, chapter_label, detected_stage_code, has_learning_content, concepts: [{title_de, title_en, title_vi, explanation_en, explanation_vi, formula, examples}], vocab: [{lemma, article, plural, pos, en, vi, example_de, example_en, example_vi}], exercises: [{exercise_type, prompt_de, prompt_en, prompt_vi, expected_answer, expected_hint, options}]}`.
  - Use `timeout=45.0`, `temperature=0.1`, `responseMimeType: "application/json"`.
  - Validate & normalize returned lists/types; on any `httpx.HTTPError`, timeout, or invalid payload, return `None` cleanly.
- [ ] **Step 4: Verify GREEN & Format** — Run pytest + ruff | Expected: PASS.
- [ ] **Step 5: Commit** — `git add backend/app/services/gemini_client.py backend/tests/test_pdf_ingestor.py && git commit -m "feat(backend): add Gemini Vision textbook page extractor with offline fallback"`

---

### Task 3: Core PDF Textbook Ingestor & Zero-Skip Ledger Service

**Files:**
- Create: `backend/app/services/pdf_ingestor.py`
- Test: `backend/tests/test_pdf_ingestor.py`

**Interfaces:**
- Consumes: `pymupdf`, `app.db`, `app.nlp.german_tagger.annotate_german_text`, `app.services.gemini_client.GeminiClient`, `app.services.subtitle_service._OFFLINE_GLOSS` (reuse existing gloss map via helper import or small shared dict — follow reuse ladder!)
- Produces:
  - `resolve_books_dir(override: str | Path | None = None) -> Path`
  - `infer_book_metadata(filename: str) -> tuple[str, str, str]` (`book_id`, `default_stage_code`, `book_kind`)
  - `detect_page_stage(text: str, default_stage_code: str, valid_stages: set[str]) -> str`
  - `parse_page_text_offline(text: str, *, book_id: str, page_number: int, stage_code: str, book_kind: str) -> dict[str, Any]`
  - `run_local_ocr(image_bytes: bytes) -> tuple[str, str]` (`(text, method)` trying cached macOS Vision Swift binary -> `tesseract` -> `("", "none")`)
  - `discover_and_register_books(conn: sqlite3.Connection, books_dir: str | Path | None = None) -> dict[str, Any]`
  - `ingest_page(conn: sqlite3.Connection, book_id: str, page_number: int, *, force: bool = False, use_gemini: bool = False, gemini_client: GeminiClient | None = None, ocr_fn: Callable[[bytes], tuple[str, str]] | None = None) -> dict[str, Any]`
  - `ingest_book_batch(conn: sqlite3.Connection, book_id: str, *, start_page: int | None = None, end_page: int | None = None, max_pages: int = 10, retry_failed: bool = False, force: bool = False, use_gemini: bool = False, gemini_client: GeminiClient | None = None, ocr_fn: Callable[[bytes], tuple[str, str]] | None = None) -> dict[str, Any]`
  - `get_ledger_summary(conn: sqlite3.Connection, books_dir: str | Path | None = None) -> dict[str, Any]`
  - `get_book_ledger(conn: sqlite3.Connection, book_id: str, *, status: str | None = None, offset: int = 0, limit: int = 100) -> dict[str, Any]`
  - `get_page_detail(conn: sqlite3.Connection, book_id: str, page_number: int) -> dict[str, Any]`
  - `verify_ledger_integrity(conn: sqlite3.Connection, book_id: str | None = None) -> dict[str, Any]`

- [ ] **Step 1: Write comprehensive failing unit tests** in `backend/tests/test_pdf_ingestor.py` covering ALL 5 Review Focus items using `pymupdf.open()` to create real multi-page synthetic PDFs in `tmp_path`:
  1. `test_discover_registers_contiguous_zero_skip_ledger`: creates `A1.1.pdf` (3 pages) + `Grammatikaktiv.pdf` (2 pages) + a symlink pointing outside `books_dir` (must be ignored); verifies `discover_and_register_books` creates exact `1..3` and `1..2` pending rows with 0 gaps, and running `discover_and_register_books` a second time is idempotent.
  2. `test_ingest_embedded_text_and_blank_no_content`: page 1 has German chapter heading `"Kapitel 1: Im Café"`, grammar rule `"Grammatik: Artikel im Nominativ"`, vocab lines `"der Kaffee, -s"`, `"die Rechnung, -en"`, `"das Wasser"` + example sentence; page 2 is blank; page 3 is scanned image-only (0 text) handled via injected `ocr_fn`. Asserts page 1 → `status='extracted'`, `extraction_method='pymupdf_text'`, populates `grammar_concepts`, `vocab_items`, `exercise_templates`, `textbook_extractions`; page 2 → `status='no_content'`; page 3 → `status='extracted'`, `extraction_method='macos_vision'` (from mock `ocr_fn`).
  3. `test_reingest_force_is_idempotent_no_duplicates`: runs `ingest_page(..., force=True)` twice on page 1 and verifies counts in `grammar_concepts`, `vocab_items`, `exercise_templates`, and `textbook_extractions` do NOT grow.
  4. `test_grammatikaktiv_stage_detection_and_fk_safety`: page text with `"Niveau B1"` or `"A2.2"` maps to valid `stages.code` (`B1.1` / `A2.2`); unrecognized `"C2"` safely falls back to `default_stage_code` without FK failure.
  5. `test_batch_fault_isolation_and_retry_failed`: mock `ocr_fn` raises `RuntimeError("ocr crash")` on page 2 only; `ingest_book_batch` processes pages 1..3, marks page 2 `failed` with `error_message`, commits pages 1 & 3, and subsequent `ingest_book_batch(..., retry_failed=True)` with fixed `ocr_fn` retries ONLY page 2 and reaches `100.0%` coverage with `0` gaps in `verify_ledger_integrity`.
  6. `test_verify_ledger_integrity_detects_manual_gap`: deleting page 2 from `textbook_pages` makes `verify_ledger_integrity` report `valid=False` and `missing_page_numbers=[2]`.
- [ ] **Step 2: Verify RED** — Run pytest | Expected: FAIL (`ModuleNotFoundError: No module named 'app.services.pdf_ingestor'`).
- [ ] **Step 3: Implement `backend/app/services/pdf_ingestor.py`**:
  - **Filename stage mapping**: `A1.1.pdf` → `("a1-1", "A1.1", "coursebook")`, `A1.2.pdf` → `("a1-2", "A1.2", "coursebook")`, ..., `B1.2.pdf` → `("b1-2", "B1.2", "coursebook")`, `Grammatikaktiv.pdf` → `("grammatikaktiv", "A1.1", "grammar_workbook")`. Generic fallback regex for `([AB][12]\.[12])` or `([AB][12])` (mapping `A1`→`A1.1`, `A2`→`A2.1`, `B1`→`B1.1`, `B2`→`B2.1`).
  - **Path safety**: resolve `books_dir.resolve()`, accept only `*.pdf` files whose `p.resolve().is_relative_to(root_resolved)`.
  - **macOS Vision OCR helper (`_run_macos_vision_ocr`)**:
    - On `sys.platform == "darwin"`, compile a tiny ~35-line Swift source once into `<tempdir>/deutsch-vision-ocr-v1` (using `swiftc -O` with `Vision` + `AppKit`/`CoreGraphics`, configuring `request.recognitionLevel = .accurate`, `request.recognitionLanguages = ["de-DE", "en-US"]`, `request.usesLanguageCorrection = true`) and invoke it on a temporary PNG file with `timeout=30`. If compilation/execution fails, fall back cleanly to `tesseract` (`deu+eng` if `deu` listed, else `eng`).
  - **Offline German parser (`parse_page_text_offline`)**:
    - Extracts chapter label (`Kapitel|Lektion|Einheit|Modul|Übung|Thema` line).
    - Extracts explicit article-noun pairs `(der|die|das)\s+([A-ZÄÖÜ][a-zäöüß]{2,})(?:\s*,\s*(-?[a-zäöüß¨]+))?` (excluding stop-words/sentence starters where false positive) and cross-checks with `annotate_german_text` + offline gloss dictionary for EN/VI hints (falling back cleanly to `"[DE] <lemma>"` when offline gloss doesn't know the word yet, marked cleanly so Gemini enrichment can upgrade it later).
    - Extracts grammar concepts when grammar headers (`Grammatik`, `Regel`, `Nominativ`, `Akkusativ`, `Dativ`, `Genitiv`, `Perfekt`, `Präteritum`, `Modalverben`, `Nebensätze`, `Wechselpräpositionen`, `Konjunktiv`, `Passiv`, `Artikel`, `Verben`, `Adjektive`, `Pronomen`, `Satzbau`, `Trennbare`) or `book_kind == "grammar_workbook"` with substantive lines appear.
    - Generates deterministic IDs (`tb_<book_id>_p<page:04d>_c<idx>`, `tb_v_<book_id>_<slug>`, `tb_<book_id>_p<page:04d>_e<idx>`) and upserts (`INSERT ... ON CONFLICT DO UPDATE` / dedupe on `(stage_code, lower(lemma), article)` for `vocab_items`).
    - When `force=True`, removes stale `textbook_extractions` links for `(book_id, page_number)` and removes orphaned page-specific `exercise_templates`/`grammar_concepts` created exclusively by that page before re-inserting, ensuring zero duplicates!
    - Always commits per-page inside `ingest_book_batch` so crashes/interrupts lose zero completed pages.
- [ ] **Step 4: Verify GREEN & Format** — Run pytest + ruff | Expected: PASS.
- [ ] **Step 5: Commit** — `git add backend/app/services/pdf_ingestor.py backend/tests/test_pdf_ingestor.py && git commit -m "feat(backend): implement zero-skip PDF textbook ingestor with offline OCR and provenance ledger"`

---

### Task 4: REST API Endpoints in `backend/app/main.py`

**Files:**
- Modify: `backend/app/main.py`
- Test: `backend/tests/test_pdf_ingestor.py`

**Interfaces:**
- Consumes: `app.services.pdf_ingestor` (`discover_and_register_books`, `get_ledger_summary`, `get_book_ledger`, `get_page_detail`, `ingest_book_batch`, `verify_ledger_integrity`)
- Produces HTTP endpoints:
  - `GET /api/textbooks`
  - `POST /api/textbooks/scan`
  - `GET /api/textbooks/{book_id}/ledger?status=&offset=0&limit=100`
  - `GET /api/textbooks/{book_id}/pages/{page_number}`
  - `POST /api/textbooks/{book_id}/ingest`

- [ ] **Step 1: Write failing FastAPI `TestClient` tests** in `backend/tests/test_pdf_ingestor.py`:
  - `test_api_textbooks_scan_ledger_ingest_and_page_detail`: sets `DEUTSCH_DB_PATH` + `DEUTSCH_BOOKS_DIR` to `tmp_path` with a synthetic 3-page `A1.1.pdf`; tests `POST /api/textbooks/scan` (200, 1 book, 3 pending pages), `GET /api/textbooks` (200), `POST /api/textbooks/a1-1/ingest` with `{"max_pages": 3}` (200, 100% coverage, 0 gaps), `GET /api/textbooks/a1-1/ledger?status=extracted` (200), and `GET /api/textbooks/a1-1/pages/1` (200, includes `raw_text`, `concepts`, `vocab`, `exercises`).
  - `test_api_textbooks_error_bounds`: unknown `book_id` → `404`; `page_number=0` or `page_number=999` → `404`; `POST /api/textbooks/a1-1/ingest` with `{"max_pages": 100}` → `422`; invalid `status` filter → `422`.
- [ ] **Step 2: Verify RED** — Run pytest | Expected: FAIL (`404 Not Found`).
- [ ] **Step 3: Wire Pydantic request model `TextbookIngestRequest` and the 5 routes into `backend/app/main.py`** (placed BEFORE the static frontend catch-all mount at the bottom of `main.py`!):
  - `TextbookIngestRequest(start_page: int | None = Field(default=None, ge=1), end_page: int | None = Field(default=None, ge=1), max_pages: int = Field(default=5, ge=1, le=25), force: bool = False, retry_failed: bool = False, use_gemini: bool = False)`.
  - Validate `end_page >= start_page` if both provided (`422` otherwise).
  - Validate `status` query param in `{None, "", "pending", "extracted", "no_content", "failed"}` (`422` otherwise).
  - Convert `KeyError` / `LookupError` from service layer into clean `HTTPException(status_code=404, detail=...)`.
- [ ] **Step 4: Verify GREEN & Format** — Run full backend test suite (`cd backend && uv run pytest -q --tb=short --no-header`) + ruff | Expected: PASS (all existing + new tests green).
- [ ] **Step 5: Commit** — `git add backend/app/main.py backend/tests/test_pdf_ingestor.py && git commit -m "feat(backend): add REST API endpoints for PDF textbook scanning, ledger, and ingestion"`

---

### Task 5: CLI Runner `backend/app/cli_ingest.py`

**Files:**
- Create: `backend/app/cli_ingest.py`
- Test: `backend/tests/test_pdf_ingestor.py`

**Interfaces:**
- Consumes: `app.db.init_db`, `app.db.seed_database`, `app.db.get_connection`, `app.services.pdf_ingestor.*`
- Produces: `main(argv: list[str] | None = None) -> int` executable via `uv run python -m app.cli_ingest`

- [ ] **Step 1: Write failing CLI tests** in `backend/tests/test_pdf_ingestor.py`:
  - `test_cli_scan_ingest_and_verify`: calls `cli_ingest.main(["--db", str(db_path), "--books-dir", str(books_dir), "--scan", "--book", "a1-1", "--pages", "1-3", "--verify", "--strict-complete"])` and asserts exit code `0`; tests `--verify --strict-complete` on a book with pending pages returns exit code `2`.
- [ ] **Step 2: Verify RED** — Run pytest | Expected: FAIL (`ModuleNotFoundError`).
- [ ] **Step 3: Implement `backend/app/cli_ingest.py`**:
  - Supports `--db`, `--books-dir`, `--scan`, `--book <id|all>`, `--pages <start>-<end>`, `--max-pages <N>`, `--all`, `--use-gemini`, `--retry-failed`, `--force`, `--verify`, `--strict-complete`.
  - Prints concise per-book ledger table (book, stage, total, extracted, no_content, failed, pending, gaps, coverage %).
  - Exits `0` on success, `2` on `--verify` gap detection or `--strict-complete` with remaining pending/failed pages, `1` on invalid arguments.
- [ ] **Step 4: Verify GREEN & Format** — Run full backend test suite + ruff | Expected: PASS.
- [ ] **Step 5: Commit** — `git add backend/app/cli_ingest.py backend/tests/test_pdf_ingestor.py && git commit -m "feat(backend): add CLI runner for textbook PDF scanning, batch ingestion, and ledger verification"`

---

## Worker Verification & Return Contract
After all 5 tasks pass:
1. Run full backend test suite silently:
   `cd backend && CI=true GIT_TERMINAL_PROMPT=0 uv run pytest -q --tb=short --no-header < /dev/null > /tmp/agy-cmd.log 2>&1 && echo "✅ PASS" || { echo "❌ FAIL:"; tail -n 35 /tmp/agy-cmd.log; exit 1; }`
2. Run formatter & linter silently:
   `cd backend && uv run ruff check --fix -q && uv run ruff format -q`
3. Return a `<200 word` summary: Status, Commit SHAs, Files Changed, Test count/result.
