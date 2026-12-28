# Plan: Extension Big-Text (`px`) + Spoiler-Free Exercises + Learn-First Studio

- **Base SHA**: `6b424ef`
- **Branch**: `feat/extension-dock-placement`
- **Complexity**: Medium
- **Worker Engine**: `gemini-helium-high`
- **Surface Mode**: Operate / Read
- **Skills to Follow**: `frontend-design`, `karpathy-guidelines`

## Goal
Resolve three real-world usability issues discovered during live use:
1. **YouTube `html { font-size: 10px }` text-shrinking bug**: Replace `rem` units in the extension Shadow DOM (`SubtitleOverlay.ts`) with explicit `px` sizes (`sm`/`md`/`lg`/`xl`), make the Side Panel spacious and effortless to read on a 13" MacBook, and add quick `A−` / `A+` font-size buttons directly in the dock header.
2. **Exercise Spoiler & Missing Blank Bug**:
   - Fix `backend/app/nlp/german_tagger.py` (`TOKEN_RE`) so `___` is preserved as a visible blank token instead of being stripped!
   - Mask `[der/die/das]` article prefixes, gender colors, and click-to-reveal noun popovers during unanswered `article_gender` and `grammar_cloze` questions (`PracticeArena.tsx` and `ExamCenter.tsx`), revealing full color-coded articles after submission.
   - Hide `expected_hint` behind an opt-in **"Show hint"** toggle button instead of giving away answers (`Hint: ein → einen`) upfront.
   - Add a collapsible **"Study this rule first"** drawer inside `PracticeArena.tsx` using `exercise.grammar_rule` (`explanation_en` / `explanation_vi`).
3. **Learn-First Studio (`Learn` tab)**:
   - Add a dedicated **`Learn`** tab (`frontend/src/pages/LearnStudio.tsx`) as the **first** and **default** tab in `App.tsx` (`Learn | Practice | Roadmap | Exam | Speaking | Textbooks | Tips & Notes`), plus a **"Learn"** button next to **"Practice"** in `Roadmap.tsx`.
   - `LearnStudio.tsx` loads `GET /api/stages/{code}/curriculum` and presents:
     - Stage selector (`A1.1`..`B2.2`) + stage progress (`mastered_concepts / concept_count`).
     - Clean toggle between **Grammar lessons** (default view: step-by-step lesson cards with `title_de`/`title_en`/`title_vi`, highlighted formula, EN & VI explanations, example sentences with Anna TTS `Listen` button via `getTtsUrl`, and **"Practice this stage"** CTA) and **Vocabulary deck** (cards with color-coded `[der/die/das]` + `lemma` + `plural`, EN & VI meanings, example sentence, and Anna TTS `Listen` button).

## Files to Modify / Create

### Part 1: Extension Readability (`extension/`)
1. `extension/src/types.ts` & `extension/src/chromeBridge.ts`
   - Update `export type OverlayFontSize = "sm" | "md" | "lg" | "xl";`
   - Validate `fontSize` in `chromeBridge.ts` (`"sm" | "md" | "lg" | "xl"`, fallback `"md"`).
2. `extension/src/overlay/SubtitleOverlay.ts`
   - Replace ALL `rem` font-size tokens in `OVERLAY_STYLES` with explicit `px` so YouTube's `html { font-size: 10px }` never shrinks Shadow DOM typography:
     - `:host` (`md` default): `--dc-font-de: 22px; --dc-font-sub: 17px; --dc-font-sm: 14px;`
     - `:host([data-size="sm"])`: `--dc-font-de: 18px; --dc-font-sub: 15px; --dc-font-sm: 13px;`
     - `:host([data-size="lg"])`: `--dc-font-de: 26px; --dc-font-sub: 20px; --dc-font-sm: 15px;`
     - `:host([data-size="xl"])`: `--dc-font-de: 30px; --dc-font-sub: 22px; --dc-font-sm: 16px;`
   - Give `:host([data-mode="side"]) .dc-card` a roomier, super-legible 13" MacBook layout: `min-height: 220px; padding: 16px 18px; gap: 12px;` and `.dc-line-de { line-height: 1.45; gap: 4px 6px; }`, `.dc-line-vi, .dc-line-en { line-height: 1.45; }`.
   - Give `:host([data-mode="below"]) .dc-card` comfortable `min-height: 120px; padding: 14px 18px; gap: 10px;`.
   - Add `onStepFontSize?: (delta: -1 | 1) => void;` to `SubtitleOverlayCallbacks` and render compact **`A−`** (`.dc-btn-font-dec`, `aria-label="Decrease subtitle size"`) and **`A+`** (`.dc-btn-font-inc`, `aria-label="Increase subtitle size"`) buttons in the docked header controls (disabled at `sm` / `xl` bounds respectively).
3. `extension/src/content/youtubeController.ts`
   - Wire `onStepFontSize: (delta) => ...` stepping through `["sm", "md", "lg", "xl"]` and persisting via `updateAndEmitSettings`.
4. `extension/src/popup/popup.html` & `extension/src/popup/popup.ts`
   - Add `<option value="xl">Extra large</option>` to `#select-fontSize` and accept `"xl"` in `popup.ts`.

### Part 2: Backend Blank Preservation (`backend/`)
5. `backend/app/nlp/german_tagger.py`
   - Update `TOKEN_RE = re.compile(r"_{2,}|[A-Za-zÄÖÜäöüß]+|\d+|[^\s\w]")` so `___` stays in the annotated token list as a plain non-noun token (`text: "___"`, `is_noun: False`, `article: ""`, `grammar_role: None`).

### Part 3: Spoiler-Free Exercises & Learn-First Studio (`frontend/`)
6. `frontend/src/components/GermanAnnotatedText.tsx`
   - Add `hideArticles?: boolean;` prop (default `false`).
   - When `hideArticles` is `true`, render noun tokens as neutral plain `<span>` text (NO `[der/die/das]` badge, NO `gender-der`/`gender-die`/`gender-das` color class, NO clickable dictionary button).
   - Render blank tokens matching `/^_{2,}$/` as a distinct accessible blank span:
     `<span className="inline-block min-w-14 border-b-2 border-dashed px-2 text-center font-semibold" style={{ borderColor: "var(--accent)", color: "var(--accent)" }} aria-label="blank">___</span>`.
7. `frontend/src/pages/PracticeArena.tsx`
   - Track `const [showHint, setShowHint] = useState(false);` and `const [showRule, setShowRule] = useState(false);`, resetting both to `false` inside `loadNext()`.
   - Compute `const maskArticles = !result && (exercise.exercise_type === "article_gender" || exercise.exercise_type === "grammar_cloze");` and pass `hideArticles={maskArticles}` to `<GermanAnnotatedText>` on the question prompt.
   - Replace upfront `Hint: {exercise.expected_hint}` with a clean opt-in **"Show hint"** / **"Hide hint"** button (`aria-expanded={showHint}`) that only displays `exercise.expected_hint` when clicked (and never shows `expected_hint` as the `<input placeholder>` for choice/cloze exercises — use `"Type in German..."`).
   - Add a clean **"Study this rule first"** toggle button (`aria-expanded={showRule}`) inside the exercise card header/body that expands `exercise.grammar_rule.explanation_en` and `exercise.grammar_rule.explanation_vi` on demand before answering.
   - When `maskArticles` is active, disable/note that the `"Articles: All"` toolbar button does not spoil active article questions (keep button working for non-spoiler exercises and solution feedback).
8. `frontend/src/pages/ExamCenter.tsx`
   - Pass `hideArticles={!submission && (q.exercise_type === "article_gender" || q.exercise_type === "grammar_cloze")}` to `<GermanAnnotatedText>` on exam questions, and use `"Type your answer..."` instead of spoiling `q.expected_hint` in input placeholders during active exams.
9. `frontend/src/pages/LearnStudio.tsx` (NEW)
   - Props: `{ activeStage: string; onStageChange: (stage: string) => void; onStartPractice: (stage: string) => void }`.
   - Fetches `getCurriculum(activeStage)` (and `getStages()` for progress display).
   - Clean single-row top bar: Stage selector (`A1.1`..`B2.2`), segmented view toggle (`Grammar lessons` | `Vocabulary`), and primary CTA **`Practice {activeStage}`** (`onStartPractice(activeStage)`).
   - **Grammar lessons view**:
     - Lists/steps through all `curriculum.concepts` for the stage (or interactive lesson picker + active lesson panel so beginners read 1 concept cleanly at a time with `Previous lesson` / `Next lesson` + `Practice this stage`!).
     - Displays `title_de`, `title_en`, `title_vi`, highlighted `formula` block, `explanation_en`, `explanation_vi`, and each example sentence with an Anna TTS `Listen` button (playing `new Audio(getTtsUrl(ex))` with graceful error handling).
   - **Vocabulary view**:
     - Displays all `curriculum.vocab` items for the stage in a clean responsive grid (`grid-cols-1 sm:grid-cols-2 gap-4`) with color-coded `[der/die/das]` badge + `lemma` + `plural`, `en` & `vi` meanings, `example_de` / `example_en` / `example_vi`, and an Anna TTS `Listen` button.
   - Follows `frontend-design` rules strictly: Operate/Read mode (direct content, no marketing hero), `<= 3` body sizes, zero decorative eyebrow/status badges, `>= 4.5:1` contrast in both Dark and Light themes using existing CSS variables (`--surface`, `--surface-subtle`, `--border`, `--text`, `--muted`, `--accent`, `gender-der`/`die`/`das`), `min-h-11` buttons, `whitespace-nowrap`, `gap > 0`.
10. `frontend/src/App.tsx` & `frontend/src/pages/Roadmap.tsx`
    - Add `"learn"` to `ActiveTab` and put `{ id: "learn", label: "Learn", Icon: GraduationCap }` FIRST in `NAV_ITEMS` (before `Practice`), defaulting initial `tab` to `"learn"`.
    - Wire `LearnStudio` when `tab === "learn"` with `onStartPractice={(stage) => { setActiveStage(stage); setTab("practice"); }}`.
    - In `Roadmap.tsx`, add optional `onLearnStage?: (stage: string) => void` and a **"Learn"** button right beside **"Practice"** on each stage row, wired from `App.tsx`.

## TDD Execution Steps
1. **RED**:
   - Backend (`backend/tests/`): Add test verifying `annotate_german_text("Ich trinke ___ Kaffee.")` preserves `"___"` token (`is_noun=False`) right before `"Kaffee"` (`is_noun=True`, `article="der"`).
   - Extension (`extension/tests/subtitleOverlay.test.ts`, `youtubeController.test.ts`, `popup.test.ts`): Add tests verifying:
     - `OVERLAY_STYLES` uses explicit `px` (`22px`, `30px`) with zero `rem` units on font sizes, supports `data-size="xl"`, and renders `A−` / `A+` header buttons firing `onStepFontSize(-1)` / `onStepFontSize(1)`.
     - `YouTubeSubtitleController` steps `fontSize` across `sm -> md -> lg -> xl` via header `A+` / `A−`.
     - Popup accepts and persists `fontSize = "xl"`.
   - Frontend (`frontend/src/components/GermanAnnotatedText.test.tsx`, `frontend/src/pages/PracticeArena.test.tsx`, `frontend/src/pages/LearnStudio.test.tsx`): Add tests verifying:
     - `GermanAnnotatedText` renders `___` blank and hides `[der/die/das]` badges & gender classes when `hideArticles={true}`.
     - `PracticeArena` masks `[der]` and hides `expected_hint` behind **"Show hint"** before submission on `article_gender`/`grammar_cloze`, reveals `[der]` after submission, and toggles **"Study this rule first"**.
     - `LearnStudio` renders stage grammar lessons + formula + EN/VI explanations, switches to Vocabulary deck, and calls `onStartPractice(activeStage)`.
2. **GREEN**: Implement all changes cleanly across backend, extension, and frontend.
3. **Verify, Format & Build (All 3 Packages)**:
   - Backend: `cd backend && uv run ruff check --fix -q && uv run ruff format -q && uv run pytest -q --tb=short --no-header`
   - Extension: `cd extension && npx --no-install prettier --write src/ tests/ && npx --no-install -p typescript tsc --noEmit --pretty false && npx --no-install vitest run && npm run build`
   - Frontend: `cd frontend && npx --no-install prettier --write src/ && npx --no-install -p typescript tsc --noEmit --pretty false && npx --no-install vitest run && npm run build`
   - Static UI audits (separate with `;`):
     - `~/.gemini/skills/impeccable/scripts/impeccable detect extension/src`
     - `python3 ~/.gemini/skills/ui-ux-pro-max/scripts/ui_audit.py extension/src`
     - `~/.gemini/skills/impeccable/scripts/impeccable detect frontend/src`
     - `python3 ~/.gemini/skills/ui-ux-pro-max/scripts/ui_audit.py frontend/src`
4. **Commit**: Stage modified files under `backend/`, `extension/`, `frontend/` and commit cleanly on `feat/extension-dock-placement`.

## Review Focus (Top 5 Edge Cases)
1. **Zero `rem` in YouTube Shadow DOM**: Every font-size in `SubtitleOverlay.ts` uses `px` so YouTube's `10px` root font-size can never shrink subtitles.
2. **Zero Spoilers in Article/Cloze Questions**: Before clicking **Check answer**, neither `[der/die/das]` text, nor blue/rose/emerald gender color classes, nor clickable noun tooltips, nor `Hint: ...` text appear on `article_gender` or `grammar_cloze` questions (both in Practice and Exam).
3. **Visible `___` Blank**: `annotate_german_text("Ich trinke ___ Kaffee.")` keeps `"___"` in `tokens` and renders a clear dashed blank between `trinke` and `Kaffee`.
4. **Learn → Practice Loop**: Opening the app lands on **Learn** (`A1.1`), showing real grammar rules, formulas, EN/VI explanations, examples, and vocab with Anna TTS, and clicking **Practice A1.1** transitions smoothly into Practice.
5. **Dark & Light Theme Contrast**: Both `LearnStudio.tsx` and the updated `SubtitleOverlay.ts` pass `impeccable detect` and `ui_audit.py` with 0 violations.
