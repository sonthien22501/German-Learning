# Plan M5E: Write-to-Remember Typing Box in LearnStudio (`1. Teach` & `2. Remember`)

Complexity: Easy
Worker Engine: gemini-helium-low
Base SHA: 966e7ad56316f8ea8cfab8c16052590065c9cb5d

## Goal
Add a clean, tactile **"Type to remember"** writing input field directly inside `frontend/src/pages/LearnStudio.tsx` on both **`1. Teach`** (motor-memory encoding while seeing the word) and **`2. Remember`** (active recall typing from English + Vietnamese before revealing!), complete with `UmlautBar` (`ä, ö, ü, Ä, Ö, Ü, ß`), instant German article + capitalization validation, and Enter-key flow.

## Exact UX & Validation Rules (`karpathy-guidelines` + `frontend-design`)
1. **Shared Match Helper (`checkTypedVocabMatch(typed: string, word: VocabItem)`)**:
   - Expected canonical string: `word.article ? "${word.article} ${word.lemma}" : word.lemma` (e.g. `"das Bett"`, `"sprechen"`).
   - Normalize surrounding/multiple spaces (`typed.trim().replace(/\s+/g, " ")`).
   - Return clear states:
     - `"exact"`: exact case-sensitive match to canonical target (e.g. `"das Bett"` — rewards both `[der/die/das]` article AND German noun capitalization!).
     - `"missing_article"`: `word.article` exists and user typed `word.lemma` alone (`"Bett"` or `"bett"`) -> helpful nudge: `"Good — now include the article too: ${word.article} ${word.lemma}"`.
     - `"case_mismatch"`: case-insensitive match (`"das bett"`) when canonical has uppercase noun -> helpful nudge: `"Almost! Capitalize German nouns: ${expected}"` (still offer 1-click accept or retype!).
     - `"mismatch"`: does not match yet.
2. **In `1. Teach` Card (`guidedStep === "teach"`)**:
   - Below the example box (above Previous / Next word), render a clean writing practice block (`border-t pt-4`):
     - Visible `<label htmlFor="teach-write-input">`: `"Type it once to lock it into memory"` (with target hint e.g. `Placeholder: Type "${expected}" (optional — press Enter when matched)`).
     - Text `<input id="teach-write-input">` + compact `UmlautBar` (`onInsert` appends/inserts character at cursor and keeps focus).
     - Live status feedback as the user types or presses `Enter`:
       - When `"exact"` is reached: show crisp green confirmation (`"Matched: ${expected} — press Enter for next word"`), auto-play `playTts(expected, 1.0)` once on first exact match if desired (or keep audio clean), and pressing `Enter` when `"exact"` advances directly to the next word (or `"Start memory check"` on the last word)!
       - Clicking `"Next word"` / `"Previous"` remains unlocked (optional typing, never blocks browsing if user just wants to skim) and resets the input cleanly when `activeTeachWord.id` changes.
3. **In `2. Remember` Card (`guidedStep === "remember"`, before `revealed === true`)**:
   - Right now `2. Remember` only has a `"Show German answer"` button! Upgrade it so the user can **type the German word from memory** before revealing:
     - Visible `<label htmlFor="remember-write-input">`: `"Type the German word from memory (include der/die/das for nouns)"`.
     - Text `<input id="remember-write-input">` + `UmlautBar` + `"Check written answer"` primary button alongside `"Show answer"` secondary button.
     - Pressing `Enter` or clicking `"Check written answer"`:
       - If `"exact"`: reveals the answer card with a green banner (`"Typed from memory: ${expected}!"`), plays `playTts(expected, 1.0)`, and pre-focuses/highlights `"I remembered"` (or lets user press `Enter` again to mark `"I remembered"`!).
       - If `"missing_article"` or `"case_mismatch"`: shows the gentle inline hint (`"Include the article..."` / `"Capitalize German nouns..."`) WITHOUT spoiling the rest so they can fix it in 1 second!
       - If `"mismatch"`: reveals the answer card with honest comparison (`"You typed '${typed}' — answer: ${expected}"`) so they see the exact spelling difference and can practice re-typing it or click `"Still learning"`.
     - Reset typed input & check state cleanly whenever moving to the next recall card.
4. **Tests & Mandatory Verification Gates**:
   - Write RED -> GREEN tests in `frontend/src/pages/LearnStudio.test.tsx` covering:
     1. Typing `"das Bett"` in `1. Teach` shows matched feedback and pressing `Enter` advances to Word 2.
     2. Typing `"Bett"` without `"das"` shows the article reminder (`"das Bett"`), and typing `"das bett"` reminds about German noun capitalization.
     3. Typing the answer in `2. Remember` and submitting reveals the card with `"Typed from memory"` confirmation; `UmlautBar` inserts characters into the input.
   - Run all frontend checks & rebuild `frontend/dist` so the live app at `http://127.0.0.1:8765` immediately serves the new typing box:
     - `cd frontend && CI=true GIT_TERMINAL_PROMPT=0 npx --no-install vitest run < /dev/null`
     - `cd frontend && CI=true GIT_TERMINAL_PROMPT=0 npx --no-install -p typescript tsc --noEmit --pretty false < /dev/null && npm run build`
     - `python3 ~/.gemini/skills/ui-ux-pro-max/scripts/ui_audit.py frontend/src`
     - `~/.gemini/skills/impeccable/scripts/impeccable detect frontend/src`
     - `cd frontend && npx --no-install prettier --write src/`
   - Do NOT run `git commit` (Lead will review diff, inspect live screenshot on `:8765`, and commit).
