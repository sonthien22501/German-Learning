# DeutschCompanion — Architecture Cache

## Tech Stack & Surface Roles
- **Local Brain (`backend/`)**: Python 3.13 + FastAPI + SQLite (`deutsch_companion.db`), managed via `uv`, port `127.0.0.1:8765`. Serves REST API + built frontend static bundle (`frontend/dist`) when present. Hybrid AI: local German `[der/die/das]` tagger + local Whisper/phonetic scorer + native macOS `say -v Anna` TTS (`ffmpeg` → WAV) + optional Gemini API (`GEMINI_API_KEY`) for dynamic exercise variants & DE/EN/VI explanations.
- **Study & Exam Web UI (`frontend/`)**: Vite + React 19 + TypeScript + Tailwind CSS v4 (Surface Mode: **Operate**). Supports full studio view + compact popup view (`/?mode=popup`).
- **macOS Game-Aware Daemon (`macos-daemon/`)**: Native Swift 6 (`swift build -c release`), `NSStatusItem` menu-bar word ticker, fullscreen/game detector (`NSWorkspace` + `CGWindowListCopyWindowInfo`), click-through corner HUD pill, `WKWebView` popup window, and `launchd` (`KeepAlive: true`) auto-relaunch.
- **Future Milestones**: `extension/` (Milestone 2: Brave YouTube 3-language DE/VI/EN parallel subtitles + `[der/die/das]` & grammar highlights), PDF Ingestor (Milestone 3: `A1.1.pdf`–`B1.2.pdf` + `Grammatikaktiv.pdf`).

## Exact Commands (Silent-On-Success Convention)
- **Backend tests**: `cd backend && uv run pytest -q --tb=short --no-header`
- **Backend format/lint**: `cd backend && uv run ruff check --fix -q && uv run ruff format -q`
- **Backend run**: `cd backend && uv run uvicorn app.main:app --host 127.0.0.1 --port 8765`
- **Frontend tests**: `cd frontend && npx --no-install vitest run`
- **Frontend typecheck/build**: `cd frontend && npx --no-install -p typescript tsc --noEmit --pretty false && npm run build`
- **Frontend format**: `cd frontend && npx --no-install prettier --write src/`
- **Swift daemon tests**: `cd macos-daemon && swift test`
- **Swift daemon build**: `cd macos-daemon && swift build -c release`

## Directory Map
```
deutsch-companion/
├── docs/ARCHITECTURE.md
├── docs/superpowers/plans/
├── backend/
│   ├── pyproject.toml
│   ├── app/
│   │   ├── main.py              # FastAPI app, CORS, static mount, all routes
│   │   ├── db.py                # SQLite schema, connection helper, seed runner
│   │   ├── seed_data.py         # A1.1..B2.2 stages, grammar concepts, vocab (DE/EN/VI)
│   │   ├── nlp/german_tagger.py # Noun [der/die/das] injector + grammar role highlighter
│   │   └── services/
│   │       ├── exercise_engine.py # Unlimited anti-repeat (<3) SM-2 exercise generator
│   │       ├── exam_service.py    # Revision, Mock Exam & Limit-Test (skip-ahead >=80%)
│   │       ├── pronunciation.py   # Whisper/phonetic diff scorer + macOS Anna TTS
│   │       └── gemini_client.py   # Optional Gemini API dynamic variants (offline fallback)
│   └── tests/
├── frontend/
│   ├── src/
│   │   ├── api/client.ts        # Typed fetch client for 127.0.0.1:8765/api/*
│   │   ├── components/          # GermanAnnotatedText, ExerciseCard, SpeakingLab, Nav
│   │   └── pages/               # PracticeArena, Roadmap, ExamCenter, PopupMode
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
- `GET /api/exercises/next?stage=A1.1&mode=practice&types=...` -> `{exercise_id, question_hash, stage, concept_id, exercise_type, prompt_de, prompt_en, prompt_vi, annotated_tokens, options, expected_hint, grammar_rule: {title_de, title_en, title_vi, explanation_en, explanation_vi}}`
- `POST /api/exercises/submit` `{exercise_id, question_hash, concept_id, vocab_id, answer}` -> `{correct, expected_answer, user_answer, explanation_en, explanation_vi, annotated_solution, next_review_days, variant_queued}`
- `POST /api/exams/start` `{stage, mode}` (`revision|mock_exam|limit_test`) -> `{exam_id, stage, mode, pass_threshold, questions: [...]}`
- `POST /api/exams/{exam_id}/submit` `{answers: [{question_id, answer}]}` -> `{exam_id, score_pct, passed, unlocked_next_stage, results: [...]}`
- `POST /api/speaking/evaluate` (multipart `audio` + `target_text`, or JSON `{target_text, spoken_text}` for deterministic test/fallback) -> `{overall_score, transcript, words: [{target, spoken, status, tip_en, tip_vi}], summary_en, summary_vi}`
- `GET /api/tts?text=...&rate=1.0` -> `audio/wav` (macOS `say -v Anna` via `ffmpeg`)
- `GET /api/daemon/ticker` -> `{vocab_id, article, lemma, plural, en, vi, stage, example_de, example_en, example_vi}`
- `POST /api/daemon/snooze` `{minutes, words_completed}` -> `{snoozed_until, accepted, required_words}`
- `GET /api/stats` -> `{today_completed, total_completed, mastered_concepts, total_concepts, active_stage, weak_concepts: [...]}`

## Milestone Progress Checklist
- [x] **M1.1**: Local Python Backend Brain (`backend/`) — A1.1–B2.2, `[der/die/das]` tagger, anti-repeat engine, exams, pronunciation, TTS
- [x] **M1.2**: Study, Speaking & Exam Web UI (`frontend/`) — Operate mode, trilingual DE/EN/VI, popup mode, UI verification gates
- [x] **M1.3**: Native Swift macOS Daemon (`macos-daemon/`) — Game-aware triggers, menu-bar ticker, corner HUD, `launchd` install scripts
- [ ] **M2**: Brave YouTube 3-Language Parallel Subtitles Extension (`extension/`)
- [ ] **M3**: PDF Textbook Ingestor (`A1.1.pdf`–`B1.2.pdf`, `Grammatikaktiv.pdf` — page-by-page zero-skip ledger)
