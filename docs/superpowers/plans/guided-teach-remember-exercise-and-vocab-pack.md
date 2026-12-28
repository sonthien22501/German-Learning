# Plan: Guided Study Session (`Teach → Remember → Exercise`) + 250+ High-Frequency Vocab Pack + On-Demand Gemini Vocab Expansion

- **Base SHA**: `708119f`
- **Branch**: `feat/extension-dock-placement`
- **Complexity**: Medium
- **Worker Engine**: `gemini-helium-high`
- **Surface Mode**: Operate / Read
- **Skills to Follow**: `frontend-design`, `karpathy-guidelines`

## Goal
Give learners a structured, low-overwhelm **Teach → Remember → Exercise** guided loop AND abundant German vocabulary:
1. **Massive Built-In High-Frequency Vocab Pack**: Expand seeded vocabulary from 104 words to **240+ high-frequency everyday German words** across `A1.1`–`B2.2` (nouns with verified `der/die/das` & plural, essential verbs, adjectives, adverbs, and connectors — all with authentic `example_de`, `example_en`, `example_vi`).
2. **On-Demand Unlimited Vocab Generator (`POST /api/vocab/expand`)**: Let the user click **"Load +15 new words"** (with optional topic like *Everyday life*, *Food & dining*, *Travel & city*, *Work & study*, *Feelings & opinions*, *Conversation*) powered by `gemini-3.5-flash-lite` to add brand-new non-duplicate CEFR-matched words directly into SQLite `vocab_items`.
3. **Scoped Practice by Exact `vocab_ids`**: Extend `GET /api/exercises/next` with optional `vocab_ids=id1,id2,...` so after learning & memorizing a batch of words, Practice drills **only those exact words**.
4. **3-Step Guided Study Session (`1. Teach → 2. Remember → 3. Exercise`)** as the default view inside `LearnStudio.tsx`:
   - Selectable round size (`3`, `5` [default], `8`, `10` words) + `"Next batch"` button so learners are never overwhelmed and can progress through every word in the stage.
   - **Step 1 (Teach)**: Focused 1-word-at-a-time card with color-coded `[der/die/das]` (or part of speech), plural, EN + VI meanings, real example sentence (DE/EN/VI), and **Listen (1.0×)** + **Slow (0.75×)** Anna TTS buttons.
   - **Step 2 (Remember)**: Active-recall flashcard queue on those exact batch words — shows EN + VI meaning first, user clicks **Reveal answer**, then self-grades **Still learning (ask again)** (re-queues card at end of recall queue until remembered) or **I remember it**!
   - **Step 3 (Exercise)**: Clicking **Exercise these N words →** switches to `PracticeArena` scoped strictly to those exact `vocab_ids` (with a clear banner + button to return to the next batch).

## Files to Create / Modify

### Part 1: Backend Vocab Pack, Gemini Expander & Scoped `vocab_ids` Practice (`backend/`)
1. `backend/app/vocab_expansion_seed.py` (NEW)
   - Export `EXPANDED_VOCAB_ITEMS: list[dict[str, str | None]]` containing **at least 160 verified high-frequency German words** (~20 per stage across `A1.1`, `A1.2`, `A2.1`, `A2.2`, `B1.1`, `B1.2`, `B2.1`, `B2.2`) covering everyday nouns (`article`: `der`/`die`/`das`, `plural`, `pos`: `"noun"`), essential verbs (`article`: `None`, `plural`: `""`, `pos`: `"verb"`), and high-frequency adjectives/adverbs (`article`: `None`, `plural`: `""`, `pos`: `"adjective"` / `"adverb"`).
   - Every item has unique `id` (e.g. `vx_a11_wasser`, `vx_a11_essen`, ...), accurate `stage_code`, `lemma`, `article`, `plural`, `pos`, `en`, `vi`, `example_de`, `example_en`, `example_vi`.
   - Zero duplicates against existing `VOCAB_ITEMS` in `seed_data.py`!
2. `backend/app/seed_data.py`
   - Import `EXPANDED_VOCAB_ITEMS` and append/merge into `VOCAB_ITEMS` (so `seed_database(conn)` inserts them idempotently via `INSERT OR IGNORE`, and `german_tagger.py` automatically gains all new nouns in its lexicon too!).
   - Verify no existing backend test breaks due to expanded vocab count; update any overly brittle exact-count check only if needed (keep all assertions strong!).
3. `backend/app/services/gemini_client.py`
   - Add `generate_vocab_pack(self, stage_code: str, topic: str, count: int, excluded_lemmas: list[str]) -> list[dict[str, str]] | None`:
     - Returns `None` if not enabled.
     - Clamps `count` to `1..20`.
     - Prompts `gemini-3.5-flash-lite` for strict JSON:
       `{"words": [{"lemma": "...", "article": "der|die|das|", "plural": "...", "pos": "noun|verb|adjective|adverb", "en": "...", "vi": "...", "example_de": "...", "example_en": "...", "example_vi": "..."}]}`.
     - Includes up to 60 excluded lemmas so Gemini generates fresh, distinct everyday words matching `stage_code` and `topic`.
     - Validates every returned item has non-empty `lemma`, `en`, `vi`, valid `article` (`"der"|"die"|"das"|""`), and returns clean list (or `None` on failure).
4. `backend/app/services/vocab_expand_service.py` (NEW)
   - `expand_stage_vocab(conn: sqlite3.Connection, stage_code: str, topic: str = "Everyday life", count: int = 15, gemini: GeminiClient | None = None) -> dict[str, Any]`:
     - Validates `stage_code` exists in `stages` (raise `ValueError` if unknown).
     - Fetches existing lemmas for `stage_code` (and global `vocab_items` for deduplication).
     - If Gemini is disabled, returns `{stage_code, topic, gemini_enabled: False, added_count: 0, skipped_duplicates: 0, total_stage_vocab, items: []}`.
     - Calls `client.generate_vocab_pack(...)`, deduplicates against `vocab_items` (`lower(lemma)` + `coalesce(article, '')`), inserts new rows with `id = f"gen_{uuid.uuid4().hex[:10]}"` and corresponding `user_vocab_mastery` row, commits, and returns `{stage_code, topic, gemini_enabled: True, added_count, skipped_duplicates, total_stage_vocab, items: [...]}`.
5. `backend/app/services/exercise_engine.py`
   - Add optional `vocab_ids: list[str] | None = None` to `get_next_exercise(...)`.
   - When `vocab_ids` is non-empty:
     - Query `SELECT * FROM vocab_items WHERE id IN (...)` (parameterized placeholders — Law 6!).
     - If matching rows exist, skip unrelated stage remediation and generate the exercise strictly from those exact rows!
     - Support non-noun vocab items (`article` empty / `pos` in `verb`, `adjective`, `adverb`) cleanly too: if a vocab row has no `article`, skip `article_gender` for that row and generate `trilingual_translate` (using `example_de`/`example_en`/`example_vi` or `lemma`/`en`/`vi`) or `speaking_repeat` so learners can practice verbs & adjectives just as smoothly as nouns!
6. `backend/app/main.py`
   - Add optional `vocab_ids: str | None = Query(default=None)` on `GET /api/exercises/next` (parse comma-separated non-empty IDs, max 30, pass `vocab_ids=parsed_ids` to `get_next_exercise`).
   - Add Pydantic model `VocabExpandRequest(stage_code: str = "A1.1", topic: str = "Everyday life", count: int = Field(default=15, ge=1, le=20))`.
   - Add `POST /api/vocab/expand` returning `expand_stage_vocab(...)` (422 on invalid `stage_code`).

### Part 2: Frontend 3-Step Guided Study Session & Topic Expander (`frontend/`)
7. `frontend/src/types.ts` & `frontend/src/api/client.ts`
   - Add `VocabExpandResponse` interface.
   - Update `getNextExercise(stage, mode, types, source?, vocabIds?: string[])` to append `vocab_ids` query param when non-empty.
   - Add `expandStageVocab(payload: { stage_code: string; topic?: string; count?: number })` calling `POST /api/vocab/expand`.
8. `frontend/src/pages/LearnStudio.tsx`
   - Add **`Guided session`** as the FIRST and default view (`Guided session | Grammar lessons | Vocabulary | From your videos`).
   - Update prop signature: `onStartPractice: (stage: string, source?: PracticeSource, vocabIds?: string[]) => void`.
   - Inside **`Guided session`**:
     - Compact single-row setup controls:
       - Round size selector (`3`, `5` [default], `8`, `10` words)
       - `"Next batch"` button (advances batch offset cleanly through all `curriculum.vocab` items, wrapping around after reaching the end)
       - Topic selector (`Everyday life`, `Food & dining`, `Travel & city`, `Work & study`, `Feelings & opinions`, `Conversation`) + **`Load +15 new words`** button (calls `expandStageVocab`, refreshes curriculum, shows concise feedback like `"Added 15 new words"`, and resets to the freshly added words!).
     - Clean 3-step progress bar: `1. Teach` · `2. Remember` · `3. Exercise`.
     - **Step 1 (`teach`)**:
       - Displays 1 focused word card (`Word {idx + 1} of {batch.length}`):
         - Color-coded `[der/die/das]` badge (for nouns) or quiet `pos` label (for verbs/adjectives/adverbs) + big bold `lemma` + optional `plural`.
         - Clear `EN` and `VI` meanings.
         - Example sentence (`example_de`, `example_en`, `example_vi`).
         - **`Listen` (1.0×)** and **`Slow` (0.75×)** Anna TTS buttons (`getTtsUrl(speakText, 1.0)` / `0.75`).
         - Navigation: `Previous` + primary **`Next word`** (or **`Start memory check`** on the last word of the batch).
     - **Step 2 (`remember`)**:
       - Maintains `recallQueue: VocabItem[]` initialized with the batch words, plus `rememberedIds: string[]`.
       - Front of card (`revealed === false`): shows `pos` hint (`Noun — include der/die/das` vs `Verb / Adjective`), **EN** meaning, **VI** meaning, and primary **`Reveal answer`** button (ZERO German spoiler before reveal!).
       - Back of card (`revealed === true`): shows color-coded `[der/die/das]` + `lemma` + plural + example + **Listen (1.0×)** / **Slow (0.75×)**, plus two clear buttons:
         - **`Still learning (ask again)`** -> appends current word to end of `recallQueue` and advances!
         - **`I remember it`** -> marks current word remembered and advances!
       - When `recallQueue` becomes empty -> completion card listing the remembered words + primary CTA **`Exercise these {batch.length} words`** (calls `onStartPractice(activeStage, "stage", batch.map((w) => w.id))`) + secondary **`Next batch of words`** button!
   - Also keep **`Load +15 new words`** accessible in the **Vocabulary** view (or top toolbar) so learners browsing the full deck can expand it anytime too.
9. `frontend/src/pages/PracticeArena.tsx` & `frontend/src/App.tsx`
   - Add optional `focusVocabIds?: string[]` and `onClearFocusVocab?: () => void` + `onBackToLearn?: () => void` props to `PracticeArena`.
   - When `focusVocabIds && focusVocabIds.length > 0`:
     - Pass `focusVocabIds` to `getNextExercise(...)`.
     - Show a clean compact focus banner right below the toolbar: `"Practicing your {focusVocabIds.length} learned words"` with **`Next word batch`** (`onBackToLearn`) and **`Practice all stage words`** (`onClearFocusVocab`).
   - In `App.tsx`, track `focusVocabIds: string[]` state; wire `LearnStudio`'s `onStartPractice(stage, source, vocabIds)` to set `activeStage`, `practiceSource`, `focusVocabIds`, and switch `tab` to `"practice"`. Clear `focusVocabIds` if the user manually changes stage or switches to `youtube` focus.

## TDD Execution Steps
1. **RED (Backend)**: Add `backend/tests/test_vocab_expand_and_scoped_practice.py` testing:
   - `VOCAB_ITEMS` has >= 240 unique items across all 8 stages (`A1.1`..`B2.2`), each stage has >= 25 items, and every item has valid `article`/`en`/`vi`/`example_de`.
   - `POST /api/vocab/expand` with mocked `GeminiClient.generate_vocab_pack` inserts new words, skips duplicates idempotently, and returns `added_count`; when Gemini is offline returns `added_count: 0, gemini_enabled: False`.
   - `GET /api/exercises/next?stage=A1.1&vocab_ids=id1,id2` returns an exercise strictly using `id1` or `id2` (including non-noun verb/adjective vocab items!).
2. **RED (Frontend)**: Add tests in `frontend/src/pages/LearnStudio.test.tsx` and `frontend/src/pages/PracticeArena.test.tsx` testing:
   - `LearnStudio` opens on **Guided session** Step 1 (`Teach`), steps through batch words with `Listen`/`Slow` audio buttons, transitions to Step 2 (`Remember`), hides German answer before `Reveal answer`, re-queues card on `Still learning (ask again)`, completes on `I remember it`, and fires `onStartPractice(activeStage, "stage", batchIds)` on **`Exercise these ... words`**.
   - Clicking **`Load +15 new words`** calls `expandStageVocab` and refreshes curriculum.
   - `PracticeArena` passes `focusVocabIds` to `getNextExercise` and renders the focus banner with clear/next-batch actions.
3. **GREEN**: Implement all backend & frontend changes cleanly.
4. **Verify, Format & Build**:
   - Backend: `cd backend && uv run ruff check --fix -q && uv run ruff format -q && uv run pytest -q --tb=short --no-header`
   - Frontend: `cd frontend && npx --no-install prettier --write src/ && npx --no-install -p typescript tsc --noEmit --pretty false && npx --no-install vitest run && npm run build`
   - Static UI audits (separate with `;`):
     - `~/.gemini/skills/impeccable/scripts/impeccable detect frontend/src`
     - `python3 ~/.gemini/skills/ui-ux-pro-max/scripts/ui_audit.py frontend/src`
5. **Commit**: Stage modified files (`backend/`, `frontend/`) and commit cleanly on `feat/extension-dock-placement`.

## Review Focus (Top 5 Edge Cases)
1. **Zero duplicate vocab IDs or lemmas**: Every item in `vocab_expansion_seed.py` has a unique `id` and does not collide with `seed_data.py`; existing DBs pick up all new words seamlessly via `INSERT OR IGNORE`.
2. **Non-noun vocab in scoped exercises**: Verbs/adjectives (`article=None`) in `focusVocabIds` never crash `article_gender` or produce empty options — they cleanly generate `trilingual_translate` or `speaking_repeat` exercises!
3. **Recall queue re-queue loop**: Clicking `Still learning (ask again)` on a single remaining card cleanly keeps it in the queue (and hides the answer again) without getting stuck or crashing.
4. **No spoilers in Step 2 (Remember)**: Before clicking `Reveal answer`, the German `lemma`, `article`, and `example_de` are NOT rendered in the DOM.
5. **Dark/Light UI craft & audits**: `LearnStudio.tsx` and `PracticeArena.tsx` pass `impeccable detect` (exit 0) and `ui_audit.py` (0 violations).
