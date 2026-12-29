# Plan M5A: Backend Bug Fixes, Habit-Forcing Seen-Word Quiz API & A0→B2 Survival/Job German Pack

Complexity: Medium
Worker Engine: gemini-helium-high
Base SHA: e69c3ad2880f8f945b4825a98fc4492bce315201

## Goal
Fix all backend bugs uncovered in the full-repo `ponytail-audit` (findings #1, #2, #5, #10, #11, #15, #16, #20) AND add backend endpoints + curriculum data for:
1. **Seen-Word / Learned-Word Micro-Quiz API** (`/api/habit/quiz`) prioritizing words the user has already encountered (`immersion_vocab_hits` + `user_vocab_mastery` + current stage survival items) for the browser Distraction Interrupter and macOS Daemon popup.
2. **A0→B2 Daily Survival, Email/Message, Phonetic & Job-Ready Curriculum Pack** (EN + VI explanations: Vietnamese phonetic bridges, Supermarket/Shopping, Reading German Emails & Behördenbriefe, WhatsApp/Slack messages, Sick Leave / Krankmeldung, and B1/B2 Job Application & Workplace communication).

## Mandatory Rules
- Follow `karpathy-guidelines`: surgical diffs, zero dead code, reuse existing schema/helpers.
- Run tests silently using the universal wrapper:
  `cd backend && CI=true GIT_TERMINAL_PROMPT=0 uv run pytest -q --tb=short --no-header < /dev/null > /tmp/agy-cmd.log 2>&1 && echo "✅ PASS" || { echo "❌ FAIL:"; tail -n 35 /tmp/agy-cmd.log; exit 1; }`
- Run `cd backend && uv run ruff check --fix -q && uv run ruff format -q` before finishing.
- Do NOT commit yet (leave working tree clean & formatted for coordinated multi-track integration, OR commit only `backend/` files if instructed — here: **DO NOT run git commit**, the Lead will coordinate commits across parallel tracks, or only touch files inside `backend/`). **STRICT BOUNDARY: Touch ONLY files inside `backend/`!**

## Tasks (Strict RED -> GREEN TDD)

### Task 1: Fix Backend Audit Bugs (#1, #2, #5, #10, #11, #15, #16, #20)
Inspect targeted slices of:
- `backend/app/db.py`
- `backend/app/main.py`
- `backend/app/services/pronunciation.py`
- `backend/app/services/exercise_engine.py`
- `backend/app/services/exam_service.py`
- `backend/app/services/lookup_service.py`
- `backend/app/services/immersion_service.py`

Write failing unit/API tests first in `backend/tests/test_m5_audit_and_habit.py`, then implement:
1. **Daemon Snooze State & Server-Side Anti-Bypass (#1, #2)**:
   - In `GET /api/daemon/ticker` (`backend/app/main.py`), include `"snoozed_until": state["snoozed_until"]` and `"words_completed_since_snooze": int(state["words_completed_since_snooze"] or 0)` and `"required_snooze_words": REQUIRED_SNOOZE_WORDS` in the returned JSON (select `ticker_index, snoozed_until, words_completed_since_snooze` from `daemon_state WHERE id = 1`).
   - In `POST /api/daemon/snooze` (`backend/app/main.py`), read `words_completed_since_snooze` from `daemon_state WHERE id = 1` in SQLite as the authoritative server count (`effective_completed = int(state_row["words_completed_since_snooze"] or 0)`). Reject (`accepted: False`, `snoozed_until: None`, `words_completed: effective_completed`, `required_words: REQUIRED_SNOOZE_WORDS`) unless `effective_completed >= REQUIRED_SNOOZE_WORDS`. Never trust `payload.words_completed` alone to unlock snooze!
2. **Shuffle `sentence_order` Word Chips (#5)**:
   - Add a deterministic-safe shuffle helper in `exercise_engine.py` (and reuse in `exam_service.py`) so whenever an exercise or exam question has `exercise_type == "sentence_order"` and `len(options) > 1`, `options` is returned in shuffled order that is guaranteed NOT equal to the solved left-to-right order (unless all tokens are identical).
3. **Bulletproof `/api/tts` Subprocess & Voice Fallback (#10)**:
   - In `backend/app/services/pronunciation.py` (`_synthesize_cached` / `synthesize_german_tts`), catch `(subprocess.CalledProcessError, subprocess.TimeoutExpired, OSError)` and try fallback invocation without `-v Anna` (or fallback German voice) if `Anna` fails; if `say` or `ffmpeg` still fails, raise `RuntimeError("TTS synthesis unavailable: ...")` so `api_tts` cleanly returns HTTP `503` instead of an unhandled `500`.
4. **Honest Speaking Evaluation + Cached Whisper Model (#11, #15)**:
   - Cache `WhisperModel` loading with `@functools.lru_cache(maxsize=1)` in `backend/app/services/pronunciation.py` so weights never reload per request.
   - When audio bytes are uploaded to `/api/speaking/evaluate` (i.e. `spoken_text` was NOT explicitly provided) AND neither Whisper (`whisper_available()`) nor Gemini (`gemini_available()`) can transcribe (or `_transcribe_audio` returns `None` because no ASR engine is available, vs genuine silence), distinguish **"no speech-to-text engine available"** (raise `RuntimeError` -> return HTTP `503` with clear message advising browser speech recognition / text fallback or `GEMINI_API_KEY`) from genuine empty/silent speech when ASR ran. Also detect MIME type cleanly from uploaded filename/content_type (`.webm`, `.mp4`, `.m4a`, `.wav`, `.ogg`) instead of assuming `.webm`.
5. **Case-Sensitive German Word Lookup Cache (#16)**:
   - In `backend/app/services/lookup_service.py`, normalize whitespace (`word.strip()`), strip surrounding punctuation, and preserve capitalization in the cache key (`Essen` vs `essen`, `Weg` vs `weg`) while falling back to case-insensitive `vocab_items` lookup ONLY when exact-case match is absent (preferring `pos == 'noun'` when the queried token is capitalized and non-noun when lowercase!).
6. **SQLite Busy Timeout & Efficient Ticker Query (#20)**:
   - In `backend/app/db.py`, add `conn.execute("PRAGMA busy_timeout = 5000;")` in `get_connection` and avoid re-negotiating `PRAGMA journal_mode=WAL` on every read if `init_db` already sets WAL (or keep `busy_timeout=5000` so concurrent daemon + extension + frontend requests never throw `database is locked`). Optimize `api_daemon_ticker` to use `COUNT(*)` + `LIMIT 1 OFFSET ?`.

### Task 2: Seen-Word / Habit-Forcing Micro-Quiz & Inline Immersion Wordpack API
Add two lightweight, ultra-fast endpoints in `backend/app/main.py` (backed by a clean service `backend/app/services/habit_service.py`):
1. `GET /api/habit/quiz?count=3&stage=`
   - Builds `count` (1..5, default 3) rapid multiple-choice / quick-recall cards **specifically prioritizing things the user has already seen or learned**:
     1. First priority: Vocab items with existing `user_vocab_mastery` rows (due or recently practiced) OR `immersion_vocab_hits` words matched to `vocab_items` / enriched glosses (`seen_source: "learned" | "seen_in_media" | "daily_survival"`).
     2. Fallback priority (for brand-new A0 user with 0 history): High-frequency A1.1 Daily Survival & Shopping/Email words (`seen_source: "daily_survival"`).
   - Each card returns:
     `{id, vocab_id, lemma, article, plural, pos, en, vi, example_de, example_en, example_vi, seen_source, seen_count, prompt_type: "meaning_mc" | "article_mc" | "chunk_mc", question_en, question_vi, prompt_de, options: [str, str, str, str], expected_answer: str, explanation_en, explanation_vi}`
   - Never spoils `[der/die/das]` inside `prompt_de` when `prompt_type == "article_mc"`.
2. `POST /api/habit/complete` `{vocab_ids: list[str], correct_count: int, source: str}`
   - Records real SRS progress in `user_vocab_mastery`, increments `daemon_state.words_completed_since_snooze` by `correct_count` (so completing a distraction quiz also counts toward daemon snooze!), logs a synthetic/lightweight completion or returns `{updated_count, words_completed_since_snooze, required_snooze_words}`.
3. `GET /api/habit/wordlist?limit=80&stage=`
   - Returns up to `limit` compact word/phrase entries combining the user's seen/learned words + active-stage survival words (`[{lemma, article, en, vi, example_de, seen_source}]`) so the browser extension's **Webpage / Email / Message Reader** can highlight/annotate English or German words inline without hammering the backend per paragraph!

### Task 3: A0→B2 Survival, Vietnamese Phonetic Bridge, Email/Message & Job-Ready Pack
Create `backend/app/survival_seed.py` and wire idempotent seeding into `init_db` (`backend/app/db.py` / `seed_data.py` / `knowledge_seed.py`):
1. **High-Frequency Practical Vocab & Phrase Items** across `A1.1` → `B2.2` (idempotent `INSERT OR IGNORE` into `vocab_items`):
   - **A1.1 / A1.2 Daily Survival & Shopping**: *das Pfand* (bottle deposit / tiền cược vỏ chai), *der Kassenbon* (receipt / hóa đơn), *die Kasse* (checkout / quầy thu ngân), *das Bargeld* (cash / tiền mặt), *die EC-Karte*, *das Angebot* (special offer / khuyến mãi), *die Tüte*, *der Einkaufswagen*, *die Haltestelle*, *die Verspätung*. Examples must use real spoken daily chunks (*"Mit Karte, bitte."*, *"Brauchen Sie den Kassenbon?"*, *"Zusammen oder getrennt?"*).
   - **A2.1 / A2.2 Emails, WhatsApp/Slack Messages & Appointments**: *der Termin* (appointment / lịch hẹn), *die Krankmeldung* (sick note / báo nghỉ ốm), *die Nachricht* (message / tin nhắn), *der Anhang* (email attachment / tệp đính kèm), *die Rückmeldung* (reply/feedback / phản hồi), *der Feierabend* (end of workday / giờ tan làm), *die Überstunde*. Examples include real chat/email lines (*"Ich gebe dir gleich Bescheid."*, *"Im Anhang finden Sie..."*, *"Ich muss mich heute leider krankmelden."*).
   - **B1.1 / B1.2 Behördendeutsch & Everyday Official Letters**: *die Anmeldung* (city registration / đăng ký tạm trú), *der Bescheid* (official notice/decision / quyết định hành chính), *die Frist* (deadline / thời hạn), *das Aktenzeichen* (reference number / mã hồ sơ), *die Überweisung* (bank transfer / chuyển khoản), *der Mietvertrag*, *die Kündigung* (termination notice), *die Krankenversicherung*.
   - **B2.1 / B2.2 Job Application, Interviews & Tech/Office German**: *die Bewerbung* (job application / hồ sơ ứng tuyển), *das Vorstellungsgespräch* (job interview / buổi phỏng vấn), *der Lebenslauf* (CV/resume / sơ yếu lý lịch), *die Gehaltsvorstellung* (salary expectation / mức lương mong muốn), *die Berufserfahrung* (work experience / kinh nghiệm làm việc), *die Verantwortung*, *die Zusammenarbeit*, *der Arbeitsvertrag*.
2. **Knowledge Hub Survival & EN+VN Phonetic/Email Guides** (idempotent `INSERT OR IGNORE` into `knowledge_items` using existing valid categories: `pronunciation`, `grammar_hack`, `exam_tip`, `daily_phrase`, `culture`, `false_friend` — check `backend/app/knowledge_seed.py` for exact allowed category strings!):
   - Vietnamese-speaker phonetic guides (`Str-/Spr-` clusters, final `-st/-t` crisp endings, `ich` `[ç]` vs `ach` `[x]`, long vs short vowels without Vietnamese tones).
   - Reading German Emails & Official Letters (*Anrede: Sehr geehrte Damen und Herren / Hallo zusammen*, *VG / LG / MfG*, spotting *Frist* & *Aktenzeichen*).
   - German WhatsApp/Slack shorthand decoder (*vllt = vielleicht, kA = keine Ahnung, kp = kein Problem, Bescheid sagen, Feierabend*).
   - Gender Suffix 75% Rule (`-ung/-heit/-keit/-ion` = `die`, `-chen/-ment/-um` = `das`, `-ismus/-or/-ling` = `der`) + English pronoun case bridge (`he/him/to him`).

## Review Focus (Top 5 Edge Cases to Verify in Tests)
1. `POST /api/daemon/snooze` rejects spoofed `words_completed: 99` when SQLite `words_completed_since_snooze < 3`, and succeeds once 3 real exercises or `/api/habit/complete` correct answers are recorded.
2. `sentence_order` exercises and exam questions never return `options` in identical order to the solved answer.
3. `/api/tts` returns HTTP `503` (never `500`) if `say` or `ffmpeg` raises `CalledProcessError` or `TimeoutExpired`.
4. `/api/lookup` preserves case distinction between `"Essen"` (noun, `[das]`) and `"essen"` (verb) without cache collision.
5. `GET /api/habit/quiz` works both for a brand-new user (0 history -> returns survival German cards without crashing) and for a user with `immersion_vocab_hits` / `user_vocab_mastery` (prioritizes seen/learned words and hides articles on `article_mc`).
