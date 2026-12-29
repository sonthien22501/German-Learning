from __future__ import annotations

import re
import sqlite3
from datetime import datetime, timezone
from typing import Any

import httpx

from app.nlp.german_tagger import annotate_german_text
from app.services.gemini_client import GeminiClient
from app.services.subtitle_service import _OFFLINE_GLOSS_WORDS

_PUNCT_EDGE_RE = re.compile(r"^[\s.,!?;:\"'()\[\]«»„“‚‘—–-]+|[\s.,!?;:\"'()\[\]«»„“‚‘—–-]+$")
_WIKTIONARY_API_URL = "https://de.wiktionary.org/w/api.php"
_MYMEMORY_API_URL = "https://api.mymemory.translated.net/get"
_WIKTIONARY_HEADERS = {
    "User-Agent": "DeutschCompanionApp/1.0 (https://localhost; contact@localhost)"
}
_GENUS_TO_ARTICLE = {"m": "der", "f": "die", "n": "das"}
_WORTART_TO_POS = {
    "substantiv": "noun",
    "verb": "verb",
    "adjektiv": "adjective",
    "adverb": "adverb",
}

_ROLE_TO_POS: dict[str, str] = {
    "noun": "noun",
    "case_article": "article",
    "connector": "conjunction",
    "modal_verb": "verb",
    "separable_prefix": "particle",
}


def _iso_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _cache_lookup_record(conn: sqlite3.Connection, word_key: str, record: dict[str, Any]) -> None:
    conn.execute(
        """
        INSERT INTO word_lookup_cache (
            word_key, word, lemma, pos, article, plural,
            en, vi, note_en, note_vi, source, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(word_key) DO UPDATE SET
            word = excluded.word,
            lemma = excluded.lemma,
            pos = excluded.pos,
            article = excluded.article,
            plural = excluded.plural,
            en = excluded.en,
            vi = excluded.vi,
            note_en = excluded.note_en,
            note_vi = excluded.note_vi,
            source = excluded.source,
            updated_at = excluded.updated_at
        """,
        (
            word_key,
            record["word"],
            record["lemma"],
            record["pos"],
            record["article"],
            record["plural"],
            record["en"],
            record["vi"],
            record["note_en"],
            record["note_vi"],
            record["source"],
            _iso_now(),
        ),
    )
    conn.commit()


def _extract_german_wikitext_section(wikitext: str) -> str:
    match = re.search(r"(?m)^==[^\n]*\{\{Sprache\|Deutsch\}\}[^\n]*==", wikitext)
    if not match:
        return wikitext
    rest = wikitext[match.end() :]
    next_lang = re.search(r"(?m)^==[^=]", rest)
    return rest[: next_lang.start()] if next_lang else rest


def _parse_wiktionary_wikitext(wikitext: str, *, is_capitalized: bool = True) -> dict[str, str]:
    section = _extract_german_wikitext_section(wikitext)
    pos = ""
    for m_pos in re.finditer(r"\{\{Wortart\|([^|{}]+)\|Deutsch\}\}", section):
        mapped = _WORTART_TO_POS.get(m_pos.group(1).strip().lower())
        if mapped == "noun" and not is_capitalized:
            continue
        if mapped:
            pos = mapped
            break

    article = ""
    plural = ""
    if pos == "noun" and is_capitalized:
        m_genus = re.search(r"\|\s*Genus\s*=\s*([mfn])\b", section, flags=re.IGNORECASE)
        if not m_genus:
            m_genus = re.search(r"\{\{([mfn])\}\}", section)
        if m_genus:
            article = _GENUS_TO_ARTICLE.get(m_genus.group(1).lower(), "")

        m_plural = re.search(r"\|\s*Nominativ Plural\s*=\s*([^\n|{}]+)", section)
        if m_plural:
            raw_plural = m_plural.group(1).strip()
            if raw_plural and raw_plural not in ("-", "—", "–", "kein Plural"):
                plural = (
                    raw_plural if raw_plural.lower().startswith("die ") else f"die {raw_plural}"
                )

    m_en = re.search(r"\{\{Üt?\|en\|([^|{}]+)", section)
    m_vi = re.search(r"\{\{Üt?\|vi\|([^|{}]+)", section)
    return {
        "pos": pos,
        "article": article,
        "plural": plural,
        "en": m_en.group(1).strip() if m_en else "",
        "vi": m_vi.group(1).strip() if m_vi else "",
    }


def _lookup_wiktionary(word: str) -> dict[str, str] | None:
    try:
        resp = httpx.get(
            _WIKTIONARY_API_URL,
            params={
                "action": "query",
                "titles": word,
                "prop": "revisions",
                "rvprop": "content",
                "format": "json",
                "formatversion": "2",
            },
            headers=_WIKTIONARY_HEADERS,
            timeout=3.5,
        )
        resp.raise_for_status()
        pages = resp.json().get("query", {}).get("pages", [])
        if not isinstance(pages, list) or not pages:
            return None
        revisions = pages[0].get("revisions") if isinstance(pages[0], dict) else None
        if not isinstance(revisions, list) or not revisions or not isinstance(revisions[0], dict):
            return None
        content = revisions[0].get("content")
        if not isinstance(content, str):
            slots = revisions[0].get("slots")
            main_slot = slots.get("main") if isinstance(slots, dict) else None
            content = main_slot.get("content") if isinstance(main_slot, dict) else None
        if not isinstance(content, str) or not content.strip():
            return None
        return _parse_wiktionary_wikitext(content, is_capitalized=bool(word and word[0].isupper()))
    except Exception:
        return None


def _lookup_mymemory(word: str, target_lang: str) -> str:
    try:
        resp = httpx.get(
            _MYMEMORY_API_URL,
            params={"q": word, "langpair": f"de|{target_lang}"},
            timeout=3.5,
        )
        resp.raise_for_status()
        data = resp.json()
        if int(data.get("responseStatus", 0)) != 200:
            return ""
        translated = str(data.get("responseData", {}).get("translatedText") or "").strip()
        return translated
    except Exception:
        return ""


def lookup_word(
    conn: sqlite3.Connection,
    word: str,
    sentence_de: str = "",
    sentence_en: str = "",
    sentence_vi: str = "",
    gemini: GeminiClient | None = None,
) -> dict[str, Any]:
    clean = _PUNCT_EDGE_RE.sub("", (word or "").strip()).strip()
    if not clean:
        raise ValueError("word must not be empty")

    word_key = clean
    lower_key = clean.lower()
    is_capitalized = clean[0].isupper()
    client = gemini if gemini is not None else GeminiClient()
    gemini_enabled = client.is_enabled()

    # Step 1: Check SQLite cache
    cached = conn.execute(
        """
        SELECT word, lemma, pos, article, plural, en, vi, note_en, note_vi, source
        FROM word_lookup_cache
        WHERE word_key = ?
        """,
        (word_key,),
    ).fetchone()
    if cached is not None:
        usable = (
            cached["source"] == "gemini"
            or not gemini_enabled
            or (bool(cached["en"]) and bool(cached["vi"]))
        )
        if usable:
            return {
                "word": clean,
                "lemma": cached["lemma"] or clean,
                "pos": cached["pos"] or "",
                "article": cached["article"] or "",
                "plural": cached["plural"] or "",
                "en": cached["en"] or "",
                "vi": cached["vi"] or "",
                "note_en": cached["note_en"] or "",
                "note_vi": cached["note_vi"] or "",
                "source": "cache",
            }

    # Step 2: Check local vocab_items, German tagger, and offline gloss map
    lemma = clean
    pos = ""
    article = ""
    plural = ""
    en = ""
    vi = ""

    vocab_row = conn.execute(
        """
        SELECT lemma, article, plural, pos, en, vi
        FROM vocab_items
        WHERE lemma = ?
        LIMIT 1
        """,
        (clean,),
    ).fetchone()
    if vocab_row is None:
        preferred_order = (
            "CASE WHEN pos = 'noun' THEN 0 ELSE 1 END"
            if is_capitalized
            else "CASE WHEN pos != 'noun' THEN 0 ELSE 1 END"
        )
        vocab_row = conn.execute(
            f"""
            SELECT lemma, article, plural, pos, en, vi
            FROM vocab_items
            WHERE lower(lemma) = ?
            ORDER BY {preferred_order}
            LIMIT 1
            """,
            (lower_key,),
        ).fetchone()
    if vocab_row is not None:
        row_pos = str(vocab_row["pos"] or "").strip()
        row_is_noun = row_pos == "noun" or str(vocab_row["article"] or "").strip().lower() in (
            "der",
            "die",
            "das",
        )
        # Skip cross-case collision (e.g. capitalized "Essen" vs lowercase verb "essen")
        case_compatible = (
            str(vocab_row["lemma"] or "") == clean
            or (is_capitalized and row_is_noun)
            or (not is_capitalized and not row_is_noun)
        )
        if case_compatible:
            lemma = str(vocab_row["lemma"] or clean).strip() or clean
            raw_article = str(vocab_row["article"] or "").strip().lower()
            article = raw_article if raw_article in ("der", "die", "das") else ""
            plural = str(vocab_row["plural"] or "").strip()
            pos = row_pos or ("noun" if article else "")
            en = str(vocab_row["en"] or "").strip()
            vi = str(vocab_row["vi"] or "").strip()

    tokens = annotate_german_text(clean, conn=conn).get("tokens", [])
    if tokens:
        tok = tokens[0]
        tok_is_noun = bool(tok.get("is_noun"))
        tok_compatible = (
            (is_capitalized and tok_is_noun)
            or (not is_capitalized and not tok_is_noun)
            or (not is_capitalized and not pos)
        )
        if tok_compatible:
            tok_article = str(tok.get("article") or "").strip().lower()
            if not article and tok_article in ("der", "die", "das") and (is_capitalized or not pos):
                article = tok_article
            if not plural and tok.get("plural") and (is_capitalized or not pos):
                plural = str(tok["plural"]).strip()
            if not en and tok.get("en"):
                en = str(tok["en"]).strip()
            if not vi and tok.get("vi"):
                vi = str(tok["vi"]).strip()
            if tok_is_noun and tok.get("lemma") and is_capitalized:
                lemma = str(tok["lemma"]).strip() or lemma
            if not pos:
                role = str(tok.get("grammar_role") or "")
                if role in _ROLE_TO_POS:
                    pos = _ROLE_TO_POS[role]
                elif tok_is_noun and is_capitalized:
                    pos = "noun"

    if not (is_capitalized and pos == "noun" and en and vi):
        gloss = _OFFLINE_GLOSS_WORDS.get(lower_key) or _OFFLINE_GLOSS_WORDS.get(lemma.lower())
        if gloss:
            if not en:
                en = gloss[0].strip()
            if not vi:
                vi = gloss[1].strip()

    if en and vi:
        return {
            "word": clean,
            "lemma": lemma,
            "pos": pos,
            "article": article,
            "plural": plural,
            "en": en,
            "vi": vi,
            "note_en": "",
            "note_vi": "",
            "source": "local",
        }

    # Step 3: Contextual Gemini lookup + SQLite cache upsert
    if gemini_enabled:
        gem_res = client.lookup_word(
            clean,
            sentence_de=sentence_de,
            sentence_en=sentence_en,
            sentence_vi=sentence_vi,
        )
        if gem_res is not None:
            record = {
                "word": clean,
                "lemma": gem_res["lemma"] or lemma,
                "pos": gem_res["pos"] or pos,
                "article": gem_res["article"] or article,
                "plural": gem_res["plural"] or plural,
                "en": gem_res["en"] or en,
                "vi": gem_res["vi"] or vi,
                "note_en": gem_res["note_en"],
                "note_vi": gem_res["note_vi"],
                "source": "gemini",
            }
            _cache_lookup_record(conn, word_key, record)
            return record

    # Step 4: Zero-key public fallback (de.wiktionary.org + MyMemory)
    wikt = _lookup_wiktionary(clean)
    if wikt:
        lemma = lemma or clean
        pos = pos or wikt["pos"]
        article = article or wikt["article"]
        plural = plural or wikt["plural"]
        en = en or wikt["en"]
        vi = vi or wikt["vi"]

    if not en:
        en = _lookup_mymemory(clean, "en")
    if not vi:
        vi = _lookup_mymemory(clean, "vi")

    if en or vi or article or plural:
        record = {
            "word": clean,
            "lemma": lemma,
            "pos": pos,
            "article": article,
            "plural": plural,
            "en": en,
            "vi": vi,
            "note_en": "",
            "note_vi": "",
            "source": "wiktionary",
        }
        _cache_lookup_record(conn, word_key, record)
        return record

    # Step 5: Graceful fallback
    return {
        "word": clean,
        "lemma": lemma,
        "pos": pos,
        "article": article,
        "plural": plural,
        "en": en,
        "vi": vi,
        "note_en": "",
        "note_vi": "",
        "source": "local",
    }
