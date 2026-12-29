# DeutschCompanion — Architecture Cache

## Tech Stack & Surface Roles
- **Local Brain (`backend/`)**: Python 3.13 + FastAPI + SQLite (`deutsch_companion.db`), managed via `uv`, port `127.0.0.1:8765`. Serves REST API + built frontend static bundle (`frontend/dist`) when present. Hybrid AI: local German `[der/die/das]` tagger + local Whisper/phonetic scorer + native macOS `say -v Anna` TTS (`ffmpeg` → WAV) + optional Gemini API (`GEMINI_API_KEY`) for dynamic exercise variants & DE/EN/VI explanations.
- **Study & Exam Web UI (`frontend/`)**: Vite + React 19 + TypeScript + Tailwind CSS v4 (Surface Mode: **Operate**). Supports full studio view (Practice, Roadmap, Exam, Speaking, Textbooks + Grammar/Vocab Resources, Tips & Notes Knowledge Hub) + compact popup view (`/?mode=popup`) with live random tip spotlight.
- **macOS Game-Aware Daemon (`macos-daemon/`)**: Native Swift 6 (`swift build -c release`), `NSStatusItem` menu-bar word ticker, fullscreen/game detector (`NSWorkspace` + `CGWindowListCopyWindowInfo`), click-through corner HUD pill, `WKWebView` popup window, and `launchd` (`KeepAlive: true`) auto-relaunch.
- **Brave YouTube Extension (`extension/`)**: Manifest V3 TypeScript + Vite extension (`extension/dist/` loadable unpacked in `brave://extensions`). Renders 3-language DE/VI/EN parallel subtitles in an external Shadow DOM dock (**Below video** default, **Side panel**, or **On video** overlay with auto-fallback in Fullscreen/Shorts, Dark/Light YouTube theme sync, `[der/die/das]` noun badges, grammar highlights, inline click-to-inspect word drawer, Anna TTS, and 1-click Save to Study Deck).
- **PDF Textbook Ingestor (`backend/app/services/pdf_ingestor.py`, `backend/app/cli_ingest.py`)**: Page-by-page zero-skip SQLite ledger (`textbook_sources`, `textbook_pages`, `textbook_extractions`) for `A1.1.pdf`–`B1.2.pdf` and `Grammatikaktiv.pdf` using PyMuPDF + native macOS Vision `de-DE` OCR / Tesseract fallback + optional Gemini Vision structured extraction.

## Exact Commands (Silent-On-Success Convention)
- **Backend tests**: `cd backend && uv run pytest -q --tb=short --no-header`
- **Backend format/lint**: `cd backend && uv run ruff check --fix -q && uv run ruff format -q`
- **Backend run**: `cd backend && uv run uvicorn app.main:app --host 127.0.0.1 --port 8765`
- **Textbook PDF CLI ingest**: `cd backend && uv run python -m app.cli_ingest --scan --book all --max-pages 10 --verify`
- **Frontend tests**: `cd frontend && npx --no-install vitest run`
- **Frontend typecheck/build**: `cd frontend && npx --no-install -p typescript tsc --noEmit --pretty false && npm run build`
- **Frontend format**: `cd frontend && npx --no-install prettier --write src/`
- **Swift daemon tests**: `cd macos-daemon && swift test`
- **Swift daemon build**: `cd macos-daemon && swift build -c release`
- **Extension tests**: `cd extension && npx --no-install vitest run`
- **Extension typecheck/build**: `cd extension && npx --no-install -p typescript tsc --noEmit --pretty false && npm run build`
- **Extension format**: `cd extension && npx --no-install prettier --write src/ tests/`

## Directory Map
```
deutsch-companion/
├── docs/ARCHITECTURE.md
├── docs/superpowers/plans/
├── backend/
│   ├── pyproject.toml
│   ├── app/
│   │   ├── main.py              # FastAPI app, CORS, static mount, all routes
│   │   ├── cli_ingest.py        # CLI scanner, batch PDF ingestor & zero-skip ledger verifier
│   │   ├── db.py                # SQLite schema, connection helper, seed runner
│   │   ├── seed_data.py         # A1.1..B2.2 stages, grammar concepts, vocab (DE/EN/VI)
│   │   ├── knowledge_seed.py    # 42 DE/EN/VI tips/hacks/false-friends/fun-facts/culture + 25 curated resources
│   │   ├── nlp/german_tagger.py # Noun [der/die/das] injector + grammar role highlighter
│   │   └── services/
│   │       ├── exercise_engine.py   # Unlimited anti-repeat (<3) SM-2 exercise generator
│   │       ├── exam_service.py      # Revision, Mock Exam & Limit-Test (skip-ahead >=80%)
│   │       ├── pronunciation.py     # Whisper/phonetic diff scorer + macOS Anna TTS
│   │       ├── subtitle_service.py  # SQLite-cached 3-lang subtitle enrichment & vocab save
│   │       ├── pdf_ingestor.py      # Zero-skip PDF textbook ingestor, OCR & provenance ledger
│   │       ├── knowledge_service.py # Random tip spotlight, personal notes CRUD & resources directory
│   │       └── gemini_client.py     # Optional Gemini API dynamic variants, translation & Vision
│   └── tests/
├── frontend/
│   ├── src/
│   │   ├── api/client.ts        # Typed fetch client for 127.0.0.1:8765/api/*
│   │   ├── components/          # GermanAnnotatedText, SpeakingLab, UmlautBar, RandomTipSpotlight, ResourcesPanel
│   │   └── pages/               # PracticeArena, Roadmap, ExamCenter, Textbooks, KnowledgeHub, PopupMode
├── extension/
│   ├── manifest.json            # Brave/Chromium Manifest V3 config
│   ├── scripts/build.mjs        # Self-contained MV3 bundle -> extension/dist/
│   ├── src/
│   │   ├── types.ts             # Shared contracts + localhost-only URL guard
│   │   ├── youtube/captionExtractor.ts # json3/XML parser + parallel DE/VI/EN aligner
│   │   ├── background/serviceWorker.ts # Local Brain proxy, LRU cache & TTS bridge
│   │   ├── overlay/SubtitleOverlay.ts  # Shadow DOM 3-lang overlay + word inspector
│   │   ├── content/             # YouTube SPA controller, auto-pause, live fallback
│   │   └── popup/               # Toolbar popup UI & settings
│   └── tests/
└── macos-daemon/
    ├── Package.swift
    ├── Sources/DeutschCompanionCore/  # GameDetector, TriggerEngine, ApiClient (testable)
    ├── Sources/DeutschCompanionDaemon/ # NSApplication, MenuBar, CornerHUD, PopupWebView
    ├── Tests/DeutschCompanionCoreTests/
    └── scripts/                       # install-launchd.sh, uninstall-launchd.sh
```

## Core API Contract (`http://127.0.0.1:8765/api`)
- `GET /api/health` -> `{"status":"ok","stages":8,"gemini_enabled":bool,"whisper_enabled":bool}`
- `GET /api/stages` -> `[{code, title_de, title_en, title_vi, order_index, unlocked, mastered, concept_count, mastered_concepts, vocab_count}]`
- `GET /api/stages/{code}/curriculum` -> `{stage, concepts: [...], vocab: [...]}`
- `POST /api/annotate` `{text}` -> `{text, tokens: [{text, is_noun, lemma, article, plural, omitted_article, grammar_role, en, vi}]}`
- `GET /api/exercises/next?stage=A1.1&mode=practice&types=...&source=youtube&vocab_ids=...` -> `{exercise_id, question_hash, stage, concept_id, exercise_type, prompt_de, prompt_en, prompt_vi, annotated_tokens, options, expected_hint, grammar_rule: {title_de, title_en, title_vi, explanation_en, explanation_vi}}`
- `POST /api/exercises/submit` `{exercise_id, question_hash, concept_id, vocab_id, answer}` -> `{correct, expected_answer, user_answer, explanation_en, explanation_vi, annotated_solution, next_review_days, variant_queued}`
- `POST /api/exams/start` `{stage, mode}` (`revision|mock_exam|limit_test`) -> `{exam_id, stage, mode, pass_threshold, questions: [...]}`
- `POST /api/exams/{exam_id}/submit` `{answers: [{question_id, answer}]}` -> `{exam_id, score_pct, passed, unlocked_next_stage, results: [...]}`
- `POST /api/speaking/evaluate` (multipart `audio` + `target_text`, or JSON `{target_text, spoken_text}` for deterministic test/fallback) -> `{overall_score, transcript, words: [{target, spoken, status, tip_en, tip_vi}], summary_en, summary_vi}`
- `GET /api/tts?text=...&rate=1.0` -> `audio/wav` (macOS `say -v Anna` via `ffmpeg`)
- `GET /api/daemon/ticker` -> `{vocab_id, article, lemma, plural, en, vi, stage, example_de, example_en, example_vi, tip?, snoozed_until, words_completed_since_snooze, required_snooze_words}`
- `POST /api/daemon/snooze` `{minutes, words_completed}` -> `{snoozed_until, accepted, words_completed, required_words}` (server-enforced via `daemon_state.words_completed_since_snooze`)
- `GET /api/habit/quiz?limit=3&stage=` -> `{items: [...], cards: [...], count}` (prioritizes learned SRS + media-seen words, fallback A1–B2 daily survival pack)
- `POST /api/habit/complete` `{vocab_ids, correct_count, source}` -> `{updated_count, words_completed_since_snooze, required_snooze_words, source}`
- `GET /api/habit/wordlist?limit=80&stage=` -> `{items: [...], count}` (inline webpage/email reading immersion wordlist)
- `GET /api/stats` -> `{today_completed, total_completed, mastered_concepts, total_concepts, active_stage, weak_concepts: [...]}`
- `POST /api/subtitles/enrich` `{video_id?, video_title?, cues: [{index, start_ms, end_ms, text_de, text_en?, text_vi?, source_lang?}], include_translations?}` (max 100 cues; supports DE/EN/VI/auto -> German immersion + passive immersion vocab mining) -> `{video_id, gemini_enabled, cues: [{..., translation_source, tokens: [...]}]}`
- `POST /api/lookup` `{word, sentence_de?, sentence_en?, sentence_vi?}` -> `{word, lemma, pos, article, plural, en, vi, note_en, note_vi, source}` (SQLite-cached any-word contextual dictionary)
- `GET /api/immersion/digest?limit=30&video_id=` -> `{total_videos, total_mined_words, saved_count, videos: [...], words: [...]}`
- `POST /api/immersion/promote` `{words?, top_n?: 10, stage_code?}` -> `{promoted_count, already_saved_count, vocab_ids, items}`
- `POST /api/vocab/expand` `{stage_code, topic?, count?: 15}` -> `{stage_code, topic, gemini_enabled, added_count, skipped_duplicates, total_stage_vocab, items}`
- `POST /api/vocab/save` `{lemma, article, plural?, en, vi, stage_code?, example_de?, example_en?, example_vi?}` -> `{vocab_id, already_saved, stage_code, lemma, article, plural, en, vi, example_de, example_en, example_vi}`
- `POST /api/vocab/encounter` `{vocab_ids?, words?, source?}` -> `{recorded}` (logs personal wordbook encounters)
- `GET /api/vocab/encountered?search=&filter=all&stage=&limit=200` -> `{total, counts, items: [...]}` (unified personal wordbook merging Learn, SRS, YouTube media hits, and dictionary lookups)
- `GET /api/textbooks` -> `{books_dir, total_books, total_pages, completed_pages, coverage_pct, books: [...], totals: {...}}`
- `POST /api/textbooks/scan` -> registers `*.pdf` under `DEUTSCH_BOOKS_DIR` (default `German/`) with contiguous `1..total_pages` pending rows
- `GET /api/textbooks/{book_id}/ledger?status=&offset=0&limit=100` -> `{book, total_matching, missing_page_numbers, pages: [...]}`
- `GET /api/textbooks/{book_id}/pages/{page_number}` -> `{..., raw_text, concepts: [...], vocab: [...], exercises: [...]}`
- `POST /api/textbooks/{book_id}/ingest` `{start_page?, end_page?, max_pages?: 5, force?, retry_failed?, use_gemini?}` -> `{book_id, processed: [...], remaining_pending, coverage_pct}`
- `GET /api/knowledge?category=&stage=&search=&pinned_only=false` -> `{total, counts_by_category, items: [...]}`
- `GET /api/knowledge/random?category=&stage=&exclude_id=&pinned_only=false` -> single knowledge item with `[der/die/das]` `annotated_example`
- `POST /api/knowledge`, `PATCH /api/knowledge/{id}`, `DELETE /api/knowledge/{id}` -> personal notes CRUD & universal pinning (`403` on deleting/editing built-in text)
- `GET /api/resources?category=&level=&search=&bookmarked_only=false` -> `{total, counts_by_category, resources: [...]}`
- `POST /api/resources`, `PATCH /api/resources/{id}`, `DELETE /api/resources/{id}` -> curated + custom grammar/vocab/immersion resources CRUD (`http/https` validated)

## Milestone Progress Checklist
- [x] **M1.1**: Local Python Backend Brain (`backend/`) — A1.1–B2.2, `[der/die/das]` tagger, anti-repeat engine, exams, pronunciation, TTS
- [x] **M1.2**: Study, Speaking & Exam Web UI (`frontend/`) — Operate mode, trilingual DE/EN/VI, popup mode, UI verification gates
- [x] **M1.3**: Native Swift macOS Daemon (`macos-daemon/`) — Game-aware triggers, menu-bar ticker, corner HUD, `launchd` install scripts
- [x] **M2**: Brave YouTube 3-Language Parallel Subtitles Extension (`extension/`) + Backend Subtitle Enrichment & Vocab Save API
- [x] **M3**: PDF Textbook Ingestor (`A1.1.pdf`–`B1.2.pdf`, `Grammatikaktiv.pdf` — page-by-page zero-skip ledger, CLI, API & Web UI)
- [x] **M4**: German Knowledge Hub (46 DE/EN/VI tips, grammar hacks, false friends, fun facts, Vietnamese phonetic bridges & email/chat guides + personal notes CRUD), Random Spotlight (Practice, Popup & Daemon ticker), and 25 Curated Grammar/Vocab/Immersion Resources alongside Textbooks
- [x] **M5**: Zero-Bug Full-Repo Audit Hardening (20 fixes across Backend, Frontend, Extension, and Swift Daemon), Habit-Forcing Distraction Interrupter Gate (Facebook/Reddit/TikTok/X/Shorts 2-word quiz unlock), Webpage/Email/Chat Reading Immersion (`Alt+Click` pronunciation + inline hints), No-Subtitle YouTube Active Study Mode, and A0→B2 Daily Survival & Email Reader Studio
