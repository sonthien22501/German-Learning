from __future__ import annotations

import sqlite3
import uuid
from typing import Any

from app.services.gemini_client import GeminiClient


def _norm_key(lemma: str, article: str | None) -> tuple[str, str]:
    return (lemma.strip().lower(), (article or "").strip().lower())


def expand_stage_vocab(
    conn: sqlite3.Connection,
    stage_code: str,
    topic: str = "Everyday life",
    count: int = 15,
    gemini: GeminiClient | None = None,
) -> dict[str, Any]:
    clean_stage = stage_code.strip()
    stage_row = conn.execute("SELECT code FROM stages WHERE code = ?", (clean_stage,)).fetchone()
    if stage_row is None:
        raise ValueError(f"Unknown stage_code: {stage_code!r}")

    clean_topic = (topic or "Everyday life").strip() or "Everyday life"
    clamped_count = max(1, min(20, int(count)))

    existing_rows = conn.execute("SELECT stage_code, lemma, article FROM vocab_items").fetchall()
    existing_keys = {_norm_key(r["lemma"], r["article"]) for r in existing_rows}
    stage_lemmas = [r["lemma"] for r in existing_rows if r["stage_code"] == clean_stage]
    other_lemmas = [r["lemma"] for r in existing_rows if r["stage_code"] != clean_stage]
    excluded_lemmas = stage_lemmas + other_lemmas

    client = gemini if gemini is not None else GeminiClient()
    total_before = len(stage_lemmas)
    if not client.is_enabled():
        return {
            "stage_code": clean_stage,
            "topic": clean_topic,
            "gemini_enabled": False,
            "added_count": 0,
            "skipped_duplicates": 0,
            "total_stage_vocab": total_before,
            "items": [],
        }

    raw_items = client.generate_vocab_pack(
        stage_code=clean_stage,
        topic=clean_topic,
        count=clamped_count,
        excluded_lemmas=excluded_lemmas[:60],
    )
    if not raw_items:
        return {
            "stage_code": clean_stage,
            "topic": clean_topic,
            "gemini_enabled": True,
            "added_count": 0,
            "skipped_duplicates": 0,
            "total_stage_vocab": total_before,
            "items": [],
        }

    added_items: list[dict[str, Any]] = []
    skipped_duplicates = 0

    for entry in raw_items:
        lemma = str(entry.get("lemma") or "").strip()
        en = str(entry.get("en") or "").strip()
        vi = str(entry.get("vi") or "").strip()
        if not lemma or not en or not vi:
            continue
        raw_article = str(entry.get("article") or "").strip().lower()
        article: str | None = raw_article if raw_article in ("der", "die", "das") else None
        key = _norm_key(lemma, article)
        if key in existing_keys:
            skipped_duplicates += 1
            continue
        existing_keys.add(key)

        pos = str(entry.get("pos") or ("noun" if article else "verb")).strip().lower()
        if pos not in ("noun", "verb", "adjective", "adverb"):
            pos = "noun" if article else "verb"
        plural = str(entry.get("plural") or "").strip() if pos == "noun" else ""
        example_de = str(entry.get("example_de") or "").strip() or (
            f"{article} {lemma}." if article else lemma
        )
        example_en = str(entry.get("example_en") or "").strip() or en
        example_vi = str(entry.get("example_vi") or "").strip() or vi
        vocab_id = f"gen_{uuid.uuid4().hex[:10]}"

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
                clean_stage,
                lemma,
                article,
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
            INSERT OR IGNORE INTO user_vocab_mastery (vocab_id)
            VALUES (?)
            """,
            (vocab_id,),
        )
        added_items.append(
            {
                "id": vocab_id,
                "stage_code": clean_stage,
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

    if added_items:
        conn.commit()

    total_after = conn.execute(
        "SELECT COUNT(*) FROM vocab_items WHERE stage_code = ?", (clean_stage,)
    ).fetchone()[0]

    return {
        "stage_code": clean_stage,
        "topic": clean_topic,
        "gemini_enabled": True,
        "added_count": len(added_items),
        "skipped_duplicates": skipped_duplicates,
        "total_stage_vocab": int(total_after),
        "items": added_items,
    }
