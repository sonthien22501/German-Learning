from __future__ import annotations

import base64
import json
import os
from typing import Any

import httpx


class GeminiClient:
    """Optional Gemini REST API client with strict offline fallback."""

    def __init__(self, api_key: str | None = None, model: str | None = None) -> None:
        self._api_key = (
            api_key if api_key is not None else os.environ.get("GEMINI_API_KEY", "")
        ).strip()
        self.model = (model or os.environ.get("GEMINI_MODEL", "gemini-2.5-flash")).strip()

    def is_enabled(self) -> bool:
        return bool(self._api_key)

    def _endpoint(self) -> str:
        return (
            f"https://generativelanguage.googleapis.com/v1beta/models/{self.model}:generateContent"
        )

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
        payload = {
            "contents": [{"parts": [{"text": prompt}]}],
            "generationConfig": {"temperature": 0.7, "responseMimeType": "application/json"},
        }
        try:
            resp = httpx.post(
                self._endpoint(),
                params={"key": self._api_key},
                json=payload,
                timeout=10.0,
            )
            resp.raise_for_status()
            body = resp.json()
            text = body["candidates"][0]["content"]["parts"][0]["text"]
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
            prompt = (
                "Translate each German subtitle line into natural English (en) and Vietnamese (vi). "
                "Return strict JSON only (no markdown) with exact schema: "
                '{"translations": [{"de": "<exact input line>", "en": "...", "vi": "..."}]}. '
                "Preserve the exact 'de' string for every input line.\n"
                f"Lines:\n{json.dumps(chunk, ensure_ascii=False)}"
            )
            payload = {
                "contents": [{"parts": [{"text": prompt}]}],
                "generationConfig": {"temperature": 0.2, "responseMimeType": "application/json"},
            }
            try:
                resp = httpx.post(
                    self._endpoint(),
                    params={"key": self._api_key},
                    json=payload,
                    timeout=15.0,
                )
                resp.raise_for_status()
                body = resp.json()
                text = body["candidates"][0]["content"]["parts"][0]["text"]
                parsed = self._extract_json_object(text)
                if not parsed or not isinstance(parsed.get("translations"), list):
                    return None
                for entry in parsed["translations"]:
                    if not isinstance(entry, dict):
                        continue
                    de = entry.get("de")
                    en = entry.get("en")
                    vi = entry.get("vi")
                    if (
                        isinstance(de, str)
                        and isinstance(en, str)
                        and isinstance(vi, str)
                        and de.strip()
                        and en.strip()
                        and vi.strip()
                    ):
                        results[de.strip()] = {"en": en.strip(), "vi": vi.strip()}
            except Exception:
                return None

        return results or None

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
            resp = httpx.post(
                self._endpoint(),
                params={"key": self._api_key},
                json=payload,
                timeout=15.0,
            )
            resp.raise_for_status()
            body = resp.json()
            text = body["candidates"][0]["content"]["parts"][0]["text"]
            return text.strip() or None
        except Exception:
            return None
