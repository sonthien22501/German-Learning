from __future__ import annotations

import json
import sqlite3
from datetime import datetime, timezone
from typing import Any

_VALID_ARTICLES = {"der", "die", "das"}
_VALID_FILTERS = {"all", "weak", "learned", "media", "lookup"}


def _iso_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _clean_article(raw: Any) -> str:
    article = str(raw or "").strip().lower()
    return article if article in _VALID_ARTICLES else ""


def _parse_sources(raw: Any) -> list[str]:
    if isinstance(raw, list):
        items = raw
    else:
        try:
            loaded = json.loads(str(raw or "[]"))
            items = loaded if isinstance(loaded, list) else []
        except (TypeError, ValueError):
            items = []
    out: list[str] = []
    for item in items:
        s = str(item or "").strip().lower()
        if s and s not in out:
            out.append(s)
    return out


def _merge_sources(existing: list[str], extra: list[str]) -> list[str]:
    merged = list(existing)
    for src in extra:
        clean = str(src or "").strip().lower()
        if clean and clean not in merged:
            merged.append(clean)
    return merged


def _make_word_key(article: str, lemma: str) -> str:
    return f"{_clean_article(article)}:{lemma.strip()}"


def _fill_blank(current: str, candidate: Any) -> str:
    curr = str(current or "").strip()
    if curr:
        return curr
    return str(candidate or "").strip()


def record_word_encounter(
    conn: sqlite3.Connection,
    *,
    vocab_id: str | None = None,
    lemma: str = "",
    article: str = "",
    plural: str = "",
    pos: str = "",
    stage_code: str = "A1.1",
    en: str = "",
    vi: str = "",
    example_de: str = "",
    example_en: str = "",
    example_vi: str = "",
    source: str = "learn",
    commit: bool = True,
) -> dict[str, Any] | None:
    clean_vocab_id = str(vocab_id or "").strip() or None
    clean_lemma = str(lemma or "").strip()
    clean_article = _clean_article(article)
    clean_plural = str(plural or "").strip()
    clean_pos = str(pos or "").strip()
    clean_stage = str(stage_code or "").strip() or "A1.1"
    clean_en = str(en or "").strip()
    clean_vi = str(vi or "").strip()
    clean_ex_de = str(example_de or "").strip()
    clean_ex_en = str(example_en or "").strip()
    clean_ex_vi = str(example_vi or "").strip()
    clean_source = str(source or "learn").strip().lower() or "learn"

    if clean_vocab_id:
        row = conn.execute(
            """
            SELECT id, lemma, article, plural, pos, stage_code,
                   en, vi, example_de, example_en, example_vi
            FROM vocab_items
            WHERE id = ?
            """,
            (clean_vocab_id,),
        ).fetchone()
        if row is not None:
            clean_lemma = _fill_blank(clean_lemma, row["lemma"])
            if not clean_article:
                clean_article = _clean_article(row["article"])
            clean_plural = _fill_blank(clean_plural, row["plural"])
            clean_pos = _fill_blank(clean_pos, row["pos"])
            if stage_code == "A1.1" or not str(stage_code or "").strip():
                clean_stage = _fill_blank(row["stage_code"], clean_stage)
            clean_en = _fill_blank(clean_en, row["en"])
            clean_vi = _fill_blank(clean_vi, row["vi"])
            clean_ex_de = _fill_blank(clean_ex_de, row["example_de"])
            clean_ex_en = _fill_blank(clean_ex_en, row["example_en"])
            clean_ex_vi = _fill_blank(clean_ex_vi, row["example_vi"])

    if not clean_lemma:
        return None

    word_key = _make_word_key(clean_article, clean_lemma)
    now = _iso_now()

    existing = conn.execute(
        """
        SELECT word_key, vocab_id, lemma, article, plural, pos, stage_code,
               en, vi, example_de, example_en, example_vi,
               sources_json, seen_count, first_seen_at, last_seen_at
        FROM encountered_words
        WHERE word_key = ?
        """,
        (word_key,),
    ).fetchone()

    if existing is None:
        sources = [clean_source]
        conn.execute(
            """
            INSERT INTO encountered_words (
                word_key, vocab_id, lemma, article, plural, pos, stage_code,
                en, vi, example_de, example_en, example_vi,
                sources_json, seen_count, first_seen_at, last_seen_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
            """,
            (
                word_key,
                clean_vocab_id,
                clean_lemma,
                clean_article,
                clean_plural,
                clean_pos,
                clean_stage,
                clean_en,
                clean_vi,
                clean_ex_de,
                clean_ex_en,
                clean_ex_vi,
                json.dumps(sources, ensure_ascii=False),
                now,
                now,
            ),
        )
        seen_count = 1
    else:
        sources = _merge_sources(_parse_sources(existing["sources_json"]), [clean_source])
        seen_count = int(existing["seen_count"] or 0) + 1
        conn.execute(
            """
            UPDATE encountered_words
            SET vocab_id = ?,
                plural = ?,
                pos = ?,
                stage_code = ?,
                en = ?,
                vi = ?,
                example_de = ?,
                example_en = ?,
                example_vi = ?,
                sources_json = ?,
                seen_count = ?,
                last_seen_at = ?
            WHERE word_key = ?
            """,
            (
                _fill_blank(existing["vocab_id"] or "", clean_vocab_id) or None,
                _fill_blank(existing["plural"], clean_plural),
                _fill_blank(existing["pos"], clean_pos),
                _fill_blank(existing["stage_code"], clean_stage) or "A1.1",
                _fill_blank(existing["en"], clean_en),
                _fill_blank(existing["vi"], clean_vi),
                _fill_blank(existing["example_de"], clean_ex_de),
                _fill_blank(existing["example_en"], clean_ex_en),
                _fill_blank(existing["example_vi"], clean_ex_vi),
                json.dumps(sources, ensure_ascii=False),
                seen_count,
                now,
                word_key,
            ),
        )

    if commit:
        conn.commit()

    return {
        "word_key": word_key,
        "vocab_id": clean_vocab_id,
        "lemma": clean_lemma,
        "article": clean_article,
        "sources": sources,
        "seen_count": seen_count,
        "last_seen_at": now,
    }


def record_word_encounters(
    conn: sqlite3.Connection,
    *,
    vocab_ids: list[str] | None = None,
    words: list[dict[str, Any]] | None = None,
    source: str = "learn",
) -> dict[str, Any]:
    word_keys: list[str] = []
    for raw_id in vocab_ids or []:
        vid = str(raw_id or "").strip()
        if not vid:
            continue
        saved = record_word_encounter(conn, vocab_id=vid, source=source, commit=False)
        if saved is not None:
            word_keys.append(saved["word_key"])

    for payload in words or []:
        if not isinstance(payload, dict):
            continue
        saved = record_word_encounter(
            conn,
            vocab_id=payload.get("vocab_id"),
            lemma=str(payload.get("lemma") or ""),
            article=str(payload.get("article") or ""),
            plural=str(payload.get("plural") or ""),
            pos=str(payload.get("pos") or ""),
            stage_code=str(payload.get("stage_code") or "A1.1"),
            en=str(payload.get("en") or ""),
            vi=str(payload.get("vi") or ""),
            example_de=str(payload.get("example_de") or ""),
            example_en=str(payload.get("example_en") or ""),
            example_vi=str(payload.get("example_vi") or ""),
            source=source,
            commit=False,
        )
        if saved is not None:
            word_keys.append(saved["word_key"])

    conn.commit()
    return {"recorded_count": len(word_keys), "word_keys": word_keys}


def _compute_status(attempts: int, mastery_score: float) -> str:
    if mastery_score >= 0.75:
        return "mastered"
    if attempts > 0:
        return "learning"
    return "seen"


def _is_weak(attempts: int, correct_count: int, mastery_score: float, seen_count: int) -> bool:
    if attempts > 0 and (mastery_score < 0.65 or correct_count < attempts):
        return True
    return attempts == 0 and seen_count >= 2


def list_encountered_words(
    conn: sqlite3.Connection,
    *,
    search: str = "",
    filter_mode: str = "all",
    stage: str = "",
    limit: int = 200,
) -> dict[str, Any]:
    safe_limit = max(1, min(500, int(limit)))
    normalized_filter = str(filter_mode or "all").strip().lower()
    if normalized_filter not in _VALID_FILTERS:
        normalized_filter = "all"
    normalized_stage = str(stage or "").strip().upper()
    needle = str(search or "").strip().lower()

    # Build lookup maps for vocab_items + user_vocab_mastery
    vocab_by_id: dict[str, sqlite3.Row] = {}
    vocab_by_key: dict[str, sqlite3.Row] = {}
    vocab_by_lemma_lower: dict[str, sqlite3.Row] = {}
    for vrow in conn.execute(
        """
        SELECT id, stage_code, lemma, article, plural, pos, en, vi,
               example_de, example_en, example_vi
        FROM vocab_items
        WHERE en NOT LIKE '[DE]%' AND vi NOT LIKE '[DE]%'
        """
    ).fetchall():
        vocab_by_id[str(vrow["id"])] = vrow
        v_key = _make_word_key(vrow["article"], vrow["lemma"])
        vocab_by_key.setdefault(v_key, vrow)
        vocab_by_lemma_lower.setdefault(str(vrow["lemma"]).strip().lower(), vrow)

    mastery_by_vocab_id: dict[str, sqlite3.Row] = {}
    for mrow in conn.execute(
        """
        SELECT vocab_id, attempts, correct_count, mastery_score, last_reviewed_at
        FROM user_vocab_mastery
        """
    ).fetchall():
        mastery_by_vocab_id[str(mrow["vocab_id"])] = mrow

    merged: dict[str, dict[str, Any]] = {}

    def _upsert_entry(
        *,
        article: str,
        lemma: str,
        vocab_id: str | None = None,
        plural: str = "",
        pos: str = "",
        stage_code: str = "",
        en: str = "",
        vi: str = "",
        example_de: str = "",
        example_en: str = "",
        example_vi: str = "",
        sources: list[str] | None = None,
        seen_count: int = 1,
        last_seen_at: str = "",
        has_mastery: bool = False,
    ) -> None:
        clean_lemma = str(lemma or "").strip()
        if not clean_lemma:
            return
        clean_article = _clean_article(article)
        key = _make_word_key(clean_article, clean_lemma)

        matched_vocab = vocab_by_id.get(vocab_id) if vocab_id else None
        if matched_vocab is None:
            matched_vocab = vocab_by_key.get(key)
        if matched_vocab is None and not clean_article:
            cand = vocab_by_lemma_lower.get(clean_lemma.lower())
            if cand is not None and (
                str(cand["lemma"]) == clean_lemma
                or (clean_lemma[0].isupper() == (str(cand["pos"] or "") == "noun"))
            ):
                matched_vocab = cand
                if not clean_article:
                    clean_article = _clean_article(cand["article"])
                    key = _make_word_key(clean_article, clean_lemma)

        resolved_vocab_id = str(vocab_id or "").strip() or (
            str(matched_vocab["id"]) if matched_vocab is not None else None
        )

        entry = merged.get(key)
        if entry is None:
            entry = {
                "word_key": key,
                "vocab_id": resolved_vocab_id,
                "lemma": clean_lemma,
                "article": clean_article,
                "plural": str(plural or "").strip()
                or (str(matched_vocab["plural"] or "").strip() if matched_vocab else ""),
                "pos": str(pos or "").strip()
                or (str(matched_vocab["pos"] or "").strip() if matched_vocab else ""),
                "stage_code": str(stage_code or "").strip()
                or (str(matched_vocab["stage_code"] or "").strip() if matched_vocab else "A1.1"),
                "en": str(en or "").strip()
                or (str(matched_vocab["en"] or "").strip() if matched_vocab else ""),
                "vi": str(vi or "").strip()
                or (str(matched_vocab["vi"] or "").strip() if matched_vocab else ""),
                "example_de": str(example_de or "").strip()
                or (str(matched_vocab["example_de"] or "").strip() if matched_vocab else ""),
                "example_en": str(example_en or "").strip()
                or (str(matched_vocab["example_en"] or "").strip() if matched_vocab else ""),
                "example_vi": str(example_vi or "").strip()
                or (str(matched_vocab["example_vi"] or "").strip() if matched_vocab else ""),
                "sources": _merge_sources([], sources or []),
                "seen_count": max(1, int(seen_count or 1)),
                "last_seen_at": str(last_seen_at or ""),
                "_has_mastery": has_mastery,
            }
            merged[key] = entry
        else:
            entry["vocab_id"] = entry["vocab_id"] or resolved_vocab_id
            entry["plural"] = _fill_blank(
                entry["plural"], plural or (matched_vocab["plural"] if matched_vocab else "")
            )
            entry["pos"] = _fill_blank(
                entry["pos"], pos or (matched_vocab["pos"] if matched_vocab else "")
            )
            entry["stage_code"] = (
                _fill_blank(
                    entry["stage_code"],
                    stage_code or (matched_vocab["stage_code"] if matched_vocab else ""),
                )
                or "A1.1"
            )
            entry["en"] = _fill_blank(
                entry["en"], en or (matched_vocab["en"] if matched_vocab else "")
            )
            entry["vi"] = _fill_blank(
                entry["vi"], vi or (matched_vocab["vi"] if matched_vocab else "")
            )
            entry["example_de"] = _fill_blank(
                entry["example_de"],
                example_de or (matched_vocab["example_de"] if matched_vocab else ""),
            )
            entry["example_en"] = _fill_blank(
                entry["example_en"],
                example_en or (matched_vocab["example_en"] if matched_vocab else ""),
            )
            entry["example_vi"] = _fill_blank(
                entry["example_vi"],
                example_vi or (matched_vocab["example_vi"] if matched_vocab else ""),
            )
            entry["sources"] = _merge_sources(entry["sources"], sources or [])
            entry["seen_count"] = max(entry["seen_count"], int(seen_count or 1))
            if str(last_seen_at or "") > entry["last_seen_at"]:
                entry["last_seen_at"] = str(last_seen_at)
            entry["_has_mastery"] = entry["_has_mastery"] or has_mastery

    # 1. Explicit encountered_words rows
    for row in conn.execute(
        """
        SELECT vocab_id, lemma, article, plural, pos, stage_code,
               en, vi, example_de, example_en, example_vi,
               sources_json, seen_count, last_seen_at
        FROM encountered_words
        """
    ).fetchall():
        _upsert_entry(
            vocab_id=row["vocab_id"],
            article=row["article"],
            lemma=row["lemma"],
            plural=row["plural"],
            pos=row["pos"],
            stage_code=row["stage_code"],
            en=row["en"],
            vi=row["vi"],
            example_de=row["example_de"],
            example_en=row["example_en"],
            example_vi=row["example_vi"],
            sources=_parse_sources(row["sources_json"]),
            seen_count=int(row["seen_count"] or 1),
            last_seen_at=str(row["last_seen_at"] or ""),
        )

    # 2. Existing user_vocab_mastery rows
    for mrow in mastery_by_vocab_id.values():
        vrow = vocab_by_id.get(str(mrow["vocab_id"]))
        if vrow is None:
            continue
        attempts = int(mrow["attempts"] or 0)
        inferred_sources = ["practice"] if attempts > 0 else []
        _upsert_entry(
            vocab_id=str(vrow["id"]),
            article=str(vrow["article"] or ""),
            lemma=str(vrow["lemma"]),
            plural=str(vrow["plural"] or ""),
            pos=str(vrow["pos"] or ""),
            stage_code=str(vrow["stage_code"] or "A1.1"),
            en=str(vrow["en"] or ""),
            vi=str(vrow["vi"] or ""),
            example_de=str(vrow["example_de"] or ""),
            example_en=str(vrow["example_en"] or ""),
            example_vi=str(vrow["example_vi"] or ""),
            sources=inferred_sources,
            seen_count=max(1, attempts),
            last_seen_at=str(mrow["last_reviewed_at"] or ""),
            has_mastery=True,
        )

    # 3. Existing immersion_vocab_hits (YouTube)
    for hrow in conn.execute(
        """
        SELECT lemma, article, plural, en, vi, example_de, example_en, example_vi,
               hit_count, last_seen_at
        FROM immersion_vocab_hits
        """
    ).fetchall():
        _upsert_entry(
            article=str(hrow["article"] or ""),
            lemma=str(hrow["lemma"] or ""),
            plural=str(hrow["plural"] or ""),
            en=str(hrow["en"] or ""),
            vi=str(hrow["vi"] or ""),
            example_de=str(hrow["example_de"] or ""),
            example_en=str(hrow["example_en"] or ""),
            example_vi=str(hrow["example_vi"] or ""),
            sources=["youtube"],
            seen_count=int(hrow["hit_count"] or 1),
            last_seen_at=str(hrow["last_seen_at"] or ""),
        )

    # 4. Existing word_lookup_cache rows with actual meanings
    for crow in conn.execute(
        """
        SELECT lemma, pos, article, plural, en, vi, updated_at
        FROM word_lookup_cache
        WHERE trim(en) != '' OR trim(vi) != ''
        """
    ).fetchall():
        _upsert_entry(
            article=str(crow["article"] or ""),
            lemma=str(crow["lemma"] or ""),
            plural=str(crow["plural"] or ""),
            pos=str(crow["pos"] or ""),
            en=str(crow["en"] or ""),
            vi=str(crow["vi"] or ""),
            sources=["lookup"],
            seen_count=1,
            last_seen_at=str(crow["updated_at"] or ""),
        )

    # Enrich with mastery metrics & compute counts
    all_items: list[dict[str, Any]] = []
    counts = {"all": 0, "weak": 0, "mastered": 0, "media": 0, "lookup": 0}

    for entry in merged.values():
        vid = entry["vocab_id"]
        mrow = mastery_by_vocab_id.get(vid) if vid else None
        attempts = int(mrow["attempts"] or 0) if mrow is not None else 0
        correct_count = int(mrow["correct_count"] or 0) if mrow is not None else 0
        mastery_score = float(mrow["mastery_score"] or 0.0) if mrow is not None else 0.0
        if mrow is not None and str(mrow["last_reviewed_at"] or "") > entry["last_seen_at"]:
            entry["last_seen_at"] = str(mrow["last_reviewed_at"])

        status = _compute_status(attempts, mastery_score)
        seen_count = int(entry["seen_count"])
        weak = _is_weak(attempts, correct_count, mastery_score, seen_count)
        sources = entry["sources"]
        has_mastery = bool(entry.pop("_has_mastery", False)) or (mrow is not None)

        counts["all"] += 1
        if weak:
            counts["weak"] += 1
        if status == "mastered":
            counts["mastered"] += 1
        if "youtube" in sources:
            counts["media"] += 1
        if "lookup" in sources or "saved" in sources:
            counts["lookup"] += 1

        item = {
            **entry,
            "attempts": attempts,
            "correct_count": correct_count,
            "mastery_score": round(mastery_score, 4),
            "status": status,
            "_weak": weak,
            "_has_mastery": has_mastery,
        }
        all_items.append(item)

    # Filter
    filtered: list[dict[str, Any]] = []
    for item in all_items:
        if normalized_stage and item["stage_code"].upper() != normalized_stage:
            continue

        sources = item["sources"]
        if normalized_filter == "weak" and not item["_weak"]:
            continue
        elif normalized_filter == "learned" and not (
            "learn" in sources
            or "practice" in sources
            or "habit" in sources
            or item["attempts"] > 0
            or item["_has_mastery"]
        ):
            continue
        elif normalized_filter == "media" and "youtube" not in sources:
            continue
        elif normalized_filter == "lookup" and not ("lookup" in sources or "saved" in sources):
            continue

        if needle:
            haystack = " ".join(
                [
                    item["lemma"],
                    f"{item['article']} {item['lemma']}".strip(),
                    item["en"],
                    item["vi"],
                    item["example_de"],
                ]
            ).lower()
            if needle not in haystack:
                continue

        filtered.append(item)

    filtered.sort(
        key=lambda x: (x["last_seen_at"] or "", x["seen_count"], x["lemma"].lower()),
        reverse=True,
    )

    clean_items = [
        {k: v for k, v in item.items() if not k.startswith("_")} for item in filtered[:safe_limit]
    ]
    return {
        "total": len(filtered),
        "counts": counts,
        "items": clean_items,
    }
