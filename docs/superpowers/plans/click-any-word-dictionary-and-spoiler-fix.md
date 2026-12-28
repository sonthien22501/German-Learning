# Plan: Click-Any-Word Dictionary + Normal/Slow Pronunciation + Translation/Order Spoiler Fix

- **Base SHA**: `7184dbf`
- **Branch**: `feat/extension-dock-placement`
- **Complexity**: Medium
- **Worker Engine**: `gemini-helium-high`
- **Surface Mode**: Operate / Read
- **Skills to Follow**: `frontend-design`, `karpathy-guidelines`

## Goal
1. **Zero Spoilers on Translation & Sentence-Order Exercises**: Stop rendering the German `annotated_tokens` answer box before submission on `trilingual_translate` and `sentence_order` exercises in both `PracticeArena.tsx` and `ExamCenter.tsx`.
2. **Click-ANY-Word Dictionary (Not Just Nouns!) + Normal (1.0×) & Slow (0.75×) Anna Pronunciation**:
   - Add a fast, SQLite-cached `POST /api/lookup` endpoint (local lexicon + `gemini-3.5-flash-lite` contextual lookup) returning `lemma`, `pos`, `article`, `plural`, `en`, `vi`, `note_en`, `note_vi`.
   - Make **every alphabetic German word** (verbs, adjectives like `müde`, adverbs, connectors, prepositions, nouns) clickable in **both** the YouTube extension (`SubtitleOverlay.ts`) AND the Web Studio (`GermanAnnotatedText.tsx`, except when `hideArticles={true}`).
   - Include **`Listen` (1.0×)**, **`Slow` (0.75×)** Anna TTS pronunciation buttons, and **`Save word`** in every word dictionary popover!

## Files to Create / Modify

### Part 1: Backend Contextual Any-Word Lookup (`backend/`)
1. `backend/app/db.py`
   - Add `word_lookup_cache` table in `SCHEMA_SQL`:
     ```sql
     CREATE TABLE IF NOT EXISTS word_lookup_cache (
         word_key TEXT PRIMARY KEY,
         word TEXT NOT NULL,
         lemma TEXT NOT NULL,
         pos TEXT NOT NULL DEFAULT '',
         article TEXT NOT NULL DEFAULT '',
         plural TEXT NOT NULL DEFAULT '',
         en TEXT NOT NULL DEFAULT '',
         vi TEXT NOT NULL DEFAULT '',
         note_en TEXT NOT NULL DEFAULT '',
         note_vi TEXT NOT NULL DEFAULT '',
         source TEXT NOT NULL DEFAULT 'local',
         updated_at TEXT NOT NULL
     );
     ```
2. `backend/app/services/gemini_client.py`
   - Add `lookup_word(self, word: str, sentence_de: str = "", sentence_en: str = "", sentence_vi: str = "") -> dict[str, str] | None`:
     - Returns `None` if not enabled or `word.strip()` is empty.
     - Sends a concise JSON-only prompt asking for exact keys: `lemma`, `pos` (`noun|verb|adjective|adverb|preposition|conjunction|pronoun|particle|other`), `article` (`der|die|das|""`), `plural`, `en`, `vi`, `note_en`, `note_vi` (short 1-sentence learner note in context).
     - Parses via `_extract_json_object()`, validates `en` or `vi` is non-empty, returns normalized string dict.
3. `backend/app/services/lookup_service.py` (NEW)
   - `lookup_word(conn: sqlite3.Connection, word: str, sentence_de: str = "", sentence_en: str = "", sentence_vi: str = "", gemini: GeminiClient | None = None) -> dict[str, Any]`:
     - Normalize `clean = word.strip()`; raise `ValueError("word must not be empty")` if empty.
     - `word_key = clean.lower()`.
     - Step 1: Check `word_lookup_cache` by `word_key`. If found and (`row["source"] == "gemini"` or not `gemini_enabled` or (`row["en"]` and `row["vi"]`)): return cached record with `source="cache"`.
     - Step 2: Check local `vocab_items` (matching `lower(lemma) = ?`), `annotate_german_text(clean, conn=conn)`, and `_OFFLINE_GLOSS_WORDS` from `subtitle_service.py`. If BOTH `en` and `vi` are found locally, return immediately (`source="local"`).
     - Step 3: If `gemini_enabled`, call `client.lookup_word(clean, sentence_de, sentence_en, sentence_vi)`. If valid result returned, upsert into `word_lookup_cache` with `source="gemini"` and return (`source="gemini"`).
     - Step 4: Fallback to whatever local fields were found (`source="local"`), never crashing.
4. `backend/app/main.py`
   - Add Pydantic model `WordLookupRequest(word: str, sentence_de: str = "", sentence_en: str = "", sentence_vi: str = "")`.
   - Add `POST /api/lookup` returning `lookup_word(...)` (422 on empty `word`).

### Part 2: YouTube Extension Click-Any-Word + Normal/Slow Pronunciation (`extension/`)
5. `extension/src/types.ts`
   - Add `WordLookupResponse`: `{ word: string; lemma: string; pos: string; article: GermanArticle | ""; plural: string; en: string; vi: string; note_en: string; note_vi: string; source: string; }`.
   - Add `{ type: "LOOKUP_WORD"; backendUrl?: string; word: string; sentence_de?: string; sentence_en?: string; sentence_vi?: string; }` to `BackgroundRequest`.
6. `extension/src/background/serviceWorker.ts`
   - Handle `msg.type === "LOOKUP_WORD"` by POSTing to `${baseUrl}/api/lookup` with an in-memory LRU cache keyed by `word.toLowerCase()` (avoiding repeat round-trips when clicking the same word).
7. `extension/src/overlay/SubtitleOverlay.ts`
   - Update `SubtitleOverlayCallbacks`:
     - `onSpeak: (text: string, rate?: number) => Promise<void>;`
     - `onLookupWord?: (token: AnnotatedToken, cue: EnrichedCue) => Promise<WordLookupResponse | null>;`
   - In `appendGermanTokens()`:
     - Keep noun buttons styled with `.dc-token-noun` + gender chip colors as before.
     - For non-noun tokens that contain at least one letter (`/[A-Za-zÄÖÜäöüß]/.test(token.text)`): render as `<button type="button" class="dc-token dc-token-word">` (keeping grammar role classes `dc-role-modal`/`dc-role-subord`/`dc-role-sep`/`dc-role-case` when enabled!), with subtle hover tint (`background: rgba(148, 163, 184, 0.16); cursor: pointer; border: 0;`) and click handler calling `this.openInspector(token, cue)`!
     - Pure punctuation tokens stay plain `<span>`.
   - In `openInspector(token, cue)`:
     - Show `article` badge if noun, OR a subtle muted part-of-speech label (`.dc-popover-pos`, updated when lookup returns `pos`) for non-nouns.
     - If `!token.en || !token.vi` and `this.callbacks.onLookupWord` is provided: show `"Looking up meaning..."` in `.dc-popover-meanings`, invoke `onLookupWord(token, cue)`, and (guarded against stale popover switches via an inspection sequence counter!) populate `lemma`, `pos`, `article`, `plural`, `en`, `vi`, `note_en`, `note_vi`, and update the `Save word` payload with the looked-up fields!
     - Action buttons row (`.dc-popover-actions`):
       - **`Listen`** (`.dc-btn-speak`, calls `onSpeak(speakPhrase, 1.0)`)
       - **`Slow`** (`.dc-btn-speak-slow`, calls `onSpeak(speakPhrase, 0.75)`)
       - **`Save word`** (`.dc-btn-save`, saves noun OR non-noun with enriched lemma/article/en/vi!)
8. `extension/src/content/youtubeController.ts`
   - Update `handleSpeak(text: string, rate = 1.0)` to forward `rate` in `SPEAK_TTS`.
   - Add `handleLookupWord(token: AnnotatedToken, cue: EnrichedCue)` sending `LOOKUP_WORD` to background and returning `WordLookupResponse | null`.
   - Pass `onLookupWord` into `SubtitleOverlay`.

### Part 3: Web Studio Spoiler Fix + Click-Any-Word Dictionary + Normal/Slow Pronunciation (`frontend/`)
9. `frontend/src/types.ts` & `frontend/src/api/client.ts`
   - Add `WordLookupResponse` and `SaveVocabResponse` interfaces.
   - Add `lookupWord(payload: { word: string; sentence_de?: string; sentence_en?: string; sentence_vi?: string })` calling `POST /api/lookup`.
   - Add `saveVocabWord(payload: { lemma: string; article?: string; plural?: string; en?: string; vi?: string; example_de?: string; example_en?: string; example_vi?: string })` calling `POST /api/vocab/save`.
10. `frontend/src/components/GermanAnnotatedText.tsx`
    - Add optional `sentenceDe?: string` prop (or derive sentence from `tokens.map((t) => t.text).join(" ")`).
    - When `!hideArticles`:
      - Make EVERY alphabetic German word (`/[A-Za-zÄÖÜäöüß]/.test(token.text)`) clickable! Nouns keep their `[der/die/das]` chip styling; non-nouns render as clean inline `<button type="button">` preserving their `role-connector` / `role-modal` / `role-separable-prefix` / `case_article` styling with subtle hover background (`hover:bg-black/5 dark:hover:bg-white/10`, `cursor-pointer`).
      - Clicking any word opens the dictionary popover (`role="dialog"`):
        - Shows `article` badge (if noun) or part-of-speech label (if non-noun) + `lemma` + `plural` (if present).
        - Displays `EN` and `VI` meanings immediately if present on `token`; if either is missing, calls `lookupWord({ word: token.text, sentence_de })` (cached in component state or backend) showing `"Looking up meaning..."` -> updates with `lemma`, `pos`, `en`, `vi`, `note_en`, `note_vi`!
        - Includes 3 compact accessible action buttons (`min-h-11`, `gap-2`, `flex-wrap`, `whitespace-nowrap`):
          - **`Listen`** (`getTtsUrl(speakPhrase, 1.0)` — normal German Anna voice)
          - **`Slow`** (`getTtsUrl(speakPhrase, 0.75)` — 0.75× slow pronunciation)
          - **`Save word`** (`saveVocabWord(...)` -> toggles to `Saved`)
    - When `hideArticles={true}`: ALL tokens stay non-clickable plain text (zero spoilers!).
11. `frontend/src/pages/PracticeArena.tsx` & `frontend/src/pages/ExamCenter.tsx`
    - Compute `const hidePromptDe = !result && (exercise.exercise_type === "trilingual_translate" || exercise.exercise_type === "sentence_order");` in `PracticeArena.tsx` (and `!submission && (q.exercise_type === "trilingual_translate" || q.exercise_type === "sentence_order")` in `ExamCenter.tsx`).
    - When `hidePromptDe` is `true`, **do NOT render** the `<GermanAnnotatedText>` prompt box at all before submission! (The user sees `prompt_en`, `prompt_vi`, and either the text input or the scrambled `options` chips, then sees the full color-coded German answer in the post-submission result!).
    - Never leak `expected_hint` inside `<input placeholder>` on any exercise (always use `"Type in German..."` / `"Type your answer..."` so hints are strictly opt-in via **Show hint**).

## TDD Execution Steps
1. **RED (Backend)**: Add `backend/tests/test_lookup.py` testing:
   - `POST /api/lookup` for known local word (`"Kaffee"` -> `"der"`, `"coffee"`, `"cà phê"`; `"müde"` or `"aber"` -> `"but"`, `"nhưng"`).
   - `POST /api/lookup` for unknown adjective `"müde"` with mocked `GeminiClient.lookup_word` -> returns `pos="adjective"`, `en="tired"`, `vi="mệt mỏi"`, caches in `word_lookup_cache`, and 2nd call hits cache without calling Gemini again!
   - `POST /api/lookup` with empty word returns 422.
2. **RED (Extension)**: Add tests in `extension/tests/subtitleOverlay.test.ts`, `serviceWorker.test.ts`, `youtubeController.test.ts` verifying:
   - Non-noun words (e.g., `"müde"`, `"spielen"`) render as clickable `.dc-token-word` buttons, open the inspector, call `onLookupWord`, display returned EN/VI + pos, and fire `onSpeak(phrase, 1.0)` on `Listen` and `onSpeak(phrase, 0.75)` on `Slow`.
   - `LOOKUP_WORD` in `serviceWorker.ts` calls `/api/lookup` and caches results.
3. **RED (Frontend)**: Add tests in `frontend/src/components/GermanAnnotatedText.test.tsx`, `frontend/src/pages/PracticeArena.test.tsx`, `frontend/src/pages/PopupAndExam.test.tsx` verifying:
   - Clicking a non-noun word (e.g. `"müde"`) in `GermanAnnotatedText` opens the dictionary dialog, fetches `lookupWord`, shows EN/VI meaning, and provides `Listen` (1.0×), `Slow` (0.75×), and `Save word` buttons.
   - `PracticeArena` hides the German answer (`Ich habe keinen Schlüssel.`) completely before submission on `trilingual_translate` and `sentence_order` exercises, and never puts `expected_hint` in input placeholder.
   - `ExamCenter` hides German answer before submission on `trilingual_translate` and `sentence_order`.
4. **GREEN**: Implement all changes cleanly across backend, extension, and frontend.
5. **Verify, Format & Build (All 3 Packages)**:
   - Backend: `cd backend && uv run ruff check --fix -q && uv run ruff format -q && uv run pytest -q --tb=short --no-header`
   - Extension: `cd extension && npx --no-install prettier --write src/ tests/ && npx --no-install -p typescript tsc --noEmit --pretty false && npx --no-install vitest run && npm run build`
   - Frontend: `cd frontend && npx --no-install prettier --write src/ && npx --no-install -p typescript tsc --noEmit --pretty false && npx --no-install vitest run && npm run build`
   - Static UI audits (separate with `;`):
     - `~/.gemini/skills/impeccable/scripts/impeccable detect extension/src`
     - `python3 ~/.gemini/skills/ui-ux-pro-max/scripts/ui_audit.py extension/src`
     - `~/.gemini/skills/impeccable/scripts/impeccable detect frontend/src`
     - `python3 ~/.gemini/skills/ui-ux-pro-max/scripts/ui_audit.py frontend/src`
6. **Commit**: Stage modified files (`backend/`, `extension/`, `frontend/`) and commit cleanly on `feat/extension-dock-placement`.

## Review Focus (Top 5 Edge Cases)
1. **Zero translation/order spoilers**: On `trilingual_translate` and `sentence_order`, `prompt_de` / `annotated_tokens` NEVER appear before submission (neither in the prompt box nor in `<input placeholder>`).
2. **Stale async lookup guard**: Clicking word A then immediately clicking word B (or closing the popover) never lets word A's slower `/api/lookup` response overwrite word B's popover.
3. **Punctuation stays non-clickable**: Periods, commas, quotes, and `___` blanks never turn into clickable dictionary buttons.
4. **Both 1.0× and 0.75× TTS audio**: `Listen` passes `rate=1.0` and `Slow` passes `rate=0.75` to `/api/tts` in both Web Studio and YouTube extension.
5. **Dark/Light UI contrast & audits**: Both `extension/src` and `frontend/src` pass `impeccable detect` (exit 0) and `ui_audit.py` (0 violations).
