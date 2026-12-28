# Plan: External YouTube Subtitle Dock (`below` / `side` / `overlay`)

- **Base SHA**: `38c4b043fcf756f431049f06d660414d529bd2a4`
- **Branch**: `feat/extension-dock-placement`
- **Complexity**: Medium
- **Worker Engine**: `gemini-helium-high`
- **Surface Mode**: Operate (YouTube watch-page docked learning bar)
- **Skills to Follow**: `frontend-design`, `karpathy-guidelines`

## Goal
Move DeutschCompanion YouTube subtitles **outside the video by default** so they never collide with burned-in German subtitles (e.g., Easy German) or cover the speaker's face when inspecting a word. Provide 3 placements — **Below video** (default), **Side panel**, and **On video (overlay)** — with zero-jump reserved height, inline docked word inspector, automatic Dark/Light YouTube theme sync, automatic Fullscreen/Shorts overlay fallback, and a calm waiting hint when captions have not arrived yet.

## Files to Modify
1. `extension/src/types.ts`
   - Add `export type SubtitlePlacement = "below" | "side" | "overlay";`
   - Add `placement: SubtitlePlacement;` to `ExtensionSettings` with `DEFAULT_SETTINGS.placement = "below"`.
2. `extension/src/chromeBridge.ts`
   - Verify `loadChromeSettings()` merges stored settings over `DEFAULT_SETTINGS` and validates `placement` falls back to `"below"` if missing/invalid.
3. `extension/src/overlay/SubtitleOverlay.ts`
   - Add callbacks to `SubtitleOverlayCallbacks`:
     - `onChangePlacement?: (placement: SubtitlePlacement) => void`
     - `onToggleAllArticles?: () => void`
     - `onReplayCue?: () => void`
   - Add host attributes: `data-mode="below" | "side" | "overlay"` and `data-theme="dark" | "light"`.
   - Add public methods:
     - `remount(parent: HTMLElement, mode: SubtitlePlacement, position?: "prepend" | "append"): void` — moves `this.host` into `parent` (`prepend` uses `insertBefore(host, parent.firstChild)`, `append` uses `appendChild(host)`), updates `mode` / `data-mode`, and re-renders cleanly without losing state or re-binding document listeners.
     - `setTheme(theme: "dark" | "light"): void` — sets `data-theme` on `this.host`.
     - `clearHistory(): void` — clears `lastCue` on video navigation.
   - Track `private lastCue: EnrichedCue | null = null;` updated whenever `renderCue(cue)` receives a non-null cue.
   - **Docked Mode (`below` / `side`) Layout & Craft (`frontend-design` + `karpathy-guidelines`)**:
     - Host: `position: relative; display: block; width: 100%; z-index: 20; pointer-events: auto;` (`below`: `margin: 12px 0;`, `side`: `margin: 0 0 16px 0;`).
     - Stage: `position: relative; left: auto; bottom: auto; transform: none; width: 100%; align-items: stretch;`.
     - Card: full width, subtle hairline border, reserved `min-height: 96px` (`below`) / `120px` (`side`) so YouTube's title and sidebar never jump vertically between spoken cues.
     - Compact single-row dock header (`display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap`):
       - Left: quiet brand label `DeutschCompanion` (sentence case, no fake live dots) + inline offline badge if offline.
       - Right: compact segmented placement toggle (`Below`, `Side`, `Video` — `role="group"`, `aria-label="Subtitle placement"`, `aria-pressed`), plus compact `[der/die/das]` toggle button (`Alt+A`) and `Replay` icon+label button (`Alt+←`). All buttons `whitespace-nowrap`, `gap > 0`, visible `:focus-visible`, `>= 32px` height.
     - Subtitle body:
       - Centered in `below` mode, left-aligned in `side` mode.
       - When `currentCue` is non-null: render DE (clickable `[der/die/das]` noun tokens + grammar highlights), VI, EN lines.
       - When `currentCue` is null in docked mode (`below` / `side`):
         - If `lastCue` exists: render `lastCue` with class `dc-cue-stale` (`opacity: 0.68`) so learners can finish reading or click a noun right after the line ends without layout jump.
         - If `lastCue` is null: render a calm 1-line waiting state (`.dc-empty-hint`): `"Waiting for German captions (turn on YouTube CC if needed)"`.
       - In `overlay` mode: preserve existing transparent hide-between-cues behavior (`if (!cue) return`).
     - **Docked Word Inspector**:
       - In `below` / `side` modes, render `.dc-popover` **inline inside `.dc-card`** below the subtitle body (separated by a `1px solid var(--dc-border)` divider, `width: 100%`, `box-shadow: none`) so it NEVER floats over the video or hides the speaker's face!
       - In `overlay` mode, keep existing floating popover above `.dc-card`.
     - **Paired Dark & Light Themes (`>= 4.5:1` WCAG AA contrast)**:
       - Default / `:host([data-theme="dark"])`: dark YouTube-matched surface `#181b22`, `#f4f6fa` text, `#fde68a` VI, `#cbd5e1` EN, dark noun chips (`der`/`die`/`das`).
       - `:host([data-theme="light"])`: crisp light surface `#ffffff` / `#f8fafc`, `#0f172a` text, `#92400e` VI, `#334155` EN, `#e2e8f0` border, high-contrast light noun chips (`der`: `#1d4ed8` on `#eff6ff` border `#93c5fd`; `die`: `#be123c` on `#fff1f2` border `#fda4af`; `das`: `#047857` on `#ecfdf5` border `#6ee7b7`).
4. `extension/src/content/youtubeController.ts`
   - Implement `resolveMountTarget(): { parent: HTMLElement; mode: SubtitlePlacement; position: "prepend" | "append" } | null`:
     - If `!this.player`, return `null`.
     - If `Boolean(this.deps.doc.fullscreenElement)` or `/^\/shorts\//.test(this.deps.win.location.pathname)`: return `{ parent: this.player, mode: "overlay", position: "append" }`.
     - If `this.settings.placement === "below"`:
       - Prefer `this.deps.doc.getElementById("below")` -> `{ parent: below, mode: "below", position: "prepend" }`.
       - Fallback: `this.player` with `mode: "overlay", position: "append"`.
     - If `this.settings.placement === "side"`:
       - Prefer `this.deps.doc.getElementById("secondary-inner") ?? this.deps.doc.getElementById("secondary")` (only if not hidden via `el.hidden` or `el.style.display === "none"`) -> `{ parent: secondary, mode: "side", position: "prepend" }`.
       - Fallback to `below` (`#below`), then `overlay` (`#movie_player`).
     - If `this.settings.placement === "overlay"`:
       - Return `{ parent: this.player, mode: "overlay", position: "append" }`.
   - Implement `syncMountPlacement()` called from `attachToPlayer()`, `applySettings()`, `urlPollTimer`, and a new `fullscreenchange` listener on `this.deps.doc` (cleaned up in `destroy()`). Only call `overlay.remount(...)` when the target parent or resolved mode actually changed!
   - Implement `syncTheme()` checking `this.deps.doc.documentElement.hasAttribute("dark")` (defaulting to `"dark"` if YouTube dark attribute is present, `"light"` when absent, or when `dark` attribute toggles via `MutationObserver` on `document.documentElement` with `{ attributes: true, attributeFilter: ["dark"] }`, cleaned up in `destroy()`). Note: in `overlay` mode, always keep `"dark"` theme for legibility over video!
   - Wire `SubtitleOverlay` callbacks:
     - `onChangePlacement`: updates & emits `settings.placement`.
     - `onToggleAllArticles`: toggles & emits `settings.showAllArticles`.
     - `onReplayCue`: replays `activeCueIndex` (or last cue) by seeking `video.currentTime = Math.max(0, cue.start_ms / 1000)`.
   - Add keyboard shortcut `Alt+P` in `onKeyDown`: cycles `placement` through `["below", "side", "overlay"]` and emits settings.
   - In `handleNavigate(videoId)`: call `this.overlay?.clearHistory()` so previous video's last cue is never shown on a new video.
5. `extension/src/popup/popup.html` & `extension/src/popup/popup.ts`
   - Add `<select id="select-placement">` row (`Subtitle placement`: `Below video`, `Side panel`, `On video`) in `Learning aids`.
   - Update footer hint to: `Alt+D toggle · Alt+A articles · Alt+P position · Alt+← replay`.
   - Bind `select-placement` in `popup.ts` to persist `settings.placement`.

## TDD Execution Steps
1. **RED**: Add/update unit tests first in:
   - `extension/tests/subtitleOverlay.test.ts`: test docked `below` / `side` rendering, zero-jump stale cue & waiting hint, inline inspector inside card, theme switching (`dark`/`light`), dock header controls (`onChangePlacement`, `onToggleAllArticles`, `onReplayCue`), and `remount()` preserving state.
   - `extension/tests/youtubeController.test.ts`: test default `below` mounting into `#below` (prepend before video title), `side` mounting into `#secondary-inner`, fallback to `overlay` when `#below` missing or on `/shorts/` or during `fullscreenchange`, restoring dock on exit fullscreen, `Alt+P` cycling placement, theme observer toggling `data-theme`, and `clearHistory` on video change.
   - `extension/tests/popup.test.ts`: test `select-placement` initial value (`below`) and persisting `side`/`overlay` updates.
2. **GREEN**: Implement changes cleanly across `types.ts`, `chromeBridge.ts`, `SubtitleOverlay.ts`, `youtubeController.ts`, `popup.html`, and `popup.ts`.
3. **Verify, Format & Build**:
   - Run unit tests: `cd extension && npx --no-install vitest run`
   - Run typecheck & build: `cd extension && npx --no-install -p typescript tsc --noEmit --pretty false && npm run build`
   - Run static UI audits (separate with `;`):
     - `~/.gemini/skills/impeccable/scripts/impeccable detect extension/src`
     - `python3 ~/.gemini/skills/ui-ux-pro-max/scripts/ui_audit.py extension/src`
   - Format modified files: `cd extension && npx --no-install prettier --write src/ tests/`
   - Re-run tests + build after formatting to guarantee 100% green `extension/dist/`.
4. **Commit**: Stage all modified files under `extension/` (do NOT commit unrelated files) and commit cleanly on `feat/extension-dock-placement`.

## Review Focus (Top 5 Edge Cases)
1. **Fullscreen transition**: Entering fullscreen (`document.fullscreenElement` set) moves overlay into `#movie_player` (`data-mode="overlay"`, dark theme); exiting fullscreen restores `#below` or `#secondary-inner` without losing current cue or settings.
2. **YouTube Shorts & missing `#below`**: On `/shorts/<id>` or when `#below` has not rendered yet, gracefully mounts as `overlay` inside `#movie_player`, then snaps to `#below` as soon as `#below` appears in DOM.
3. **Zero layout jump & video switch**: In `below`/`side` mode, gaps between captions keep the last cue dimmed (clickable) inside a reserved `min-height` box, and navigating to a new video calls `clearHistory()` so stale captions from the previous video never leak.
4. **Backward-compatible settings**: Existing users with saved `chrome.storage.sync` lacking `placement` seamlessly default to `"below"` without throwing or rendering blank.
5. **Both Dark & Light YouTube themes**: `data-theme="dark"` and `data-theme="light"` maintain `>= 4.5:1` contrast, no card-in-card visual noise, and overlay mode always stays dark over video frames.
