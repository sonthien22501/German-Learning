from __future__ import annotations

import difflib
import functools
import importlib.util
import re
import shutil
import subprocess
import tempfile
from pathlib import Path
from typing import Any

from app.services.gemini_client import GeminiClient

_WORD_RE = re.compile(r"[A-Za-zÄÖÜäöüß]+")
MAX_TTS_CHARS = 1200


def whisper_available() -> bool:
    return importlib.util.find_spec("faster_whisper") is not None


class NoASREngineError(RuntimeError):
    """Raised when audio transcription is requested but no ASR engine is available."""


@functools.lru_cache(maxsize=1)
def _load_whisper_model() -> Any:
    from faster_whisper import WhisperModel  # type: ignore[import-not-found]

    return WhisperModel("small", device="cpu", compute_type="int8")


_EXT_TO_MIME: dict[str, str] = {
    ".webm": "audio/webm",
    ".mp4": "audio/mp4",
    ".m4a": "audio/mp4",
    ".wav": "audio/wav",
    ".ogg": "audio/ogg",
}


def _detect_audio_mime(filename: str, content_type: str | None = None) -> str:
    if content_type:
        base = content_type.split(";", 1)[0].strip().lower()
        if base in _EXT_TO_MIME.values():
            return base
    ext = Path(filename or "").suffix.lower()
    return _EXT_TO_MIME.get(ext, "audio/webm")


def _tokenize_words(text: str) -> list[str]:
    return _WORD_RE.findall(text or "")


def _normalize_word(word: str) -> str:
    return word.strip().lower()


def _detect_german_traps(target: str, spoken: str) -> tuple[list[str], list[str]]:
    t = _normalize_word(target)
    s = _normalize_word(spoken)
    tips_en: list[str] = []
    tips_vi: list[str] = []

    if "ü" in t and "ü" not in s and "u" in s:
        tips_en.append(
            "Say 'ü' by forming 'ee' with your tongue while rounding your lips tightly (not plain 'u')."
        )
        tips_vi.append(
            "Âm 'ü': giữ lưỡi như phát âm 'i' nhưng chu tròn môi chặt (không đọc thành 'u' thường)."
        )

    if "ö" in t and "ö" not in s and "o" in s:
        tips_en.append(
            "Say 'ö' by shaping 'eh/ay' with your tongue while rounding your lips (not plain 'o')."
        )
        tips_vi.append(
            "Âm 'ö': đặt lưỡi như phát âm 'ê/e' nhưng chu tròn môi (không đọc thành 'o' thường)."
        )

    if "ä" in t and "ä" not in s and ("a" in s or "e" in s):
        tips_en.append("Watch 'ä' — pronounce it as an open 'eh' sound, distinct from 'a'.")
        tips_vi.append("Chú ý âm 'ä' — mở miệng phát âm giống 'e/ê' mở, khác với 'a'.")

    if "ch" in t and "ch" not in s:
        if "k" in s or "c" in s or "sh" in s or "sch" in s:
            tips_en.append(
                "Soft German 'ch' (ich-Laut) is a breathy friction sound like 'h' in 'huge' — never hard 'k' or 'sh'."
            )
            tips_vi.append(
                "Âm 'ch' tiếng Đức (ich-Laut) là âm xát nhẹ đẩy hơi qua vòm họng, không đọc thành 'k' hay 'sh'."
            )

    if "ei" in t and "ie" in s:
        tips_en.append(
            "Swap alert: 'ei' sounds like English 'eye' [aɪ], whereas 'ie' sounds like long 'ee' [iː]."
        )
        tips_vi.append("Dễ nhầm: 'ei' đọc là 'ai' [aɪ], còn 'ie' đọc là 'i' kéo dài [iː].")
    elif "ie" in t and "ei" in s:
        tips_en.append("Swap alert: 'ie' sounds like long 'ee' [iː], not 'eye' ('ei').")
        tips_vi.append("Dễ nhầm: 'ie' đọc là 'i' kéo dài [iː], không phải 'ai' ('ei').")

    if "z" in t and "z" not in s and "s" in s:
        tips_en.append(
            "German 'z' is always a crisp 'ts' [ts] sound (like 'cats'), never plain 's'."
        )
        tips_vi.append("Chữ 'z' tiếng Đức luôn đọc bật thành 'ts' [ts], không đọc là 's' thường.")

    if "ß" in t and "ß" not in s and "ss" not in s and "s" in s:
        tips_en.append("German 'ß' is a sharp voiceless 'ss' after a long vowel.")
        tips_vi.append("Chữ 'ß' đọc thành âm 's' vô thanh sắc và rõ sau nguyên âm dài.")

    if "w" in t and "w" not in s and "v" in s:
        tips_en.append(
            "German 'w' sounds like English 'v' [v], while German 'v' usually sounds like 'f'."
        )
        tips_vi.append("Chữ 'w' tiếng Đức đọc như 'v', còn chữ 'v' thường đọc như 'f'.")

    if "v" in t and "v" not in s and "f" in s:
        tips_en.append("German 'v' in native words is pronounced like 'f' [f].")
        tips_vi.append("Chữ 'v' trong từ thuần Đức thường đọc thành 'f'.")

    return tips_en, tips_vi


def _score_word_pair(target: str, spoken: str) -> tuple[int, str, str, str]:
    t_norm = _normalize_word(target)
    s_norm = _normalize_word(spoken)
    if t_norm == s_norm:
        return 100, "exact", "", ""

    tips_en, tips_vi = _detect_german_traps(target, spoken)
    ratio = difflib.SequenceMatcher(None, t_norm, s_norm).ratio()

    if tips_en:
        # Enforce honest penalty whenever a German trap sound is dropped or swapped
        score = max(25, min(55, int(round(ratio * 60))))
        status = "close" if ratio >= 0.45 else "wrong"
        return score, status, " ".join(tips_en), " ".join(tips_vi)

    if ratio >= 0.6:
        score = int(round(ratio * 80))
        return (
            score,
            "close",
            f"Close match for '{target}' (heard '{spoken}'). Slow down and articulate each syllable.",
            f"Gần đúng từ '{target}' (nghe thành '{spoken}'). Hãy đọc chậm và rõ từng âm tiết.",
        )

    score = int(round(ratio * 40))
    return (
        score,
        "wrong",
        f"Expected '{target}', but heard '{spoken}'. Listen to Anna's TTS and repeat.",
        f"Cần đọc '{target}', nhưng nghe thành '{spoken}'. Hãy nghe lại giọng Anna và lặp lại.",
    )


def _transcribe_audio(
    audio_bytes: bytes,
    filename: str,
    content_type: str | None = None,
) -> str | None:
    if not audio_bytes:
        return None

    has_whisper = whisper_available()
    gemini = GeminiClient()
    has_gemini = gemini.is_enabled()

    if not has_whisper and not has_gemini:
        raise NoASREngineError(
            "No speech-to-text engine available. Use browser speech recognition, text fallback, or configure GEMINI_API_KEY."
        )

    if has_whisper:
        try:
            suffix = Path(filename).suffix or ".webm"
            with tempfile.NamedTemporaryFile(suffix=suffix, delete=True) as tmp:
                tmp.write(audio_bytes)
                tmp.flush()
                model = _load_whisper_model()
                segments, _ = model.transcribe(tmp.name, language="de")
                text = " ".join(seg.text.strip() for seg in segments).strip()
                return text
        except Exception:
            if not has_gemini:
                raise NoASREngineError(
                    "Local speech-to-text failed and no fallback engine is configured. Set GEMINI_API_KEY or use browser speech recognition."
                )

    mime = _detect_audio_mime(filename, content_type)
    if has_gemini:
        return gemini.transcribe_audio(audio_bytes, mime_type=mime)

    return None


def evaluate_pronunciation(
    target_text: str,
    spoken_text: str | None = None,
    audio_bytes: bytes | None = None,
    filename: str = "audio.webm",
    content_type: str | None = None,
) -> dict[str, Any]:
    target_words = _tokenize_words(target_text)
    if not target_words:
        raise ValueError("target_text must contain at least one German word")

    transcript = spoken_text.strip() if spoken_text is not None else None
    if transcript is None and audio_bytes is not None:
        transcript = _transcribe_audio(audio_bytes, filename, content_type=content_type) or ""
    if transcript is None:
        transcript = ""

    spoken_words = _tokenize_words(transcript)
    t_norms = [_normalize_word(w) for w in target_words]
    s_norms = [_normalize_word(w) for w in spoken_words]

    matcher = difflib.SequenceMatcher(None, t_norms, s_norms, autojunk=False)
    word_results: list[dict[str, Any]] = []
    scores: list[int] = []

    for tag, i1, i2, j1, j2 in matcher.get_opcodes():
        if tag == "equal":
            for ti, si in zip(range(i1, i2), range(j1, j2)):
                word_results.append(
                    {
                        "target": target_words[ti],
                        "spoken": spoken_words[si],
                        "status": "exact",
                        "tip_en": "",
                        "tip_vi": "",
                    }
                )
                scores.append(100)
        elif tag == "replace":
            t_slice = target_words[i1:i2]
            s_slice = spoken_words[j1:j2]
            for idx, tw in enumerate(t_slice):
                if idx < len(s_slice):
                    sw = s_slice[idx]
                    sc, status, tip_en, tip_vi = _score_word_pair(tw, sw)
                    word_results.append(
                        {
                            "target": tw,
                            "spoken": sw,
                            "status": status,
                            "tip_en": tip_en,
                            "tip_vi": tip_vi,
                        }
                    )
                    scores.append(sc)
                else:
                    word_results.append(
                        {
                            "target": tw,
                            "spoken": "",
                            "status": "missed",
                            "tip_en": f"Missed word '{tw}'. Speak clearly through the end of the phrase.",
                            "tip_vi": f"Bỏ sót từ '{tw}'. Hãy đọc rõ đến hết câu.",
                        }
                    )
                    scores.append(0)
        elif tag == "delete":
            for ti in range(i1, i2):
                tw = target_words[ti]
                word_results.append(
                    {
                        "target": tw,
                        "spoken": "",
                        "status": "missed",
                        "tip_en": f"Missed word '{tw}'.",
                        "tip_vi": f"Bỏ sót từ '{tw}'.",
                    }
                )
                scores.append(0)
        # 'insert' (extra filler words) slightly penalizes fluency
        elif tag == "insert":
            penalty = min(10, 5 * (j2 - j1))
            if scores:
                scores[-1] = max(0, scores[-1] - penalty)

    overall_score = int(round(sum(scores) / max(1, len(target_words))))
    exact_cnt = sum(1 for w in word_results if w["status"] == "exact")
    missed_cnt = sum(1 for w in word_results if w["status"] == "missed")
    issue_cnt = len(word_results) - exact_cnt

    if overall_score == 100:
        summary_en = "Spot-on pronunciation! Every target word matched accurately."
        summary_vi = "Phát âm rất chuẩn! Tất cả các từ mục tiêu đều khớp chính xác."
    elif overall_score >= 80:
        summary_en = f"Good attempt ({overall_score}%), with {issue_cnt} word(s) to tighten up."
        summary_vi = f"Khá tốt ({overall_score}%), còn {issue_cnt} từ cần chỉnh nhẹ cho chuẩn."
    elif missed_cnt > 0:
        summary_en = f"Needs work ({overall_score}%): {missed_cnt} word(s) missed. Follow the word tips below."
        summary_vi = f"Cần luyện thêm ({overall_score}%): bị sót {missed_cnt} từ. Xem gợi ý từng từ bên dưới."
    else:
        summary_en = f"Needs precision ({overall_score}%): key German sounds drifted. Practice the tips below."
        summary_vi = f"Cần chính xác hơn ({overall_score}%): một số âm đặc trưng tiếng Đức bị lệch. Hãy luyện theo gợi ý bên dưới."

    return {
        "overall_score": overall_score,
        "transcript": transcript,
        "words": word_results,
        "summary_en": summary_en,
        "summary_vi": summary_vi,
    }


_LANG_VOICE_MAP: dict[str, str] = {
    "de": "Anna",
    "vi": "Linh",
}


@functools.lru_cache(maxsize=128)
def _synthesize_cached(text: str, wpm: int, lang: str = "de") -> bytes:
    if shutil.which("say") is None:
        raise RuntimeError("macOS 'say' binary is unavailable on this host")
    if shutil.which("ffmpeg") is None:
        raise RuntimeError("'ffmpeg' binary is unavailable on this host")

    voice = _LANG_VOICE_MAP.get(lang, "Anna")
    with tempfile.TemporaryDirectory(prefix="dc_tts_") as tmpdir:
        aiff_path = str(Path(tmpdir) / "speech.aiff")
        wav_path = str(Path(tmpdir) / "speech.wav")

        try:
            # Safe list-arg invocation; '--' prevents flag injection from text
            try:
                subprocess.run(
                    ["say", "-v", voice, "-r", str(wpm), "-o", aiff_path, "--", text],
                    shell=False,
                    check=True,
                    timeout=15,
                    capture_output=True,
                )
            except (subprocess.CalledProcessError, OSError):
                subprocess.run(
                    ["say", "-r", str(wpm), "-o", aiff_path, "--", text],
                    shell=False,
                    check=True,
                    timeout=15,
                    capture_output=True,
                )
            subprocess.run(
                ["ffmpeg", "-y", "-i", aiff_path, "-ac", "1", "-ar", "16000", wav_path],
                shell=False,
                check=True,
                timeout=15,
                capture_output=True,
            )
            return Path(wav_path).read_bytes()
        except (subprocess.CalledProcessError, subprocess.TimeoutExpired, OSError) as exc:
            raise RuntimeError(f"TTS synthesis unavailable: {exc}") from exc


def synthesize_german_tts(text: str, rate: float = 1.0, lang: str = "de") -> bytes:
    cleaned = (text or "").strip()
    if not cleaned:
        raise ValueError("TTS text must not be empty")
    if len(cleaned) > MAX_TTS_CHARS:
        raise ValueError(f"TTS text exceeds {MAX_TTS_CHARS} characters")

    norm_lang = (lang or "de").strip().lower()
    if norm_lang not in _LANG_VOICE_MAP:
        norm_lang = "de"
    clamped_rate = max(0.5, min(2.0, float(rate)))
    wpm = int(round(175 * clamped_rate))
    return _synthesize_cached(cleaned, wpm, norm_lang)
