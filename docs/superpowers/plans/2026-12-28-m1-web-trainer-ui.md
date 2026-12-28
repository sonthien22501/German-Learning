# Milestone 1.2: Study, Speaking & Exam Web UI Implementation Plan

> **For agentic workers:** Use `auto-ship` (worker dispatch, default) or `executing-plans` (inline fallback). Load and follow `~/.gemini/antigravity-cli/skills/frontend-design/SKILL.md` for all UI work and verification gates.

**Goal:** Build the trilingual (DE/EN/VI) React + TypeScript + Tailwind CSS v4 study workspace (`frontend/`) featuring inline `[der/die/das]` noun badges (including omitted-article callouts like `[die] Tür offen`), unlimited Practice Arena, A1.1–B2.2 Roadmap, Exam & Limit-Test Center, Speaking Lab with Native vs. User playback, and compact macOS Daemon Popup Mode (`/?mode=popup`).
**Architecture:** Vite SPA talking to `http://127.0.0.1:8765/api` (via relative `/api` in production when served by FastAPI, and Vite proxy `/api -> http://127.0.0.1:8765` in dev). Surface Mode: **Operate** (opens directly into live German controls, zero marketing hero).
**Tech Stack:** Vite, React 19, TypeScript, Tailwind CSS v4 (`@tailwindcss/vite`), `lucide-react`, Vitest, `@testing-library/react`, `jsdom`, Prettier.
**Spec:** `docs/ARCHITECTURE.md`
**Base SHA:** `725ffa48e8bef0378bb3eab0d659a4db6a2adeb4`
**Complexity:** Medium
**Worker Engine:** gemini-helium-high

## Global Constraints
- **Frontend Design Skill Mandate**: Load `~/.gemini/antigravity-cli/skills/frontend-design/SKILL.md`. Surface mode: **Operate**.
- **Visual System (Berlin Bauhaus Studio)**:
  - Paired Light (`#FAF9F6` ground, `#FFFFFF` surface, `#14171F` text, `#525866` muted) and Dark (`#0F1218` ground, `#171C26` surface, `#F4F6FA` text, `#A3ACBD` muted) tokens defined in `:root` / `.dark` CSS variables; toggleable Light/Dark theme with `>= 4.5:1` contrast in BOTH themes.
  - Fonts: At most 2 families (`Space Grotesk` for display/headings + `Inter` for body, `font-variant-numeric: tabular-nums`, zero 3rd mono font). At most 3 body font sizes (`--text-heading`, `--text-body`, `--text-sm`), zero `< 13px` text above the fold.
  - Semantic German Gender Colors ONLY on noun gender badges/articles: `der` Cobalt Blue (`#1D4ED8` / `#60A5FA`), `die` Signal Red (`#BE123C` / `#FB7185`), `das` Emerald Green (`#047857` / `#34D399`). Single interactive Prussian-Blue accent (`#1E40AF` / `#3B82F6`).
  - Subtraction by default: Direct `<h1>`/`<h2>` headings (zero `.eyebrow`/`.kicker` labels, zero decorative chips, zero card-in-card nesting, zero emoji icons—use `lucide-react` SVGs, `44x44px` touch targets, `flex-wrap` with `gap > 0` on button rows, `whitespace-nowrap shrink-0` on multi-word buttons).
- Verify `tailwindcss` is installed and wired in `vite.config.ts` and `src/index.css` on Task 1 before writing utility classes.
- Never install global packages; use `npx --no-install` for `vitest`, `tsc`, `prettier`.
- Run all 4 mandatory UI verification gates (`impeccable detect`, `ui_audit.py`, computed layout check, and `impeccable shot` desktop+mobile visual critique) before marking Done.

## Review Focus
1. **Omitted-Article Badge Rendering (`[die] Tür offen`)**: `GermanAnnotatedText` must visibly display a color-coded `[der]`/`[die]`/`[das]` prefix right before any noun with `omitted_article=true` and reveal plural + EN + VI translation on click/focus without overflowing the viewport.
2. **Real-Contract API Alignment**: Mock payloads in unit tests must match the exact JSON keys from `backend/app/main.py` (including nullable `article`, `plural`, `options`, `expected_hint`).
3. **Popup Mode Snooze Gate (`/?mode=popup`)**: In popup mode, "Snooze 30m" must remain disabled until 3 exercises are completed in the session, then call `POST /api/daemon/snooze` with `{minutes: 30, words_completed: 3}` and show clear confirmation.
4. **Unlimited Practice & German Umlaut Bar**: Submitting an answer must never block "Next Exercise", and clicking umlaut buttons (`ä`, `ö`, `ü`, `Ä`, `Ö`, `Ü`, `ß`) must insert characters directly into the active answer input without losing focus.
5. **Light & Dark Theme Contrast + Mobile Layout**: Zero `impeccable detect` or `ui_audit.py` violations, zero horizontal scroll at `390px` mobile and `1440px` desktop, and legible `>= 4.5:1` contrast in both Light and Dark themes.

---

### Task 1: Vite + React + Tailwind CSS v4 Scaffold, Theme Tokens & Typed API Client

**Files:**
- Create: `frontend/package.json`, `frontend/vite.config.ts`, `frontend/tsconfig.json`, `frontend/index.html`, `frontend/vitest.config.ts`
- Create: `frontend/src/index.css`
- Create: `frontend/src/api/client.ts`
- Create: `frontend/src/types.ts`
- Test: `frontend/src/api/client.test.ts`

**Interfaces:**
- Produces:
  - Typed API client covering all 13 backend endpoints (`getHealth`, `getStages`, `getCurriculum`, `annotateText`, `getNextExercise`, `submitExercise`, `startExam`, `submitExam`, `evaluateSpeaking`, `getTtsUrl`, `getTicker`, `requestSnooze`, `getStats`).
  - Theme CSS variables + `.dark` class toggle helper.

- [ ] **Step 1: Initialize Vite React TS project with Tailwind CSS v4 (`@tailwindcss/vite`), `lucide-react`, Vitest, Testing Library, Prettier; write failing test `frontend/src/api/client.test.ts`** verifying request URLs, payloads, and error handling against the exact `docs/ARCHITECTURE.md` JSON contract.
- [ ] **Step 2: Verify RED** — Run `cd frontend && CI=true GIT_TERMINAL_PROMPT=0 npx --no-install vitest run src/api/client.test.ts < /dev/null > /tmp/agy-cmd.log 2>&1 && echo "✅ PASS" || tail -n 30 /tmp/agy-cmd.log` | Expected: FAIL
- [ ] **Step 3: Implement `frontend/src/index.css`, `frontend/src/types.ts`, and `frontend/src/api/client.ts`**
- [ ] **Step 4: Verify GREEN & Typecheck** — Run vitest + `npx --no-install -p typescript tsc --noEmit --pretty false` | Expected: PASS
- [ ] **Step 5: Commit** — `git add frontend/ && GIT_EDITOR=true git commit -m "feat(frontend): scaffold Vite React Tailwind v4 app and typed API client"`

---

### Task 2: `GermanAnnotatedText` Component & `UmlautBar`

**Files:**
- Create: `frontend/src/components/GermanAnnotatedText.tsx`
- Create: `frontend/src/components/UmlautBar.tsx`
- Test: `frontend/src/components/GermanAnnotatedText.test.tsx`

**Interfaces:**
- Consumes: `AnnotatedToken` from `src/types.ts`
- Produces:
  - `<GermanAnnotatedText tokens={AnnotatedToken[]} showAllArticles={boolean} />`
  - `<UmlautBar onInsert={(char: string) => void} />`

- [ ] **Step 1: Write failing test `frontend/src/components/GermanAnnotatedText.test.tsx`**
  - Verify token `{text: "Tür", is_noun: true, lemma: "Tür", article: "die", plural: "Türen", omitted_article: true, en: "door", vi: "cửa"}` renders explicit `[die]` badge before `"Tür"`, applies feminine color class, and clicking reveals plural (`Türen`) + EN (`door`) + VI (`cửa`).
  - Verify grammar highlight classes for `case_article`, `connector`, and `separable_prefix`.
  - Verify `UmlautBar` triggers `onInsert` for `ä`, `ö`, `ü`, `ß`.
- [ ] **Step 2: Verify RED** — Run vitest on `GermanAnnotatedText.test.tsx` | Expected: FAIL
- [ ] **Step 3: Implement `GermanAnnotatedText.tsx` and `UmlautBar.tsx`**
- [ ] **Step 4: Verify GREEN & Format** — Run vitest + prettier | Expected: PASS
- [ ] **Step 5: Commit** — `git add frontend/src/components/ && GIT_EDITOR=true git commit -m "feat(frontend): add German article-badge annotator and umlaut bar"`

---

### Task 3: Practice Arena (Unlimited Drills) & Speaking Lab

**Files:**
- Create: `frontend/src/components/SpeakingLab.tsx`
- Create: `frontend/src/pages/PracticeArena.tsx`
- Test: `frontend/src/pages/PracticeArena.test.tsx`

**Interfaces:**
- Consumes: `api/client.ts`, `GermanAnnotatedText`, `UmlautBar`
- Produces:
  - `<SpeakingLab targetText={string} onResult?: (res: SpeakingResult) => void />` (supports MediaRecorder audio capture + manual spoken fallback input + Native `1.0x`/`0.7x` Anna audio replay + side-by-side User audio replay + per-word accuracy & EN/VI phonetic tips)
  - `<PracticeArena activeStage={string} onStageChange={(s: string) => void} />` (supports all 5 exercise types, unlimited Next Exercise, DE/EN/VI grammar explanation reveal, annotated solution, and stage selector `A1.1`–`B2.2`)

- [ ] **Step 1: Write failing test `frontend/src/pages/PracticeArena.test.tsx`**
  - Verify rendering an exercise with `GermanAnnotatedText`, submitting an answer, seeing DE/EN/VI explanation, and clicking "Next Exercise" loads a second exercise with zero caps.
  - Verify `SpeakingLab` renders target sentence, evaluates pronunciation via API, displays score (`78%`), highlights mispronounced word (`Tür`), and shows bilingual EN/VI phonetic tips.
- [ ] **Step 2: Verify RED** — Run vitest | Expected: FAIL
- [ ] **Step 3: Implement `SpeakingLab.tsx` and `PracticeArena.tsx`**
- [ ] **Step 4: Verify GREEN & Format** — Run vitest + prettier | Expected: PASS
- [ ] **Step 5: Commit** — `git add frontend/src/components/SpeakingLab.tsx frontend/src/pages/PracticeArena.tsx frontend/src/pages/PracticeArena.test.tsx && GIT_EDITOR=true git commit -m "feat(frontend): add unlimited Practice Arena and Speaking Lab"`

---

### Task 4: A1.1–B2.2 Roadmap, Exam/Limit-Test Center & Popup Mode (`/?mode=popup`)

**Files:**
- Create: `frontend/src/pages/Roadmap.tsx`
- Create: `frontend/src/pages/ExamCenter.tsx`
- Create: `frontend/src/pages/PopupMode.tsx`
- Create: `frontend/src/App.tsx`
- Create: `frontend/src/main.tsx`
- Test: `frontend/src/pages/PopupAndExam.test.tsx`

**Interfaces:**
- Consumes: `api/client.ts`, `PracticeArena`, `SpeakingLab`, `GermanAnnotatedText`
- Produces: Complete routed SPA switching cleanly between `Practice`, `Roadmap`, `Exam`, `Speaking`, plus standalone compact `PopupMode` when `window.location.search` contains `mode=popup`, and Light/Dark theme toggle in the single-line header.

- [ ] **Step 1: Write failing test `frontend/src/pages/PopupAndExam.test.tsx`**
  - Verify `PopupMode` disables "Snooze 30m" while `completedCount < 3`, enables it after 3 answers, and calls `requestSnooze(30, 3)`.
  - Verify `ExamCenter` starts a `limit_test`, submits answers, and renders the stage-unlocked celebration state when `passed: true, unlocked_next_stage: "A1.2"`.
  - Verify `Roadmap` lists all 8 stages (`A1.1`–`B2.2`) with EN/VI titles and triggers `Practice` or `Limit Test`.
- [ ] **Step 2: Verify RED** — Run vitest | Expected: FAIL
- [ ] **Step 3: Implement `Roadmap.tsx`, `ExamCenter.tsx`, `PopupMode.tsx`, `App.tsx`, `main.tsx`**
- [ ] **Step 4: Verify GREEN, Build & Format** — Run vitest, `tsc --noEmit`, `npm run build`, and `prettier` | Expected: PASS
- [ ] **Step 5: Commit** — `git add frontend/src/ && GIT_EDITOR=true git commit -m "feat(frontend): add A1.1-B2.2 Roadmap, Exam Center, and Daemon Popup mode"`

---

### Task 5: Mandatory Frontend UI Verification Gates (4 Gates)

- [ ] **Step 1: Run Gate 1 (`impeccable detect`) and Gate 2 (`ui_audit.py`)** (separated by `;`, never `&&`):
  ```bash
  ~/.gemini/skills/impeccable/scripts/impeccable detect frontend/src; python3 ~/.gemini/skills/ui-ux-pro-max/scripts/ui_audit.py frontend/src
  ```
- [ ] **Step 2: Start local backend + built UI (or Vite dev server) temporarily, run Gate 3 (computed layout check) and Gate 4 (`impeccable shot` desktop `1440x900` + mobile `390x844`)**:
  - Inspect screenshots via `read_file` for single-line nav, legible contrast in light & dark themes, zero horizontal overflow, clean `[der/die/das]` badges, and fix any issues in one pass.
  - Stop temporary background servers cleanly afterward.
- [ ] **Step 3: Rebuild `frontend/dist` (`npm run build`), verify all tests still pass, and commit any polish fixes.**

## Worker Handoff
Return a `<200 word` summary: Status, Commit SHAs, Files Changed, Test count, and exact results of all 4 UI gates.
