from __future__ import annotations

import re
import sqlite3
from datetime import datetime, timezone
from typing import Any

from app.nlp.german_tagger import annotate_german_text
from app.services.gemini_client import GeminiClient
from app.services.subtitle_service import _OFFLINE_GLOSS_WORDS

_PUNCT_EDGE_RE = re.compile(r"^[\s.,!?;:\"'()\[\]«»„“‚‘—–-]+|[\s.,!?;:\"'()\[\]«»„“‚‘—–-]+$")

_ROLE_TO_POS: dict[str, str] = {
    "noun": "noun",
    "case_article": "article",
    "connector": "conjunction",
    "modal_verb": "verb",
    "separable_prefix": "particle",
}


def _iso_now() -> str:
    return datetime.now(timezone.utc).isoformat()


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
            conn.execute(
                """
                INSERT INTO word_lookup_cache (
                    word_key, word, lemma, pos, article, plural,
                    en, vi, note_en, note_vi, source, updated_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'gemini', ?)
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
                    source = 'gemini',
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
                    _iso_now(),
                ),
            )
            conn.commit()
            return record

    # Step 4: Graceful fallback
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
