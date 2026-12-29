# Plan M5H: Quota-Proof 3-Tier Dictionary & Subtitle Engine (`Gemini -> River DeepSeek-V4.1-Flash -> Wiktionary/MyMemory`) + LaunchAgent Reload

Complexity: Medium
Worker Engine: gemini-helium-high
Base SHA: 2fb7c7a

## Root Cause Discovered by Lead
1. **Free-Tier `GEMINI_API_KEY` Hit Daily HTTP `429` Quota Limit**:
   - Every Gemini model on the user's AI Studio free-tier key (`gemini-3.5-flash-lite`, `gemini-3.1-flash-lite`, `gemini-3-flash-preview`, `gemini-flash-lite-latest`) is currently returning HTTP `429 You exceeded your current quota`.
   - Because `GeminiClient._post_generate()` only tried Gemini models, BOTH `/api/lookup` (for any non-seeded word like `Feuertopf`) AND `/api/subtitles/enrich` (when `text_de` needed live translation) returned `None` -> showing `"No dictionary entry found."` and `"Translating..."`!
2. **macOS `launchd` Daemon (`com.deutschcompanion.engine`) Was Running Stale Process on `:8765`**:
   - `launchctl` owns port `8765` (`KeepAlive: true`), so `kill -9` + manual `uvicorn` failed with `Errno 48: address already in use` while `launchd` respawned without `--reload`. After code changes, `launchctl kickstart -k gui/$(id -u)/com.deutschcompanion.engine` is required to reload the live server!

## 3-Tier Never-Fail Architecture (`backend/`)
Upgrade `backend/app/services/gemini_client.py` and `backend/app/services/lookup_service.py` so **Dictionary Lookup AND Subtitle Translation NEVER fail even when Gemini hits 429 or has no key**:

### Tier 1: Gemini API (`GEMINI_API_KEY`) — with smart 60-second 429 circuit-breaker!
- In `GeminiClient`: track a module-level `_GEMINI_QUOTA_COOLDOWN_UNTIL: float = 0.0`.
- When Gemini returns HTTP `429` on primary + fallback Gemini model, trip `_GEMINI_QUOTA_COOLDOWN_UNTIL = time.monotonic() + 60.0` so subsequent subtitle cues / word clicks skip dead 429 roundtrips for 60 seconds (saving ~1.2s of wasted latency per request!) and jump **immediately (0ms)** to Tier 2!

### Tier 2: OpenAI-Compatible Fast Reserve (`River DeepSeek-V4.1-Flash` / OpenCode Config Auto-Discovery)
- Add OpenAI-compatible fallback inside `GeminiClient._post_openai_compatible(prompt: str, timeout: float = 10.0) -> str | None`:
  - Check env vars `FALLBACK_LLM_BASE_URL` / `FALLBACK_LLM_API_KEY` / `FALLBACK_LLM_MODEL` first; if unset, auto-discover from `~/.config/opencode/opencode.json` (`provider.river` -> `https://api.river.ai/v1`, `deepseek-ai/DeepSeek-V4.1-Flash`; or `provider.academic` if reachable)!
  - `is_enabled()` returns `True` when EITHER `_api_key` (Gemini) OR a fallback OpenAI-compatible provider is configured!
  - Add a unified `self._generate_json_text(prompt: str, timeout: float = 10.0) -> str | None` method on `GeminiClient` used by `lookup_word`, `translate_subtitles_batch`, `translate_to_trilingual_batch`, `generate_exercise_variant`, and `generate_vocab_pack`:
    1. Try Gemini first (unless `_GEMINI_QUOTA_COOLDOWN_UNTIL > time.monotonic()`).
    2. If Gemini fails/429s/is disabled, immediately call `_post_openai_compatible(prompt, timeout=timeout)` (`POST {base_url}/chat/completions` with `model`, `temperature: 0.1`, `response_format: {"type": "json_object"}` with plain retry if provider rejects `response_format`, returning `choices[0].message.content`)!
  - Verified live benchmark on this machine: `river/deepseek-ai/DeepSeek-V4.1-Flash` returns exact trilingual JSON (`{"lemma":"Feuertopf","pos":"noun","article":"der","plural":"die Feuertöpfe","en":"hot pot","vi":"lẩu"}`) in **~0.9s with HTTP 200**!

### Tier 3: Zero-Key Free Public Dictionary Fallback (`de.wiktionary.org` + `MyMemory` in `lookup_service.py`)
- In `backend/app/services/lookup_service.py`, if both local DB AND `GeminiClient.lookup_word()` return `None` (e.g. if both Gemini and River are ever offline/unconfigured on another machine):
  - Query `https://de.wiktionary.org/w/api.php` (`action=query`, `titles=clean`, `prop=revisions`, `rvprop=content`, `format=json`, `formatversion=2`, `User-Agent: DeutschCompanionApp/1.0 (https://localhost; contact@localhost)`, `timeout=3.5`) to extract exact German grammatical metadata from wikitext:
    - `Genus=m` / `{{m}}` -> `article="der"`, `Genus=f` / `{{f}}` -> `article="die"`, `Genus=n` / `{{n}}` -> `article="das"`
    - `Nominativ Plural=...` -> `plural = f"die {val}"`
    - `{{Wortart|Substantiv|Deutsch}}` -> `pos="noun"`, `Verb` -> `"verb"`, `Adjektiv` -> `"adjective"`, `Adverb` -> `"adverb"`
    - `{{Ü|en|...}}` / `{{Üt|en|...}}` -> English translation; `{{Ü|vi|...}}` / `{{Üt|vi|...}}` -> Vietnamese translation!
  - If `en` or `vi` is still blank, fill missing `en`/`vi` via `https://api.mymemory.translated.net/get` (`langpair=de|en` / `de|vi`, `timeout=3.5`), cache in `word_lookup_cache` (`source="wiktionary"`), and return it!
  - That guarantees **every real German word in existence** gets an article, plural, English, and Vietnamese entry even with ZERO AI API keys!

### Extension Polish (`SubtitleOverlay.ts`)
- In `extension/src/overlay/SubtitleOverlay.ts` (`appendCueContent`): if `cue.translation_source === "translation_unavailable"` and `!cue.text_de.trim()`, instead of leaving a dead `"Translating..."` string forever after the request already finished without German text, show a clean retryable button/link `"Retry German translation"` (or hide the stale `"Translating..."` line when `cue.text_en` / `cue.text_vi` is already displayed, and only show `"Translating..."` while enrichment is genuinely still in-flight before `translation_source` is set!). Specifically:
  - In `youtubeController.ts` (`toFallbackEnriched`), set `translation_source: "pending"` when `!cue.text_de.trim()`.
  - In `SubtitleOverlay.ts`, show `"Translating to German..."` ONLY when `cue.translation_source === "pending"`; if `translation_source === "translation_unavailable"`, don't clutter the subtitle box with fake `"Translating..."` text!

## Tasks & Verification (Strict RED -> GREEN TDD)
1. Write RED -> GREEN tests in `backend/tests/test_m5_audit_and_habit.py` (and `extension/tests/subtitleOverlay.test.ts`):
   - Test 1: When Gemini returns HTTP `429` on all Gemini models, `GeminiClient` trips the 60s 429 circuit-breaker and automatically succeeds via the OpenAI-compatible fallback (`lookup_word("Feuertopf")` AND `translate_to_trilingual_batch(...)` both return valid German/English/Vietnamese!).
   - Test 2: When both Gemini and OpenAI-compatible fallback are disabled, `lookup_word` falls back to Tier 3 Wiktionary parser and extracts `article="der"`, `plural="die Feuertöpfe"`, `pos="noun"` from mocked Wiktionary wikitext.
   - Test 3: `SubtitleOverlay` shows `"Translating to German..."` only when `translation_source === "pending"`, never getting stuck on `"Translating..."` after `translation_unavailable`.
2. Run all checks:
   - `cd backend && uv run ruff check --fix -q && uv run ruff format -q && uv run pytest -q --tb=short --no-header`
   - `cd extension && npx --no-install vitest run && npx --no-install -p typescript tsc --noEmit --pretty false && npm run build && npx --no-install prettier --write src/ tests/`
3. Do NOT run `git commit` (Lead will run `launchctl kickstart -k` on `com.deutschcompanion.engine`, verify live `curl /api/lookup` for `"Feuertopf"` + live Vietnamese subtitle translation on `:8765`, and commit).
