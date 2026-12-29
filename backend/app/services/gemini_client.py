from __future__ import annotations

import base64
import json
import os
import time
from pathlib import Path
from typing import Any

import httpx

_DOTENV_CANDIDATES: tuple[Path, ...] = (
    Path(__file__).resolve().parents[2] / ".env",
    Path(__file__).resolve().parents[3] / ".env",
)
_OPENCODE_CONFIG_PATH: Path = Path.home() / ".config" / "opencode" / "opencode.json"
_GEMINI_QUOTA_COOLDOWN_UNTIL: float = 0.0
_GEMINI_QUOTA_COOLDOWN_SECONDS: float = 60.0
_PREFERRED_FALLBACK_MODEL = "deepseek-ai/DeepSeek-V4.1-Flash"


def reset_gemini_quota_cooldown() -> None:
    """Reset the module-level Gemini 429 cooldown circuit breaker."""
    global _GEMINI_QUOTA_COOLDOWN_UNTIL
    _GEMINI_QUOTA_COOLDOWN_UNTIL = 0.0


def _discover_fallback_llm(
    dotenv_values: dict[str, str], *, allow_opencode: bool
) -> tuple[str, str, str]:
    base_url = (
        os.environ.get("FALLBACK_LLM_BASE_URL", "").strip()
        or dotenv_values.get("FALLBACK_LLM_BASE_URL", "").strip()
    )
    api_key = (
        os.environ.get("FALLBACK_LLM_API_KEY", "").strip()
        or dotenv_values.get("FALLBACK_LLM_API_KEY", "").strip()
    )
    model = (
        os.environ.get("FALLBACK_LLM_MODEL", "").strip()
        or dotenv_values.get("FALLBACK_LLM_MODEL", "").strip()
    )
    if base_url and api_key:
        return (base_url.rstrip("/"), api_key, model or _PREFERRED_FALLBACK_MODEL)

    if not allow_opencode or not _OPENCODE_CONFIG_PATH.is_file():
        return ("", "", "")

    try:
        config = json.loads(_OPENCODE_CONFIG_PATH.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return ("", "", "")

    providers = config.get("provider") if isinstance(config, dict) else None
    if not isinstance(providers, dict):
        return ("", "", "")

    allow_river = os.environ.get("ALLOW_RIVER_FALLBACK", "").strip().lower() in (
        "1",
        "true",
        "yes",
    ) or dotenv_values.get("ALLOW_RIVER_FALLBACK", "").strip().lower() in ("1", "true", "yes")
    allowed_providers = ("academic", "river") if allow_river else ("academic",)

    for provider_name in allowed_providers:
        entry = providers.get(provider_name)
        if not isinstance(entry, dict):
            continue
        options = entry.get("options") if isinstance(entry.get("options"), dict) else {}
        prov_url = str(options.get("baseURL") or "").strip().rstrip("/")
        prov_key = str(options.get("apiKey") or "").strip()
        if not prov_url or not prov_key or prov_key.startswith("{"):
            continue
        models = entry.get("models") if isinstance(entry.get("models"), dict) else {}
        if _PREFERRED_FALLBACK_MODEL in models:
            prov_model = _PREFERRED_FALLBACK_MODEL
        elif models:
            prov_model = str(next(iter(models))).strip()
        else:
            prov_model = _PREFERRED_FALLBACK_MODEL
        return (prov_url, prov_key, prov_model)

    return ("", "", "")


def _read_dotenv_values() -> dict[str, str]:
    values: dict[str, str] = {}
    for env_path in _DOTENV_CANDIDATES:
        if not env_path.is_file():
            continue
        try:
            for raw_line in env_path.read_text(encoding="utf-8").splitlines():
                line = raw_line.strip()
                if not line or line.startswith("#"):
                    continue
                if line.startswith("export "):
                    line = line[7:].strip()
                if "=" not in line:
                    continue
                key, val = line.split("=", 1)
                key = key.strip()
                val = val.strip().strip('"').strip("'")
                if key and key not in values and val:
                    values[key] = val
        except OSError:
            continue
    return values


class GeminiClient:
    """Optional Gemini REST API client with strict offline fallback."""

    def __init__(self, api_key: str | None = None, model: str | None = None) -> None:
        dotenv_values: dict[str, str] = {}
        env_key = os.environ.get("GEMINI_API_KEY", "").strip()
        env_model = os.environ.get("GEMINI_MODEL", "").strip()

        if (
            (api_key is None and not env_key)
            or (model is None and not env_model)
            or not os.environ.get("FALLBACK_LLM_BASE_URL", "").strip()
        ):
            dotenv_values = _read_dotenv_values()

        if api_key is not None:
            self._api_key = api_key.strip()
        else:
            self._api_key = env_key or dotenv_values.get("GEMINI_API_KEY", "").strip()

        self.model = (
            model or env_model or dotenv_values.get("GEMINI_MODEL", "") or "gemini-3.5-flash-lite"
        ).strip()

        (
            self._fallback_base_url,
            self._fallback_api_key,
            self._fallback_model,
        ) = _discover_fallback_llm(dotenv_values, allow_opencode=api_key is None)

    def _has_fallback_llm(self) -> bool:
        return bool(self._fallback_base_url and self._fallback_api_key and self._fallback_model)

    def is_enabled(self) -> bool:
        return bool(self._api_key or self._has_fallback_llm())

    _FALLBACK_MODELS: tuple[str, ...] = (
        "gemini-3.1-flash-lite",
        "gemini-3-flash-preview",
    )
    _RETRYABLE_STATUS_CODES: frozenset[int] = frozenset({429, 500, 502, 503, 504})

    def _endpoint_for(self, model: str) -> str:
        return f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"

    def _endpoint(self) -> str:
        return self._endpoint_for(self.model)

    def _candidate_models(self) -> list[str]:
        return list(dict.fromkeys(m for m in (self.model, *self._FALLBACK_MODELS) if m))

    def _extract_response_text(self, body: dict[str, Any]) -> str:
        candidates = body.get("candidates")
        if not isinstance(candidates, list) or not candidates:
            return ""
        content = candidates[0].get("content") if isinstance(candidates[0], dict) else None
        parts = content.get("parts") if isinstance(content, dict) else None
        if not isinstance(parts, list):
            return ""
        return next(
            (
                p["text"]
                for p in reversed(parts)
                if isinstance(p, dict) and isinstance(p.get("text"), str) and not p.get("thought")
            ),
            "",
        )

    def _post_generate(self, payload: dict[str, Any], timeout: float = 8.0) -> dict[str, Any]:
        global _GEMINI_QUOTA_COOLDOWN_UNTIL
        models = self._candidate_models()
        last_exc: Exception | None = None
        all_429 = bool(models)
        for idx, model in enumerate(models):
            is_last = idx == len(models) - 1
            try:
                resp = httpx.post(
                    self._endpoint_for(model),
                    params={"key": self._api_key},
                    json=payload,
                    timeout=timeout,
                )
                resp.raise_for_status()
                return resp.json()
            except httpx.HTTPStatusError as exc:
                last_exc = exc
                status = exc.response.status_code if exc.response is not None else 0
                if status != 429:
                    all_429 = False
                if status in self._RETRYABLE_STATUS_CODES and not is_last:
                    continue
                break
            except httpx.TimeoutException as exc:
                all_429 = False
                last_exc = exc
                if not is_last:
                    continue
                break
            except Exception:
                all_429 = False
                raise
        if all_429:
            _GEMINI_QUOTA_COOLDOWN_UNTIL = time.monotonic() + _GEMINI_QUOTA_COOLDOWN_SECONDS
        if last_exc is not None:
            raise last_exc
        raise RuntimeError("No Gemini models configured")

    def _post_openai_compatible(self, prompt: str, timeout: float = 10.0) -> str | None:
        if not self._has_fallback_llm():
            return None
        url = f"{self._fallback_base_url}/chat/completions"
        headers = {
            "Authorization": f"Bearer {self._fallback_api_key}",
            "Content-Type": "application/json",
        }
        payload: dict[str, Any] = {
            "model": self._fallback_model,
            "messages": [{"role": "user", "content": prompt}],
            "temperature": 0.1,
            "response_format": {"type": "json_object"},
        }
        for attempt in range(2):
            try:
                resp = httpx.post(url, headers=headers, json=payload, timeout=timeout)
                resp.raise_for_status()
                body = resp.json()
                choices = body.get("choices") if isinstance(body, dict) else None
                if not isinstance(choices, list) or not choices:
                    return None
                message = choices[0].get("message") if isinstance(choices[0], dict) else None
                content = message.get("content") if isinstance(message, dict) else None
                if isinstance(content, str) and content.strip():
                    return content.strip()
                return None
            except httpx.HTTPStatusError as exc:
                status = exc.response.status_code if exc.response is not None else 0
                if attempt == 0 and status in (400, 422) and "response_format" in payload:
                    payload = {k: v for k, v in payload.items() if k != "response_format"}
                    continue
                return None
            except Exception:
                return None
        return None

    def _generate_json_text(
        self, prompt: str, *, temperature: float = 0.2, timeout: float = 10.0
    ) -> str | None:
        if self._api_key and time.monotonic() >= _GEMINI_QUOTA_COOLDOWN_UNTIL:
            payload = {
                "contents": [{"parts": [{"text": prompt}]}],
                "generationConfig": {
                    "temperature": temperature,
                    "responseMimeType": "application/json",
                },
            }
            try:
                body = self._post_generate(payload, timeout=timeout)
                text = self._extract_response_text(body)
                if text and text.strip():
                    return text
            except Exception:
                pass
        return self._post_openai_compatible(prompt, timeout=timeout)

    def _extract_json_object(self, text: str) -> dict[str, Any] | None:
        cleaned = text.strip()
        if cleaned.startswith("```"):
            lines = [ln for ln in cleaned.splitlines() if not ln.strip().startswith("```")]
            cleaned = "\n".join(lines).strip()
        try:
            data = json.loads(cleaned)
            return data if isinstance(data, dict) else None
        except json.JSONDecodeError:
            return None

    def generate_exercise_variant(
        self, concept: dict[str, Any], excluded_prompts: list[str]
    ) -> dict[str, Any] | None:
        if not self.is_enabled():
            return None

        excluded_block = "\n".join(f"- {p}" for p in excluded_prompts[-10:]) or "(none)"
        prompt = (
            "Create ONE fresh German grammar exercise as strict JSON only (no markdown). "
            f"Stage: {concept.get('stage_code', 'A1.1')}. "
            f"Concept: {concept.get('title_de', '')} ({concept.get('title_en', '')} / {concept.get('title_vi', '')}). "
            f"Do NOT reuse any of these prompts:\n{excluded_block}\n"
            "Return JSON with exact keys: "
            "exercise_type (one of: article_gender, grammar_cloze, sentence_order, trilingual_translate, speaking_repeat), "
            "prompt_de, prompt_en, prompt_vi, expected_answer, expected_hint, options (array of strings)."
        )
        try:
            text = self._generate_json_text(prompt, temperature=0.7, timeout=10.0)
            if not text:
                return None
            parsed = self._extract_json_object(text)
            if not parsed:
                return None
            required = ("prompt_de", "prompt_en", "prompt_vi", "expected_answer")
            if not all(isinstance(parsed.get(k), str) and parsed[k].strip() for k in required):
                return None
            if parsed["prompt_de"].strip() in set(excluded_prompts):
                return None
            options = parsed.get("options") if isinstance(parsed.get("options"), list) else []
            return {
                "exercise_type": parsed.get("exercise_type") or "grammar_cloze",
                "prompt_de": parsed["prompt_de"].strip(),
                "prompt_en": parsed["prompt_en"].strip(),
                "prompt_vi": parsed["prompt_vi"].strip(),
                "expected_answer": parsed["expected_answer"].strip(),
                "expected_hint": str(parsed.get("expected_hint", "")).strip(),
                "options": [str(o) for o in options],
            }
        except Exception:
            return None

    def translate_subtitles_batch(self, lines: list[str]) -> dict[str, dict[str, str]] | None:
        if not self.is_enabled() or not lines:
            return None

        unique_lines = list(dict.fromkeys(line.strip() for line in lines if line and line.strip()))
        if not unique_lines:
            return None

        results: dict[str, dict[str, str]] = {}
        chunk_size = 25
        for start in range(0, len(unique_lines), chunk_size):
            chunk = unique_lines[start : start + chunk_size]
            indexed_chunk = [{"i": idx, "de": line} for idx, line in enumerate(chunk)]
            prompt = (
                "Translate each German subtitle line into natural English (en) and Vietnamese (vi). "
                "Return strict JSON only (no markdown) with exact schema: "
                '{"translations": [{"i": 0, "de": "<exact input line>", "en": "...", "vi": "..."}]}. '
                "Preserve the exact integer 'i' index and 'de' string for every input item.\n"
                f"Lines:\n{json.dumps(indexed_chunk, ensure_ascii=False)}"
            )
            try:
                text = self._generate_json_text(prompt, temperature=0.2, timeout=8.0)
                if not text:
                    continue
                parsed = self._extract_json_object(text)
                if not parsed or not isinstance(parsed.get("translations"), list):
                    continue
                for entry in parsed["translations"]:
                    if not isinstance(entry, dict):
                        continue
                    raw_i = entry.get("i")
                    de = entry.get("de")
                    en = entry.get("en")
                    vi = entry.get("vi")
                    if (
                        isinstance(raw_i, int)
                        and not isinstance(raw_i, bool)
                        and 0 <= raw_i < len(chunk)
                    ):
                        key = chunk[raw_i]
                    elif isinstance(de, str) and de.strip():
                        key = de.strip()
                    else:
                        continue
                    if isinstance(en, str) and isinstance(vi, str) and en.strip() and vi.strip():
                        results[key] = {"en": en.strip(), "vi": vi.strip()}
            except Exception:
                continue

        return results or None

    def translate_to_trilingual_batch(
        self, items: list[dict[str, str]]
    ) -> dict[str, dict[str, str]] | None:
        if not self.is_enabled() or not items:
            return None

        unique_items: list[dict[str, str]] = []
        seen: set[str] = set()
        for item in items:
            source = str(item.get("source") or "").strip()
            if not source or source in seen:
                continue
            source_lang = str(item.get("source_lang") or "auto").strip().lower()
            if source_lang not in ("de", "en", "vi", "auto"):
                source_lang = "auto"
            seen.add(source)
            unique_items.append({"source": source, "source_lang": source_lang})

        if not unique_items:
            return None

        results: dict[str, dict[str, str]] = {}
        chunk_size = 25
        for start in range(0, len(unique_items), chunk_size):
            chunk = unique_items[start : start + chunk_size]
            indexed_chunk = [
                {"i": idx, "source": item["source"], "source_lang": item["source_lang"]}
                for idx, item in enumerate(chunk)
            ]
            prompt = (
                "Translate each subtitle item into natural, idiomatic everyday German (de), "
                "natural English (en), and natural Vietnamese (vi). "
                "If source_lang is 'de', keep 'de' identical to 'source'. "
                "If source_lang is 'en' or 'vi', produce natural, idiomatic everyday German in 'de' "
                "while keeping the original language accurate. "
                "Preserve the exact integer 'i' index for every item. "
                "Return strict JSON only (no markdown) with exact schema: "
                '{"translations": [{"i": 0, "source": "<exact input>", "de": "<natural idiomatic German>", '
                '"en": "<natural English>", "vi": "<natural Vietnamese>"}]}.\n'
                f"Items:\n{json.dumps(indexed_chunk, ensure_ascii=False)}"
            )
            try:
                text = self._generate_json_text(prompt, temperature=0.2, timeout=8.0)
                if not text:
                    continue
                parsed = self._extract_json_object(text)
                if not parsed or not isinstance(parsed.get("translations"), list):
                    continue
                for entry in parsed["translations"]:
                    if not isinstance(entry, dict):
                        continue
                    raw_i = entry.get("i")
                    source = entry.get("source")
                    de = entry.get("de")
                    en = entry.get("en")
                    vi = entry.get("vi")
                    if (
                        isinstance(raw_i, int)
                        and not isinstance(raw_i, bool)
                        and 0 <= raw_i < len(chunk)
                    ):
                        key = chunk[raw_i]["source"]
                    elif isinstance(source, str) and source.strip():
                        key = source.strip()
                    else:
                        continue
                    if (
                        isinstance(de, str)
                        and isinstance(en, str)
                        and isinstance(vi, str)
                        and de.strip()
                        and en.strip()
                        and vi.strip()
                    ):
                        results[key] = {
                            "de": de.strip(),
                            "en": en.strip(),
                            "vi": vi.strip(),
                        }
            except Exception:
                continue

        return results or None

    def lookup_word(
        self,
        word: str,
        sentence_de: str = "",
        sentence_en: str = "",
        sentence_vi: str = "",
    ) -> dict[str, str] | None:
        clean_word = word.strip()
        if not self.is_enabled() or not clean_word:
            return None

        context_parts = []
        if sentence_de.strip():
            context_parts.append(f"German sentence: {sentence_de.strip()}")
        if sentence_en.strip():
            context_parts.append(f"English translation: {sentence_en.strip()}")
        if sentence_vi.strip():
            context_parts.append(f"Vietnamese translation: {sentence_vi.strip()}")
        context_block = "\n".join(context_parts) if context_parts else "(no sentence context)"

        prompt = (
            "Explain this German word in context for an English/Vietnamese learner. "
            "Return strict JSON only (no markdown) with exact keys: "
            "lemma (dictionary base form), "
            "pos (one of: noun, verb, adjective, adverb, preposition, conjunction, pronoun, particle, other), "
            'article ("der", "die", "das", or "" if not a noun), '
            'plural (plural form for nouns e.g. "die Bücher", else ""), '
            "en (concise English meaning), "
            "vi (concise Vietnamese meaning), "
            "note_en (short 1-sentence learner note in context), "
            "note_vi (short 1-sentence Vietnamese learner note in context).\n"
            f"Word: {clean_word}\n"
            f"{context_block}"
        )
        valid_pos = {
            "noun",
            "verb",
            "adjective",
            "adverb",
            "preposition",
            "conjunction",
            "pronoun",
            "particle",
            "other",
        }
        try:
            text = self._generate_json_text(prompt, temperature=0.2, timeout=12.0)
            if not text:
                return None
            parsed = self._extract_json_object(text)
            if not parsed:
                return None

            en = str(parsed.get("en") or "").strip()
            vi = str(parsed.get("vi") or "").strip()
            if not en and not vi:
                return None

            raw_pos = str(parsed.get("pos") or "other").strip().lower()
            pos = raw_pos if raw_pos in valid_pos else "other"
            raw_article = str(parsed.get("article") or "").strip().lower()
            article = raw_article if raw_article in ("der", "die", "das") else ""
            lemma = str(parsed.get("lemma") or clean_word).strip() or clean_word

            return {
                "lemma": lemma,
                "pos": pos,
                "article": article,
                "plural": str(parsed.get("plural") or "").strip(),
                "en": en,
                "vi": vi,
                "note_en": str(parsed.get("note_en") or "").strip(),
                "note_vi": str(parsed.get("note_vi") or "").strip(),
            }
        except Exception:
            return None

    def generate_vocab_pack(
        self,
        stage_code: str,
        topic: str,
        count: int,
        excluded_lemmas: list[str],
    ) -> list[dict[str, str]] | None:
        if not self.is_enabled():
            return None

        clamped_count = max(1, min(20, int(count)))
        clean_topic = (topic or "Everyday life").strip() or "Everyday life"
        excluded_block = ", ".join(excluded_lemmas[:60]) if excluded_lemmas else "(none)"
        prompt = (
            f"Generate {clamped_count} fresh, high-frequency German vocabulary words for CEFR stage {stage_code} "
            f"on the topic '{clean_topic}' for an English/Vietnamese learner. "
            "Mix useful everyday nouns (with accurate der/die/das article and plural), verbs, adjectives, and adverbs. "
            f"Do NOT include any of these already-known lemmas: {excluded_block}.\n"
            "Return strict JSON only (no markdown) with exact schema: "
            '{"words": [{"lemma": "...", "article": "der|die|das|", "plural": "...", '
            '"pos": "noun|verb|adjective|adverb", "en": "...", "vi": "...", '
            '"example_de": "...", "example_en": "...", "example_vi": "..."}]}. '
            "For non-nouns set article to empty string '' and plural to ''."
        )
        valid_pos = {"noun", "verb", "adjective", "adverb"}
        try:
            text = self._generate_json_text(prompt, temperature=0.7, timeout=20.0)
            if not text:
                return None
            parsed = self._extract_json_object(text)
            if not parsed or not isinstance(parsed.get("words"), list):
                return None

            out: list[dict[str, str]] = []
            for entry in parsed["words"]:
                if not isinstance(entry, dict):
                    continue
                lemma = str(entry.get("lemma") or "").strip()
                en = str(entry.get("en") or "").strip()
                vi = str(entry.get("vi") or "").strip()
                if not lemma or not en or not vi:
                    continue
                raw_article = str(entry.get("article") or "").strip().lower()
                if raw_article not in ("der", "die", "das", ""):
                    continue
                raw_pos = (
                    str(entry.get("pos") or ("noun" if raw_article else "verb")).strip().lower()
                )
                pos = raw_pos if raw_pos in valid_pos else ("noun" if raw_article else "verb")
                article = (
                    raw_article if pos == "noun" and raw_article in ("der", "die", "das") else ""
                )
                if pos == "noun" and not article:
                    continue
                plural = str(entry.get("plural") or "").strip() if pos == "noun" else ""
                example_de = str(entry.get("example_de") or "").strip() or (
                    f"{article} {lemma}." if article else lemma
                )
                example_en = str(entry.get("example_en") or "").strip() or en
                example_vi = str(entry.get("example_vi") or "").strip() or vi
                out.append(
                    {
                        "lemma": lemma,
                        "article": article,
                        "plural": plural,
                        "pos": pos,
                        "en": en,
                        "vi": vi,
                        "example_de": example_de,
                        "example_en": example_en,
                        "example_vi": example_vi,
                    }
                )
            return out or None
        except Exception:
            return None

    def transcribe_audio(self, audio_bytes: bytes, mime_type: str = "audio/webm") -> str | None:
        if not self.is_enabled() or not audio_bytes:
            return None
        b64 = base64.b64encode(audio_bytes).decode("ascii")
        payload = {
            "contents": [
                {
                    "parts": [
                        {
                            "text": (
                                "Transcribe the spoken German verbatim without correcting mistakes. "
                                "Return only the heard German words, nothing else."
                            )
                        },
                        {"inline_data": {"mime_type": mime_type, "data": b64}},
                    ]
                }
            ],
            "generationConfig": {"temperature": 0.0},
        }
        try:
            body = self._post_generate(payload, timeout=15.0)
            text = self._extract_response_text(body)
            return text.strip() or None
        except Exception:
            return None

    def extract_textbook_page(
        self,
        image_bytes: bytes,
        *,
        book_name: str,
        page_number: int,
        default_stage_code: str,
        book_kind: str = "coursebook",
        mime_type: str = "image/jpeg",
    ) -> dict[str, Any] | None:
        if not self.is_enabled() or not image_bytes:
            return None

        b64 = base64.b64encode(image_bytes).decode("ascii")
        prompt = (
            "Extract all German learning content from this textbook page image as strict JSON only (no markdown). "
            f"Book: {book_name} ({book_kind}), Page: {page_number}, Default CEFR stage: {default_stage_code}. "
            "Return JSON with exact keys: "
            "raw_text (string), chapter_label (string), detected_stage_code (string, e.g. A1.1..B2.2), "
            "has_learning_content (boolean; false only for blank/cover/copyright/pure-illustration pages), "
            "concepts (array of {title_de, title_en, title_vi, explanation_en, explanation_vi, formula, examples}), "
            "vocab (array of {lemma, article, plural, pos, en, vi, example_de, example_en, example_vi}), "
            "exercises (array of {exercise_type, prompt_de, prompt_en, prompt_vi, expected_answer, expected_hint, options})."
        )
        payload = {
            "contents": [
                {
                    "parts": [
                        {"text": prompt},
                        {"inline_data": {"mime_type": mime_type, "data": b64}},
                    ]
                }
            ],
            "generationConfig": {
                "temperature": 0.1,
                "responseMimeType": "application/json",
            },
        }
        try:
            body = self._post_generate(payload, timeout=45.0)
            text = self._extract_response_text(body)
            parsed = self._extract_json_object(text)
            if not parsed:
                return None

            raw_text = str(parsed.get("raw_text") or "").strip()
            chapter_label = str(parsed.get("chapter_label") or "").strip()
            detected_stage = str(parsed.get("detected_stage_code") or default_stage_code).strip()
            concepts = (
                [c for c in parsed.get("concepts", []) if isinstance(c, dict)]
                if isinstance(parsed.get("concepts"), list)
                else []
            )
            vocab = (
                [v for v in parsed.get("vocab", []) if isinstance(v, dict)]
                if isinstance(parsed.get("vocab"), list)
                else []
            )
            exercises = (
                [e for e in parsed.get("exercises", []) if isinstance(e, dict)]
                if isinstance(parsed.get("exercises"), list)
                else []
            )
            has_content_raw = parsed.get("has_learning_content")
            has_learning_content = (
                bool(has_content_raw)
                if isinstance(has_content_raw, bool)
                else bool(raw_text or concepts or vocab or exercises)
            )
            return {
                "raw_text": raw_text,
                "chapter_label": chapter_label,
                "detected_stage_code": detected_stage or default_stage_code,
                "has_learning_content": has_learning_content,
                "concepts": concepts,
                "vocab": vocab,
                "exercises": exercises,
            }
        except Exception:
            return None
