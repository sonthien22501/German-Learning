from __future__ import annotations

import hashlib
import re
import sqlite3
import uuid
from datetime import datetime, timezone
from typing import Any

import httpx

from app.nlp.german_tagger import annotate_german_text
from app.services.gemini_client import GeminiClient

VALID_ARTICLES = {"der", "die", "das", ""}
_FREE_SUBTITLE_FALLBACK_ENABLED = True

# Compact high-frequency function-word & common-verb gloss map for offline fallback.
# shortcut: word-by-word gloss map is a rough offline fallback; rely on Gemini batch translation or YouTube tracks for idiomatic sentences.
_OFFLINE_GLOSS_WORDS: dict[str, tuple[str, str]] = {
    "ich": ("I", "tôi"),
    "du": ("you", "bạn"),
    "er": ("he", "anh ấy"),
    "sie": ("she/they", "cô ấy/họ"),
    "es": ("it", "nó"),
    "wir": ("we", "chúng tôi"),
    "ihr": ("you all", "các bạn"),
    "mich": ("me", "tôi"),
    "dich": ("you", "bạn"),
    "mir": ("to me", "cho tôi"),
    "dir": ("to you", "cho bạn"),
    "sich": ("oneself", "tự"),
    "uns": ("us", "chúng tôi"),
    "der": ("the", "cái/người"),
    "die": ("the", "cái/người"),
    "das": ("the", "cái"),
    "den": ("the", "cái"),
    "dem": ("the", "cái"),
    "des": ("of the", "của"),
    "ein": ("a", "một"),
    "eine": ("a", "một"),
    "einen": ("a", "một"),
    "einem": ("a", "một"),
    "einer": ("a", "một"),
    "kein": ("no/not a", "không có"),
    "keine": ("no/not a", "không có"),
    "keinen": ("no/not a", "không có"),
    "mein": ("my", "của tôi"),
    "meine": ("my", "của tôi"),
    "dein": ("your", "của bạn"),
    "deine": ("your", "của bạn"),
    "sein": ("be/his", "là/của anh ấy"),
    "ist": ("is", "là"),
    "bin": ("am", "là"),
    "bist": ("are", "là"),
    "sind": ("are", "là"),
    "seid": ("are", "là"),
    "war": ("was", "đã là"),
    "waren": ("were", "đã là"),
    "haben": ("have", "có"),
    "habe": ("have", "có"),
    "hast": ("have", "có"),
    "hat": ("has", "có"),
    "hatte": ("had", "đã có"),
    "nicht": ("not", "không"),
    "und": ("and", "và"),
    "oder": ("or", "hoặc"),
    "aber": ("but", "nhưng"),
    "denn": ("because", "vì"),
    "weil": ("because", "bởi vì"),
    "dass": ("that", "rằng"),
    "wenn": ("if/when", "nếu/khi"),
    "als": ("when/than", "khi/hơn"),
    "obwohl": ("although", "mặc dù"),
    "am": ("at the", "tại"),
    "im": ("in the", "trong"),
    "in": ("in", "trong"),
    "an": ("at/on", "ở/trên"),
    "auf": ("on", "trên"),
    "für": ("for", "cho"),
    "mit": ("with", "với"),
    "ohne": ("without", "không có"),
    "von": ("from/of", "từ/của"),
    "zu": ("to", "đến"),
    "zum": ("to the", "đến"),
    "zur": ("to the", "đến"),
    "aus": ("from/out", "từ/ra"),
    "bei": ("at/near", "tại/gần"),
    "nach": ("after/to", "sau/đến"),
    "über": ("about/over", "về/trên"),
    "unter": ("under", "dưới"),
    "vor": ("before/in front of", "trước"),
    "zwischen": ("between", "giữa"),
    "ja": ("yes", "có"),
    "nein": ("no", "không"),
    "auch": ("also", "cũng"),
    "nur": ("only", "chỉ"),
    "noch": ("still", "vẫn"),
    "schon": ("already", "đã"),
    "sehr": ("very", "rất"),
    "gut": ("good", "tốt"),
    "schlecht": ("bad", "tệ"),
    "schön": ("beautiful", "đẹp"),
    "groß": ("big", "lớn"),
    "klein": ("small", "nhỏ"),
    "neu": ("new", "mới"),
    "alt": ("old", "cũ"),
    "heute": ("today", "hôm nay"),
    "morgen": ("tomorrow", "ngày mai"),
    "gestern": ("yesterday", "hôm qua"),
    "jetzt": ("now", "bây giờ"),
    "hier": ("here", "ở đây"),
    "dort": ("there", "ở đó"),
    "was": ("what", "cái gì"),
    "wer": ("who", "ai"),
    "wo": ("where", "ở đâu"),
    "wie": ("how", "như thế nào"),
    "warum": ("why", "tại sao"),
    "wann": ("when", "khi nào"),
    "bitte": ("please", "làm ơn"),
    "danke": ("thanks", "cảm ơn"),
    "hallo": ("hello", "xin chào"),
    "trinke": ("drink", "uống"),
    "trinken": ("drink", "uống"),
    "trinkt": ("drinks", "uống"),
    "esse": ("eat", "ăn"),
    "essen": ("eat", "ăn"),
    "lerne": ("learn", "học"),
    "lernen": ("learn", "học"),
    "lernt": ("learns", "học"),
    "spreche": ("speak", "nói"),
    "sprechen": ("speak", "nói"),
    "spricht": ("speaks", "nói"),
    "gehe": ("go", "đi"),
    "gehen": ("go", "đi"),
    "geht": ("goes", "đi"),
    "komme": ("come", "đến"),
    "kommen": ("come", "đến"),
    "kommt": ("comes", "đến"),
    "mache": ("do/make", "làm"),
    "machen": ("do/make", "làm"),
    "macht": ("does/makes", "làm"),
    "sehe": ("see", "thấy"),
    "sehen": ("see", "thấy"),
    "höre": ("hear", "nghe"),
    "hören": ("hear", "nghe"),
    "kann": ("can", "có thể"),
    "kannst": ("can", "có thể"),
    "können": ("can", "có thể"),
    "muss": ("must", "phải"),
    "müssen": ("must", "phải"),
    "will": ("want", "muốn"),
    "wollen": ("want", "muốn"),
    "möchte": ("would like", "muốn"),
    "hilft": ("helps", "giúp"),
    "helfen": ("help", "giúp"),
}

_PUNCT_ATTACH = {".", ",", "!", "?", ";", ":"}

_VI_CHAR_RE = re.compile(
    r"[ăâđêôơưĂÂĐÊÔƠƯ"
    r"ạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỷỹỵ"
    r"ẠẢẤẦẨẪẬẮẰẲẴẶẸẺẼẾỀỂỄỆỈỊỌỎỐỒỔỖỘỚỜỞỠỢỤỦỨỪỬỮỰỲỶỸỴ]"
)
_DE_CHAR_RE = re.compile(r"[äöüßÄÖÜ]")
_WORD_TOKEN_RE = re.compile(r"[a-zäöüß'’]+")

_DE_MARKERS = {
    "ich",
    "nicht",
    "und",
    "der",
    "die",
    "das",
    "den",
    "dem",
    "des",
    "ein",
    "eine",
    "einen",
    "einem",
    "ist",
    "sind",
    "war",
    "haben",
    "habe",
    "hat",
    "wir",
    "ihr",
    "sie",
    "mit",
    "auf",
    "für",
    "aber",
    "weil",
    "dass",
    "auch",
    "noch",
    "schon",
    "heute",
    "hier",
    "oder",
    "wenn",
    "sehr",
    "kann",
    "muss",
    "will",
    "wird",
    "werden",
    "durch",
    "zum",
    "zur",
    "im",
    "am",
    "aus",
    "bei",
    "nach",
    "über",
    "ohne",
}

_EN_MARKERS = {
    "the",
    "and",
    "that",
    "this",
    "with",
    "from",
    "have",
    "has",
    "they",
    "them",
    "their",
    "what",
    "which",
    "your",
    "you",
    "you're",
    "don't",
    "can't",
    "won't",
    "didn't",
    "doesn't",
    "isn't",
    "aren't",
    "it's",
    "i'm",
    "we're",
    "they're",
    "today",
    "putting",
    "taking",
    "most",
    "into",
    "about",
    "just",
    "really",
    "because",
    "would",
    "could",
    "should",
    "there",
    "where",
    "when",
    "why",
    "how",
    "are",
    "was",
    "were",
    "been",
    "being",
    "will",
    "not",
    "but",
    "for",
    "our",
    "out",
    "all",
    "one",
    "get",
    "make",
    "like",
    "going",
    "know",
    "think",
    "more",
    "very",
    "some",
    "these",
    "those",
    "here",
    "only",
    "then",
    "than",
    "now",
    "well",
}

_EN_CONTRACTIONS = {"i'm", "it's", "don't", "you're", "we're", "that's"}


def detect_caption_language(text: str) -> str:
    if not text:
        return "de"
    if _VI_CHAR_RE.search(text):
        return "vi"
    if _DE_CHAR_RE.search(text):
        return "de"

    raw_tokens = _WORD_TOKEN_RE.findall(text.lower())
    tokens = [tok.replace("’", "'") for tok in raw_tokens]
    de_score = sum(1 for tok in tokens if tok in _DE_MARKERS)
    en_score = sum(1 for tok in tokens if tok in _EN_MARKERS)
    has_en_contraction = any(tok in _EN_CONTRACTIONS or tok.endswith("'s") for tok in tokens)

    if (en_score >= 2 and en_score > de_score) or (
        en_score >= 1 and de_score == 0 and has_en_contraction
    ):
        return "en"
    return "de"


def _iso_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _hash_de(text: str) -> str:
    normalized = " ".join(text.split()).lower()
    return hashlib.sha256(normalized.encode("utf-8")).hexdigest()


def _hash_source(source_lang: str, text: str) -> str:
    if source_lang == "de":
        return _hash_de(text)
    normalized = " ".join(text.split()).lower()
    return hashlib.sha256(f"{source_lang}:{normalized}".encode("utf-8")).hexdigest()


def _first_sense(value: str) -> str:
    return value.split("/")[0].strip() if value else ""


def _join_gloss(parts: list[str]) -> str:
    out: list[str] = []
    for part in parts:
        if not part:
            continue
        if part in _PUNCT_ATTACH and out:
            out[-1] = out[-1] + part
        else:
            out.append(part)
    return " ".join(out)


def _build_offline_gloss(tokens: list[dict[str, Any]]) -> tuple[str, str]:
    en_parts: list[str] = []
    vi_parts: list[str] = []
    for tok in tokens:
        raw = str(tok.get("text", "")).strip()
        if not raw:
            continue
        tok_en = _first_sense(str(tok.get("en", "")))
        tok_vi = _first_sense(str(tok.get("vi", "")))
        if not tok_en or not tok_vi:
            mapped = _OFFLINE_GLOSS_WORDS.get(raw.lower())
            if mapped:
                tok_en = tok_en or _first_sense(mapped[0])
                tok_vi = tok_vi or _first_sense(mapped[1])
        en_parts.append(tok_en or raw)
        vi_parts.append(tok_vi or raw)
    return _join_gloss(en_parts), _join_gloss(vi_parts)


def _fetch_cache_rows(conn: sqlite3.Connection, hashes: list[str]) -> dict[str, sqlite3.Row]:
    if not hashes:
        return {}
    unique = list(dict.fromkeys(hashes))
    placeholders = ",".join("?" for _ in unique)
    rows = conn.execute(
        f"SELECT text_hash, text_de, text_en, text_vi, source FROM subtitle_cache WHERE text_hash IN ({placeholders})",
        unique,
    ).fetchall()
    return {row["text_hash"]: row for row in rows}


def enrich_subtitles(
    conn: sqlite3.Connection,
    cues: list[dict[str, Any]],
    gemini: GeminiClient | None = None,
    include_translations: bool = True,
) -> dict[str, Any]:
    client = gemini if gemini is not None else GeminiClient()
    gemini_enabled = client.is_enabled()

    prepared: list[dict[str, Any]] = []
    hashes_to_lookup: list[str] = []

    for cue in cues:
        raw_de = str(cue.get("text_de", "")).strip()
        caller_en = str(cue.get("text_en") or "").strip()
        caller_vi = str(cue.get("text_vi") or "").strip()
        raw_src_lang = str(cue.get("source_lang") or "auto").strip().lower()
        if raw_src_lang not in ("de", "en", "vi", "auto"):
            raw_src_lang = "auto"

        if raw_src_lang == "en" or (raw_de == "" and caller_en != ""):
            src_lang = "en"
            source_text = caller_en or raw_de
            caller_en = source_text
            text_de = ""
        elif raw_src_lang == "vi" or (raw_de == "" and caller_vi != ""):
            src_lang = "vi"
            source_text = caller_vi or raw_de
            caller_vi = source_text
            text_de = ""
        elif raw_de != "":
            if raw_src_lang == "de":
                src_lang = "de"
                source_text = raw_de
                text_de = raw_de
            else:
                detected = detect_caption_language(raw_de)
                if detected == "en" and not caller_en:
                    src_lang = "en"
                    caller_en = raw_de
                    source_text = caller_en
                    text_de = ""
                elif detected == "vi" and not caller_vi:
                    src_lang = "vi"
                    caller_vi = raw_de
                    source_text = caller_vi
                    text_de = ""
                else:
                    src_lang = "de"
                    source_text = raw_de
                    text_de = raw_de
        else:
            src_lang = "de"
            source_text = ""
            text_de = ""

        text_hash = _hash_source(src_lang, source_text) if source_text else ""
        entry: dict[str, Any] = {
            "index": int(cue.get("index", len(prepared))),
            "start_ms": int(cue.get("start_ms", 0)),
            "end_ms": int(cue.get("end_ms", 0)),
            "source_lang": src_lang,
            "source_text": source_text,
            "text_de": text_de,
            "caller_en": caller_en,
            "caller_vi": caller_vi,
            "text_hash": text_hash,
            "tokens": annotate_german_text(text_de, conn=conn)["tokens"] if text_de else [],
        }
        prepared.append(entry)
        if include_translations and text_hash:
            if src_lang in ("en", "vi") or not (caller_en and caller_vi):
                hashes_to_lookup.append(text_hash)

    cache_rows = _fetch_cache_rows(conn, hashes_to_lookup)
    # hash -> (de, en, vi, source_label)
    resolved: dict[str, tuple[str, str, str, str]] = {}
    missing_de: dict[str, str] = {}
    missing_non_de: dict[str, tuple[str, str]] = {}

    for entry in prepared:
        h = entry["text_hash"]
        src_lang = entry["source_lang"]
        if not include_translations or not h:
            continue
        if src_lang == "de" and entry["caller_en"] and entry["caller_vi"]:
            continue
        if h in resolved or h in missing_de or h in missing_non_de:
            continue

        cached = cache_rows.get(h)
        if cached is not None:
            cached_src = cached["source"]
            cached_de = cached["text_de"]
            cached_en = cached["text_en"]
            cached_vi = cached["text_vi"]
            if src_lang == "de":
                usable = (cached_src != "offline_gloss" or not gemini_enabled) and bool(
                    cached_en or cached_vi
                )
                if usable:
                    label = "cache" if cached_src in ("gemini", "youtube") else "offline_gloss"
                    resolved[h] = (entry["text_de"], cached_en, cached_vi, label)
                    continue
            else:
                usable = cached_src in ("gemini", "youtube") and bool(cached_de)
                if usable:
                    resolved[h] = (cached_de, cached_en, cached_vi, "cache")
                    continue

        if src_lang == "de":
            missing_de[h] = entry["text_de"]
        else:
            missing_non_de[h] = (entry["source_text"], src_lang)

    now = _iso_now()
    db_dirty = False

    if missing_de and gemini_enabled:
        batch_lines = list(dict.fromkeys(missing_de.values()))
        translated = client.translate_subtitles_batch(batch_lines) or {}
        for h, text_de in list(missing_de.items()):
            tr = translated.get(text_de)
            if tr and tr.get("en") and tr.get("vi"):
                en_val = tr["en"].strip()
                vi_val = tr["vi"].strip()
                conn.execute(
                    """
                    INSERT INTO subtitle_cache (text_hash, text_de, text_en, text_vi, source, updated_at)
                    VALUES (?, ?, ?, ?, 'gemini', ?)
                    ON CONFLICT(text_hash) DO UPDATE SET
                        text_de = excluded.text_de,
                        text_en = excluded.text_en,
                        text_vi = excluded.text_vi,
                        source = 'gemini',
                        updated_at = excluded.updated_at
                    """,
                    (h, text_de, en_val, vi_val, now),
                )
                resolved[h] = (text_de, en_val, vi_val, "gemini")
                del missing_de[h]
                db_dirty = True

    if missing_de:
        tokens_by_hash = {e["text_hash"]: e["tokens"] for e in prepared if e["text_hash"]}
        for h, text_de in missing_de.items():
            gloss_en, gloss_vi = _build_offline_gloss(tokens_by_hash.get(h, []))
            conn.execute(
                """
                INSERT INTO subtitle_cache (text_hash, text_de, text_en, text_vi, source, updated_at)
                VALUES (?, ?, ?, ?, 'offline_gloss', ?)
                ON CONFLICT(text_hash) DO UPDATE SET
                    text_en = excluded.text_en,
                    text_vi = excluded.text_vi,
                    updated_at = excluded.updated_at
                WHERE subtitle_cache.source = 'offline_gloss'
                """,
                (h, text_de, gloss_en, gloss_vi, now),
            )
            resolved[h] = (text_de, gloss_en, gloss_vi, "offline_gloss")
            db_dirty = True

    if missing_non_de and gemini_enabled:
        batch_items = [
            {"source": source_text, "source_lang": src_lang}
            for source_text, src_lang in missing_non_de.values()
        ]
        translated_multi = client.translate_to_trilingual_batch(batch_items) or {}
        for h, (source_text, _src_lang) in list(missing_non_de.items()):
            tr = translated_multi.get(source_text)
            if tr and tr.get("de") and tr.get("en") and tr.get("vi"):
                de_val = tr["de"].strip()
                en_val = tr["en"].strip()
                vi_val = tr["vi"].strip()
                conn.execute(
                    """
                    INSERT INTO subtitle_cache (text_hash, text_de, text_en, text_vi, source, updated_at)
                    VALUES (?, ?, ?, ?, 'gemini', ?)
                    ON CONFLICT(text_hash) DO UPDATE SET
                        text_de = excluded.text_de,
                        text_en = excluded.text_en,
                        text_vi = excluded.text_vi,
                        source = 'gemini',
                        updated_at = excluded.updated_at
                    """,
                    (h, de_val, en_val, vi_val, now),
                )
                resolved[h] = (de_val, en_val, vi_val, "gemini")
                del missing_non_de[h]
                db_dirty = True

    if missing_non_de and _FREE_SUBTITLE_FALLBACK_ENABLED:
        for h, (source_text, src_lang) in list(missing_non_de.items())[:12]:
            lang_from = src_lang if src_lang in ("en", "vi") else "en"
            try:
                resp_de = httpx.get(
                    "https://api.mymemory.translated.net/get",
                    params={"q": source_text, "langpair": f"{lang_from}|de"},
                    timeout=3.0,
                )
                data_de = resp_de.json() if resp_de.status_code == 200 else {}
                de_val = (
                    str(data_de.get("responseData", {}).get("translatedText") or "").strip()
                    if int(data_de.get("responseStatus", 0)) == 200
                    else ""
                )
                if not de_val or de_val.lower() == source_text.lower():
                    continue
                en_val = source_text if lang_from == "en" else ""
                vi_val = source_text if lang_from == "vi" else ""
                if not en_val:
                    r_en = httpx.get(
                        "https://api.mymemory.translated.net/get",
                        params={"q": source_text, "langpair": f"{lang_from}|en"},
                        timeout=3.0,
                    )
                    d_en = r_en.json() if r_en.status_code == 200 else {}
                    en_val = str(d_en.get("responseData", {}).get("translatedText") or "").strip()
                if not vi_val:
                    r_vi = httpx.get(
                        "https://api.mymemory.translated.net/get",
                        params={"q": source_text, "langpair": f"{lang_from}|vi"},
                        timeout=3.0,
                    )
                    d_vi = r_vi.json() if r_vi.status_code == 200 else {}
                    vi_val = str(d_vi.get("responseData", {}).get("translatedText") or "").strip()
                conn.execute(
                    """
                    INSERT INTO subtitle_cache (text_hash, text_de, text_en, text_vi, source, updated_at)
                    VALUES (?, ?, ?, ?, 'mymemory', ?)
                    ON CONFLICT(text_hash) DO UPDATE SET
                        text_de = excluded.text_de,
                        text_en = excluded.text_en,
                        text_vi = excluded.text_vi,
                        source = 'mymemory',
                        updated_at = excluded.updated_at
                    """,
                    (h, de_val, en_val, vi_val, now),
                )
                resolved[h] = (de_val, en_val, vi_val, "mymemory")
                db_dirty = True
            except Exception:
                continue

    if db_dirty:
        conn.commit()

    annotated_cache: dict[str, list[dict[str, Any]]] = {}
    out_cues: list[dict[str, Any]] = []
    for entry in prepared:
        src_lang = entry["source_lang"]
        text_de = entry["text_de"]
        caller_en = entry["caller_en"]
        caller_vi = entry["caller_vi"]
        h = entry["text_hash"]
        tokens = entry["tokens"]

        if src_lang in ("en", "vi"):
            res = resolved.get(h)
            if res is not None:
                res_de, res_en, res_vi, res_src = res
                out_de = res_de
                out_en = caller_en or res_en
                out_vi = caller_vi or res_vi
                source = res_src
                if out_de not in annotated_cache:
                    annotated_cache[out_de] = annotate_german_text(out_de, conn=conn)["tokens"]
                tokens = annotated_cache[out_de]
            else:
                out_de = ""
                out_en = caller_en
                out_vi = caller_vi
                if not include_translations:
                    source = "none"
                elif gemini_enabled:
                    source = "translation_unavailable"
                else:
                    source = "needs_gemini"
                tokens = []
        elif not text_de:
            out_de = ""
            out_en = ""
            out_vi = ""
            source = "none"
        elif not include_translations:
            out_de = text_de
            out_en = caller_en
            out_vi = caller_vi
            source = "youtube" if (caller_en and caller_vi) else "none"
        elif caller_en and caller_vi:
            out_de = text_de
            out_en = caller_en
            out_vi = caller_vi
            source = "youtube"
        else:
            out_de = text_de
            _res_de, fill_en, fill_vi, fill_src = resolved.get(h, (text_de, "", "", "none"))
            if caller_en or caller_vi:
                out_en = caller_en or fill_en
                out_vi = caller_vi or fill_vi
                source = "mixed"
            else:
                out_en = fill_en
                out_vi = fill_vi
                source = fill_src

        out_cues.append(
            {
                "index": entry["index"],
                "start_ms": entry["start_ms"],
                "end_ms": entry["end_ms"],
                "text_de": out_de,
                "text_en": out_en,
                "text_vi": out_vi,
                "translation_source": source,
                "tokens": tokens,
            }
        )

    return {
        "gemini_enabled": gemini_enabled,
        "cues": out_cues,
    }


def save_vocab_item(conn: sqlite3.Connection, payload: dict[str, Any]) -> dict[str, Any]:
    lemma = str(payload.get("lemma") or "").strip()
    if not lemma:
        raise ValueError("lemma must not be empty")

    article = str(payload.get("article") or "").strip().lower()
    if article not in VALID_ARTICLES:
        raise ValueError("article must be one of: der, die, das, or empty")

    stage_code_raw = str(payload.get("stage_code") or "").strip()
    if stage_code_raw:
        stage_row = conn.execute(
            "SELECT code FROM stages WHERE code = ?", (stage_code_raw,)
        ).fetchone()
        if stage_row is None:
            raise ValueError(f"Unknown stage_code: {stage_code_raw!r}")
        stage_code = str(stage_row["code"])
    else:
        active_row = conn.execute(
            "SELECT code FROM stages WHERE unlocked = 1 ORDER BY order_index DESC LIMIT 1"
        ).fetchone()
        stage_code = str(active_row["code"]) if active_row is not None else "A1.1"

    now = _iso_now()
    existing = conn.execute(
        """
        SELECT id, stage_code, lemma, article, plural, en, vi, example_de, example_en, example_vi
        FROM vocab_items
        WHERE lower(lemma) = lower(?) AND coalesce(article, '') = ?
        LIMIT 1
        """,
        (lemma, article),
    ).fetchone()

    if existing is not None:
        conn.execute(
            """
            INSERT OR IGNORE INTO user_vocab_mastery (vocab_id, next_review_at)
            VALUES (?, ?)
            """,
            (existing["id"], now),
        )
        conn.commit()
        return {
            "vocab_id": existing["id"],
            "already_saved": True,
            "stage_code": existing["stage_code"],
            "lemma": existing["lemma"],
            "article": existing["article"] or "",
            "plural": existing["plural"] or "",
            "en": existing["en"] or "",
            "vi": existing["vi"] or "",
            "example_de": existing["example_de"] or "",
            "example_en": existing["example_en"] or "",
            "example_vi": existing["example_vi"] or "",
        }

    vocab_id = f"yt_{uuid.uuid4().hex[:10]}"
    pos = "noun" if article else "word"
    plural = str(payload.get("plural") or "").strip()
    en = str(payload.get("en") or "").strip()
    vi = str(payload.get("vi") or "").strip()
    example_de = str(payload.get("example_de") or "").strip()
    example_en = str(payload.get("example_en") or "").strip()
    example_vi = str(payload.get("example_vi") or "").strip()

    conn.execute(
        """
        INSERT INTO vocab_items (
            id, stage_code, lemma, article, plural, pos,
            en, vi, example_de, example_en, example_vi
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            vocab_id,
            stage_code,
            lemma,
            article or None,
            plural,
            pos,
            en,
            vi,
            example_de,
            example_en,
            example_vi,
        ),
    )
    conn.execute(
        """
        INSERT OR IGNORE INTO user_vocab_mastery (vocab_id, next_review_at)
        VALUES (?, ?)
        """,
        (vocab_id, now),
    )
    conn.commit()

    return {
        "vocab_id": vocab_id,
        "already_saved": False,
        "stage_code": stage_code,
        "lemma": lemma,
        "article": article,
        "plural": plural,
        "en": en,
        "vi": vi,
        "example_de": example_de,
        "example_en": example_en,
        "example_vi": example_vi,
    }
