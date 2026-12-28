# Plan: Universal Any-Language → German Immersion Subtitles + Launchd Gemini Env

- **Base SHA**: `7ac6f40`
- **Branch**: `feat/extension-dock-placement`
- **Complexity**: Medium
- **Worker Engine**: `gemini-helium-high`
- **Skills to Follow**: `karpathy-guidelines`

## Goal
Turn **any** YouTube video with English, Vietnamese, or German captions into a German learning experience:
1. Detect source caption language (`de`, `en`, `vi`, or `auto`).
2. When watching an **English** or **Vietnamese** video, translate cues into **natural, idiomatic German (`text_de`)** + missing third language (`text_vi` / `text_en`) via Gemini (cached in SQLite `subtitle_cache`), and run `annotate_german_text()` on the **translated German sentence** so clickable `[der/die/das]` noun chips, grammar highlights, Anna TTS, and Save to Study Deck work on EVERY video!
3. When watching a **German** video, preserve original `text_de` and translate to natural `en` + `vi` (existing behavior preserved).
4. Forward `GEMINI_API_KEY` (and optional `GEMINI_MODEL`) from the shell into `com.deutschcompanion.engine.plist` in `macos-daemon/scripts/install-launchd.sh` (only when set in env; never hardcode keys) and support optional gitignored `.env` loading in `GeminiClient`.

## Files to Modify
1. `backend/app/services/gemini_client.py`
   - Support reading `GEMINI_API_KEY` / `GEMINI_MODEL` from environment, with optional fallback reading key=value pairs from `backend/.env` or repo-root `.env` ONLY when `api_key is None` and the env var is unset/empty (do NOT read `.env` when `api_key=""` is explicitly passed in unit tests!).
   - Add `translate_to_trilingual_batch(self, items: list[dict[str, str]]) -> dict[str, dict[str, str]] | None`:
     - Each item is `{"source": "<text>", "source_lang": "de" | "en" | "vi" | "auto"}`.
     - Sends chunks of up to 25 unique items to Gemini asking for strict JSON:
       `{"translations": [{"source": "<exact input>", "de": "<natural idiomatic German>", "en": "<natural English>", "vi": "<natural Vietnamese>"}]}`.
     - Prompt explicitly instructs: if `source_lang` is `"de"`, keep `"de"` identical to `"source"`; if `"en"` or `"vi"`, produce natural, idiomatic everyday German in `"de"` while keeping the original language accurate.
     - Returns `dict[source_text, {"de": ..., "en": ..., "vi": ...}]` (preserving completed chunks on partial failures, returning `None` if offline or empty).
   - Keep `translate_subtitles_batch(self, lines: list[str])` intact and backward-compatible for existing callers/tests.
2. `backend/app/services/subtitle_service.py`
   - Add `detect_caption_language(text: str) -> str` returning `"de" | "en" | "vi"`:
     - If text contains Vietnamese-specific diacritics (`[ăâđêôơưĂÂĐÊÔƠƯ]` or combined tone marks like `ạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỷỹỵ`), return `"vi"`.
     - If text contains German-specific characters (`[äöüßÄÖÜ]`), return `"de"`.
     - Otherwise score lowercase word tokens against compact stopword sets:
       - `_DE_MARKERS`: `{"ich", "nicht", "und", "der", "die", "das", "den", "dem", "des", "ein", "eine", "einen", "einem", "ist", "sind", "war", "haben", "habe", "hat", "wir", "ihr", "sie", "mit", "auf", "für", "aber", "weil", "dass", "auch", "noch", "schon", "heute", "hier", "oder", "wenn", "sehr", "kann", "muss", "will", "wird", "werden", "durch", "zum", "zur", "im", "am", "aus", "bei", "nach", "über", "ohne"}`
       - `_EN_MARKERS`: `{"the", "and", "that", "this", "with", "from", "have", "has", "they", "them", "their", "what", "which", "your", "you", "you're", "don't", "can't", "won't", "didn't", "doesn't", "isn't", "aren't", "it's", "i'm", "we're", "they're", "today", "putting", "taking", "most", "into", "about", "just", "really", "because", "would", "could", "should", "there", "where", "when", "why", "how", "are", "was", "were", "been", "being", "will", "not", "but", "for", "our", "out", "all", "one", "get", "make", "like", "going", "know", "think", "more", "very", "some", "these", "those", "here", "only", "then", "than", "now", "well"}`
     - Return `"en"` ONLY when `en_score >= 2 and en_score > de_score` (or `en_score >= 1 and de_score == 0` when an English contraction like `i'm`, `it's`, `don't`, `you're`, `we're`, `that's`, `'s` appears). Otherwise default to `"de"` (zero false positives on short German sentences!).
   - Update `enrich_subtitles(conn, cues, gemini=None, include_translations=True)`:
     - Each cue may provide `text_de`, `text_en`, `text_vi`, and optional `source_lang` (`"de" | "en" | "vi" | "auto"`, default `"auto"`).
     - Resolve source text & language per cue:
       - If `source_lang == "en"` (or `text_de == ""` and `text_en != ""`): source is `text_en`, `src_lang = "en"`.
       - Else if `source_lang == "vi"` (or `text_de == ""` and `text_vi != ""`): source is `text_vi`, `src_lang = "vi"`.
       - Else if `text_de != ""`:
         - If `source_lang == "de"`: source is `text_de`, `src_lang = "de"`.
         - Else (`source_lang == "auto"`): run `detected = detect_caption_language(text_de)`.
           - If `detected == "en"` and not `caller_en`: treat `text_de` as English (`caller_en = text_de`, `text_de = ""`, `src_lang = "en"`, `source = caller_en`).
           - Else if `detected == "vi"` and not `caller_vi`: treat `text_de` as Vietnamese (`caller_vi = text_de`, `text_de = ""`, `src_lang = "vi"`, `source = caller_vi`).
           - Else: `src_lang = "de"`, `source = text_de`.
     - Cache key:
       - When `src_lang == "de"`: keep exact `_hash_de(text_de)` for backward compatibility!
       - When `src_lang in ("en", "vi")`: use `_hash_source(src_lang, source_text)` = `sha256(f"{src_lang}:{normalized}")`.
     - Translation resolution:
       - Look up cache in `subtitle_cache` (now using `text_de`, `text_en`, `text_vi` from cache!).
       - For `src_lang == "de"` missing entries: use `client.translate_subtitles_batch` (keeps existing mock tests passing!) OR `translate_to_trilingual_batch` if `translate_subtitles_batch` is not overridden. Specifically: call `client.translate_subtitles_batch(de_lines)` for `src_lang == "de"` cues (100% compatible with existing tests that mock `translate_subtitles_batch`!), and call `client.translate_to_trilingual_batch(non_de_items)` for `src_lang in ("en", "vi")` cues!
       - If a non-German cue (`src_lang in ("en", "vi")`) cannot be translated because Gemini is offline:
         - Do NOT duplicate English text into `text_de` or `text_vi`! Leave `text_de = ""` (and empty missing target language), `tokens = []`, `translation_source = "needs_gemini"` so the UI never shows 3 identical lines of English!
       - Once `resolved_de` is obtained (either original DE or Gemini-translated DE): run `annotate_german_text(resolved_de, conn=conn)["tokens"]` on `resolved_de`!
     - Ensure `out_cues` always returns `{index, start_ms, end_ms, text_de, text_en, text_vi, translation_source, tokens}`.
3. `backend/app/main.py`
   - Add optional `source_lang: str = "auto"` to `SubtitleCueInput`.
4. `extension/src/types.ts` & `extension/src/background/serviceWorker.ts`
   - Add `export type CaptionSourceLang = "de" | "en" | "vi" | "auto";` and optional `source_lang?: CaptionSourceLang;` on `AlignedCue`.
   - Include `cue.source_lang ?? "auto"` in `makeCueCacheKey` in `serviceWorker.ts`.
5. `extension/src/youtube/captionExtractor.ts`
   - Add `alignAnyPrimaryTrack(deCues, viCues, enCues)` (or update `alignParallelTracks` + add `normalizeLiveCaptionText(raw: string)` that collapses YouTube ASR spacing around apostrophes like `I ' m` → `I'm`, `Japan ' s` → `Japan's`, `don ' t` → `don't`).
   - When `deCues` is empty but `enCues` or `viCues` is non-empty, align around `enCues` (with `text_de: ""`, `source_lang: "en"`) or `viCues` (with `text_de: ""`, `source_lang: "vi"`).
6. `extension/src/content/youtubeController.ts`
   - In `handleNavigate()`:
     - Do not bail out solely because `!selected.de`! Proceed if ANY of `selected.de`, `selected.en`, or `selected.vi` exists.
     - Fetch available tracks and align (setting `source_lang` to `"de"`, `"en"`, or `"vi"` depending on primary track).
   - In `startLiveObserver()`:
     - Normalize `liveText` with `normalizeLiveCaptionText(segments.join(" "))`.
     - Send `text_de: liveText, source_lang: "auto"` to `ENRICH_CUES` so the backend auto-detects EN/VI/DE and translates EN/VI into annotated German!
7. `extension/src/overlay/SubtitleOverlay.ts`
   - When `cue.translation_source === "needs_gemini"` and `!cue.text_de.trim()`, show a clean compact 1-line note inside the dock/card (above the EN/VI line): `"German translation needs Gemini API key enabled in Local Brain"` so the user knows immediately instead of seeing duplicate English!
8. `macos-daemon/scripts/install-launchd.sh`
   - If `${GEMINI_API_KEY:-}` is non-empty, write `<key>GEMINI_API_KEY</key><string>$(xml_escape "${GEMINI_API_KEY}")</string>` inside the `EnvironmentVariables` dict of `com.deutschcompanion.engine.plist` (and `GEMINI_MODEL` if set). Keep `--dry-run` passing `plutil -lint`.

## TDD Execution Steps
1. **RED (Backend)**: Add unit tests in `backend/tests/test_subtitles.py` for:
   - `detect_caption_language`: English sentence (`"So today I'm putting that to the test by taking Japan's most popular foods"`), Vietnamese sentence (`"Hôm nay tôi thử món ăn ngon nhất ở Nhật"`), German sentence (`"Heute stelle ich das auf die Probe"`, `"Der Hund spielt im Park"`).
   - `GeminiClient.translate_to_trilingual_batch` JSON parsing & offline fallback.
   - `enrich_subtitles` with English cue (`source_lang="en"` and `source_lang="auto"` inside `text_de`): calls `translate_to_trilingual_batch`, caches result, returns translated German `text_de` WITH `[der/die/das]` noun tokens (`annotate_german_text`), `text_en`, `text_vi`, and hits SQLite cache on 2nd call!
   - `enrich_subtitles` with English cue while Gemini is offline: returns `text_de=""`, `tokens=[]`, `translation_source="needs_gemini"` (never duplicates English into 3 lines).
2. **RED (Extension)**: Add unit tests in `extension/tests/captionExtractor.test.ts`, `extension/tests/youtubeController.test.ts`, `extension/tests/subtitleOverlay.test.ts` for:
   - `normalizeLiveCaptionText` (`"So today I ' m taking Japan ' s food"` -> `"So today I'm taking Japan's food"`).
   - `handleNavigate` on an English-only video (`en` track, no `de` track) aligns cues with `source_lang: "en"` and sends to `ENRICH_CUES`.
   - `startLiveObserver` sends `source_lang: "auto"` with normalized text.
   - `SubtitleOverlay` displays the `needs_gemini` hint when `translation_source === "needs_gemini"` and `text_de === ""`.
3. **GREEN**: Implement backend, extension, and `install-launchd.sh` changes cleanly.
4. **Verify, Format & Build**:
   - Backend tests & format: `cd backend && uv run pytest -q --tb=short --no-header && uv run ruff check --fix -q && uv run ruff format -q && uv run pytest -q --tb=short --no-header`
   - Extension tests, typecheck, format & build: `cd extension && npx --no-install vitest run && npx --no-install -p typescript tsc --noEmit --pretty false && npx --no-install prettier --write src/ tests/ && npx --no-install vitest run && npm run build`
   - Launchd dry-run test with dummy env: `GEMINI_API_KEY="test-key-123" ./macos-daemon/scripts/install-launchd.sh --dry-run /tmp/dc-plists-test && grep -q "GEMINI_API_KEY" /tmp/dc-plists-test/com.deutschcompanion.engine.plist && rm -rf /tmp/dc-plists-test`
   - Static UI audits (separate with `;`): `~/.gemini/skills/impeccable/scripts/impeccable detect extension/src`; `python3 ~/.gemini/skills/ui-ux-pro-max/scripts/ui_audit.py extension/src`
5. **Commit**: Stage modified files (`backend/`, `extension/`, `macos-daemon/scripts/install-launchd.sh`) and commit cleanly on `feat/extension-dock-placement`.

## Review Focus (Top 5 Edge Cases)
1. **Zero regressions on German cues**: Short German phrases (`"Arbeit macht Spaß"`, `"Ich trinke Kaffee"`, `"Der Hund spielt im Park"`) must still classify as `"de"` and hit the existing `translate_subtitles_batch` path.
2. **English ASR live captions**: `"So today I ' m putting that to the test by taking Japan ' s most popular foods and"` normalizes contractions, detects `"en"`, translates into idiomatic German + Vietnamese, and tags German nouns (`[die] Probe`, `[das] Essen`, etc.) as clickable chips!
3. **Offline non-German honesty**: When Gemini is offline on an English video, `text_de` stays empty (`translation_source: "needs_gemini"`) instead of echoing English 3 times.
4. **SQLite cache isolation**: English/Vietnamese source hashes (`en:...`, `vi:...`) never collide with German source hashes, and cached German translations re-annotate cleanly on replay without re-calling Gemini.
5. **Launchd XML safety**: `GEMINI_API_KEY` is XML-escaped in `install-launchd.sh`, omitted cleanly when unset, passes `plutil -lint`, and is never committed to git.
