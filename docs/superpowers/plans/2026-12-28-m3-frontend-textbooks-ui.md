# Milestone 3 (Frontend): Textbooks & Zero-Skip Page Ledger UI Plan

> **For agentic workers:** Use `auto-ship` (worker dispatch, default) or `executing-plans` (inline fallback). Load and follow `~/.gemini/antigravity-cli/skills/frontend-design/SKILL.md` for all UI work and verification gates.

**Goal:** Add a `Textbooks` studio workspace tab to DeutschCompanion Web UI displaying all discovered German textbook PDFs (`A1.1.pdf`–`B1.2.pdf`, `Grammatikaktiv.pdf`), zero-skip page-by-page ledger status, batch ingestion controls, and click-to-inspect page extraction details.

**Architecture:** Extend `frontend/src/types.ts` and `frontend/src/api/client.ts` with typed endpoints matching the backend `/api/textbooks*` contracts. Build `frontend/src/pages/Textbooks.tsx` in **Operate** surface mode reusing the existing Bauhaus light/dark CSS tokens (`frontend/src/index.css`) and Lucide icons. Wire `Textbooks` into `frontend/src/App.tsx` as the 5th single-line navigation tab with a direct "Practice this stage" handoff back to `PracticeArena`.

**Tech Stack:** React 19, TypeScript, Vite, Tailwind CSS v4, Lucide React, Vitest + React Testing Library.
**Surface Mode:** Operate (opens directly into workspace controls and ledger table; no hero).
**Base SHA:** `cfcd984cc0a54b7e4f4f490589faa7a06e441945`
**Complexity:** Medium
**Worker Engine:** gemini-helium-high

## Global Constraints
- Load `~/.gemini/antigravity-cli/skills/frontend-design/SKILL.md` and follow every rule: direct `<h1>`/`<h2>` starts (zero eyebrows/kickers/metadata strips), zero decorative chips/badges, `<= 2` font families (`tabular-nums`), `<= 3` body font sizes, sentence case, paired light/dark tokens (`>= 4.5:1`), `>= 44x44px` interactive targets, `whitespace-nowrap`/`shrink-0` on multi-word buttons, zero card-in-card nesting, single-row filter/action toolbars, zero generated em dashes or spaced en dashes in copy.
- Use existing Bauhaus tokens/classes in `frontend/src/index.css` (`bauhaus-card`, `bauhaus-btn-primary`, `bauhaus-btn-secondary`, `bauhaus-input`, `ui-transition`, `text-type-heading`, `text-type-body`, `text-type-sm`, CSS vars `--bg`, `--surface`, `--ink`, `--muted`, `--border`, `--accent`, etc.) — zero raw hex colors in JSX.
- Always run `npx --no-install` for `vitest`, `tsc`, `prettier`.
- Run ALL 4 mandatory `frontend-design` verification gates before finishing: `impeccable detect`, `ui_audit.py`, computed-layout check, and `impeccable shot` desktop + mobile screenshot inspection.

## Review Focus
1. **Empty & un-scanned state:** When `GET /api/textbooks` returns `books: []`, render a clear empty state with a single primary `Scan textbooks` button (no crash, no NaN coverage %).
2. **Real-contract nullable/empty fields:** Handle empty `chapter_label`, empty `extraction_method`, null `processed_at`, empty `text_preview`, and `gemini_enabled: false` (disabling the Gemini Vision checkbox with an accessible explanation).
3. **Zero-skip gap & failure visibility:** Clearly surface `missing_page_numbers.length > 0` warnings and `failed_pages > 0` with a conditional `Retry failed` action; never drop failed or `no_content` pages from the ledger counts.
4. **In-flight ingestion lock & error recovery:** While `POST /api/textbooks/{id}/ingest` or `POST /api/textbooks/scan` is running, disable duplicate triggers with clear loading text (`Ingesting...` / `Scanning...`) and surface `ApiError` cleanly if the request fails.
5. **Single-line desktop nav & mobile responsiveness:** Adding the 5th `Textbooks` tab in `App.tsx` must stay single-line on desktop (`1440px`) and wrap cleanly without horizontal overflow on mobile (`390px`).

---

### Task 1: Typed Textbooks API Contracts & Client Functions

**Files:**
- Modify: `frontend/src/types.ts`
- Modify: `frontend/src/api/client.ts`

**Interfaces:**
- Consumes: Backend REST endpoints `GET /api/textbooks`, `POST /api/textbooks/scan`, `GET /api/textbooks/{book_id}/ledger`, `GET /api/textbooks/{book_id}/pages/{page_number}`, `POST /api/textbooks/{book_id}/ingest`
- Produces in `frontend/src/types.ts`:
  - `TextbookPageStatus = "pending" | "extracted" | "no_content" | "failed"`
  - `TextbookSummary`, `TextbooksTotals`, `TextbooksSummaryResponse`
  - `TextbookLedgerPage`, `TextbookLedgerResponse`
  - `TextbookPageDetail`, `TextbookIngestRequest`, `TextbookIngestResponse`
- Produces in `frontend/src/api/client.ts`:
  - `getTextbooks(): Promise<TextbooksSummaryResponse>`
  - `scanTextbooks(): Promise<TextbooksSummaryResponse>`
  - `getTextbookLedger(bookId: string, params?: { status?: TextbookPageStatus | ""; offset?: number; limit?: number }): Promise<TextbookLedgerResponse>`
  - `getTextbookPageDetail(bookId: string, pageNumber: number): Promise<TextbookPageDetail>`
  - `ingestTextbookPages(bookId: string, payload: TextbookIngestRequest): Promise<TextbookIngestResponse>`

- [ ] **Step 1: Verify exact backend JSON keys** from `backend/app/services/pdf_ingestor.py` and `backend/app/main.py` before writing TypeScript types so every key matches 1:1.
- [ ] **Step 2: Add types to `frontend/src/types.ts` and client helpers to `frontend/src/api/client.ts`**.
- [ ] **Step 3: Verify typecheck** — Run: `cd frontend && CI=true GIT_TERMINAL_PROMPT=0 npx --no-install -p typescript tsc --noEmit --pretty false < /dev/null > /tmp/agy-cmd.log 2>&1 && echo "✅ PASS" || { echo "❌ FAIL:"; tail -n 25 /tmp/agy-cmd.log; exit 1; }` | Expected: PASS.
- [ ] **Step 4: Commit** — `git add frontend/src/types.ts frontend/src/api/client.ts && git commit -m "feat(frontend): add typed API client for PDF textbook ledger endpoints"`

---

### Task 2: Textbooks Workspace & Zero-Skip Page Ledger Component

**Files:**
- Create: `frontend/src/pages/Textbooks.tsx`
- Test: `frontend/src/pages/Textbooks.test.tsx`

**Interfaces:**
- Consumes: `getTextbooks`, `scanTextbooks`, `getTextbookLedger`, `getTextbookPageDetail`, `ingestTextbookPages`, `getHealth`
- Produces:
  ```tsx
  export interface TextbooksProps {
    onPracticeStage: (stageCode: string) => void;
    onCurriculumUpdated?: () => void;
  }
  export function Textbooks(props: TextbooksProps): JSX.Element
  ```

- [ ] **Step 1: Write failing Vitest tests** in `frontend/src/pages/Textbooks.test.tsx` covering all 5 Review Focus items:
  - `renders empty state and triggers scan`: mocks `getTextbooks` returning `books: []`, clicks `Scan textbooks`, verifies `scanTextbooks` called and books appear.
  - `displays book shelf, zero-skip ledger rows, and status filtering`: mocks 2 books (`A1.1.pdf`, `Grammatikaktiv.pdf`) + ledger rows (`extracted`, `no_content`, `failed`, `pending`) with nullable fields (`processed_at: null`, `chapter_label: ""`); verifies coverage %, `0 gaps` integrity display, and status `<select>` calls `getTextbookLedger` with `status: "failed"`.
  - `triggers batch ingestion and retry failed with disabled Gemini option when unavailable`: verifies `Ingest next batch` calls `ingestTextbookPages(bookId, { max_pages: 5, use_gemini: false })`, `Retry failed` calls `ingestTextbookPages(bookId, { max_pages: 5, retry_failed: true, use_gemini: false })`, and Gemini checkbox is disabled when `health.gemini_enabled` is `false`.
  - `opens page detail inspector and hands off to Practice`: clicks a page row, verifies `getTextbookPageDetail` loads extracted text preview + concepts + vocab with articles, and clicking `Practice A1.1` calls `onPracticeStage("A1.1")`.
  - `handles ingestion error cleanly`: rejects `ingestTextbookPages` and renders visible alert text while re-enabling the button.
- [ ] **Step 2: Verify RED** — Run: `cd frontend && CI=true GIT_TERMINAL_PROMPT=0 npx --no-install vitest run src/pages/Textbooks.test.tsx < /dev/null > /tmp/agy-cmd.log 2>&1 && echo "✅ PASS" || { echo "❌ FAIL:"; tail -n 25 /tmp/agy-cmd.log; exit 1; }` | Expected: FAIL.
- [ ] **Step 3: Implement `frontend/src/pages/Textbooks.tsx`**:
  - First read `frontend/src/index.css` and `frontend/src/pages/Roadmap.tsx` (lines 1–120) to match exact Bauhaus styling, typography tokens, and paired light/dark variables.
  - Structure (Operate mode, zero card-in-card nesting, direct `<h1>` start):
    1. Top workspace header row: `<h1>Textbook library</h1>` + concise total progress stats (`tabular-nums`: tracked pages, extracted, gaps) + `Scan textbooks` button.
    2. Book selector strip (clean horizontal/grid selectable buttons with filename, stage, coverage %, progress bar, and extracted counts).
    3. Unified single-row ledger toolbar: status `<select>` (`All statuses`, `Pending`, `Extracted`, `No content`, `Failed`), batch size `<select>` (`3 pages`, `5 pages`, `10 pages`), `Use Gemini Vision` checkbox (disabled when `!geminiEnabled`), primary `Ingest next batch` button, and conditional `Retry failed` button when `failed_pages > 0`.
    4. Two-column responsive workspace below (`lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]` separated by subtle `1px` border/surface, no nested card boxes):
       - Left: Zero-skip page ledger `<table>` with columns `Page`, `Status`, `Stage`, `Chapter`, `Extracted` (`tabular-nums`), semantic status cell styling, keyboard-accessible row selection, and simple Prev/Next pagination when `total_pages > limit`.
       - Right: Selected page detail inspector showing page metadata, extracted text preview, extracted grammar concepts, extracted vocabulary items (`[article] lemma` + EN/VI), error message if `failed`, and a `Practice <stage>` button.
- [ ] **Step 4: Verify GREEN & Format** — Run `vitest run src/pages/Textbooks.test.tsx` + `npx --no-install prettier --write src/pages/Textbooks.tsx src/pages/Textbooks.test.tsx` | Expected: PASS.
- [ ] **Step 5: Commit** — `git add frontend/src/pages/Textbooks.tsx frontend/src/pages/Textbooks.test.tsx && git commit -m "feat(frontend): add Textbooks zero-skip page ledger workspace"`

---

### Task 3: Wire Navigation in `App.tsx` & Run All 4 UI Verification Gates

**Files:**
- Modify: `frontend/src/App.tsx`

**Interfaces:**
- Consumes: `Textbooks` component, `BookMarked` icon from `lucide-react`
- Produces: 5-tab navigation (`practice | roadmap | exam | speaking | textbooks`) in `App.tsx`

- [ ] **Step 1: Update `frontend/src/App.tsx`**:
  - Extend `ActiveTab` to include `"textbooks"`.
  - Add `{ id: "textbooks", label: "Textbooks", Icon: BookMarked }` to `NAV_ITEMS`.
  - Render `<Textbooks onPracticeStage={(stage) => { setActiveStage(stage); setTab("practice"); }} onCurriculumUpdated={() => { setRoadmapKey((k) => k + 1); refreshStats(); }} />` when `tab === "textbooks"`.
- [ ] **Step 2: Run full frontend tests, typecheck, build, and formatter**:
  - `cd frontend && npx --no-install prettier --write src/App.tsx`
  - `cd frontend && CI=true GIT_TERMINAL_PROMPT=0 npx --no-install vitest run < /dev/null > /tmp/agy-cmd.log 2>&1 && echo "✅ PASS" || { echo "❌ FAIL:"; tail -n 35 /tmp/agy-cmd.log; exit 1; }`
  - `cd frontend && CI=true GIT_TERMINAL_PROMPT=0 npx --no-install -p typescript tsc --noEmit --pretty false && npm run build < /dev/null > /tmp/agy-cmd.log 2>&1 && echo "✅ PASS" || { echo "❌ FAIL:"; tail -n 35 /tmp/agy-cmd.log; exit 1; }`
- [ ] **Step 3: Run ALL 4 mandatory `frontend-design` verification gates** (separated by `;`, never `&&`):
  1. `~/.gemini/skills/impeccable/scripts/impeccable detect frontend/src`
  2. `python3 ~/.gemini/skills/ui-ux-pro-max/scripts/ui_audit.py frontend/src`
  3. Start backend/frontend temporarily (or serve built `frontend/dist` via backend on a temp port `18765`), run `~/.gemini/skills/impeccable/scripts/impeccable detect http://127.0.0.1:18765` and `~/.gemini/skills/impeccable/scripts/impeccable shot http://127.0.0.1:18765 --full --out /tmp/ui-shots-m3`, inspect screenshots (`read_file`) to confirm clean single-line nav, legible light/dark contrast, bounded elements, and zero horizontal overflow on desktop (`1440px`) and mobile (`390px`); kill the temp server when done. Fix any detected issues in one pass and re-verify!
- [ ] **Step 4: Commit** — `git add frontend/src/App.tsx frontend/src/pages/Textbooks.tsx frontend/src/index.css && git commit -m "feat(frontend): wire Textbooks tab and pass UI verification gates"`

---

## Worker Verification & Return Contract
Return a `<200 word` summary: Status, Commit SHAs, Files Changed, Test count/result, and exact pass/fail outcome of all 4 UI verification gates (`impeccable detect`, `ui_audit.py`, computed layout, screenshot check).
