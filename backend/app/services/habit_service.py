from __future__ import annotations

import random
import re
import sqlite3
from datetime import datetime, timezone
from typing import Any

from app.services.encounter_service import record_word_encounter
from app.services.exercise_engine import _update_sm2

_VALID_ARTICLES = {"der", "die", "das"}
_ARTICLE_OPTIONS = ["der", "die", "das", "den"]


def _clean_text_filter() -> str:
    return "en NOT LIKE '[DE]%' AND vi NOT LIKE '[DE]%' AND trim(en) != '' AND trim(vi) != ''"


def _norm_key(lemma: str, article: str) -> tuple[str, str]:
    return (lemma.strip().lower(), article.strip().lower())


def _collect_prioritized_candidates(
    conn: sqlite3.Connection,
    stage: str | None = None,
    limit: int = 80,
) -> list[dict[str, Any]]:
    candidates: list[dict[str, Any]] = []
    seen: set[tuple[str, str]] = set()
    clean_filter = _clean_text_filter()

    # 1. Learned / practiced vocabulary from SRS mastery
    learned_rows = conn.execute(
        f"""
        SELECT v.id AS vocab_id, v.lemma, v.article, v.plural, v.pos, v.stage_code,
               v.en, v.vi, v.example_de, v.example_en, v.example_vi,
               u.attempts AS seen_count
        FROM user_vocab_mastery u
        JOIN vocab_items v ON v.id = u.vocab_id
        WHERE {clean_filter}
        ORDER BY COALESCE(u.next_review_at, '') ASC, u.mastery_score ASC, u.attempts DESC
        LIMIT ?
        """,
        (limit,),
    ).fetchall()
    for row in learned_rows:
        article = str(row["article"] or "").strip().lower()
        article = article if article in _VALID_ARTICLES else ""
        key = _norm_key(row["lemma"], article)
        if key in seen:
            continue
        seen.add(key)
        candidates.append(
            {
                "vocab_id": row["vocab_id"],
                "lemma": row["lemma"],
                "article": article,
                "plural": row["plural"] or "",
                "pos": row["pos"] or ("noun" if article else ""),
                "stage_code": row["stage_code"] or "A1.1",
                "en": row["en"],
                "vi": row["vi"],
                "example_de": row["example_de"] or "",
                "example_en": row["example_en"] or "",
                "example_vi": row["example_vi"] or "",
                "seen_source": "learned",
                "seen_count": int(row["seen_count"] or 1),
            }
        )

    # 2. Words seen in YouTube / media immersion
    if len(candidates) < limit:
        hit_rows = conn.execute(
            """
            SELECT lemma, article, plural, en, vi, example_de, example_en, example_vi, hit_count
            FROM immersion_vocab_hits
            ORDER BY hit_count DESC, last_seen_at DESC
            LIMIT ?
            """,
            (limit,),
        ).fetchall()
        for row in hit_rows:
            if len(candidates) >= limit:
                break
            lemma = str(row["lemma"] or "").strip()
            if not lemma:
                continue
            article = str(row["article"] or "").strip().lower()
            article = article if article in _VALID_ARTICLES else ""
            key = _norm_key(lemma, article)
            if key in seen:
                continue

            match = conn.execute(
                """
                SELECT id, plural, pos, stage_code, en, vi, example_de, example_en, example_vi
                FROM vocab_items
                WHERE lemma = ?
                LIMIT 1
                """,
                (lemma,),
            ).fetchone()
            if match is None:
                match = conn.execute(
                    """
                    SELECT id, plural, pos, stage_code, en, vi, example_de, example_en, example_vi
                    FROM vocab_items
                    WHERE lower(lemma) = ?
                    ORDER BY CASE WHEN pos = 'noun' THEN 0 ELSE 1 END
                    LIMIT 1
                    """,
                    (lemma.lower(),),
                ).fetchone()

            en = str(row["en"] or (match["en"] if match else "") or "").strip()
            vi = str(row["vi"] or (match["vi"] if match else "") or "").strip()
            if not en or not vi:
                continue
            seen.add(key)
            candidates.append(
                {
                    "vocab_id": match["id"] if match else None,
                    "lemma": lemma,
                    "article": article,
                    "plural": str(
                        row["plural"] or (match["plural"] if match else "") or ""
                    ).strip(),
                    "pos": str(match["pos"] if match else ("noun" if article else "word")),
                    "stage_code": str(match["stage_code"] if match else "A1.1"),
                    "en": en,
                    "vi": vi,
                    "example_de": str(
                        row["example_de"] or (match["example_de"] if match else "") or ""
                    ).strip(),
                    "example_en": str(
                        row["example_en"] or (match["example_en"] if match else "") or ""
                    ).strip(),
                    "example_vi": str(
                        row["example_vi"] or (match["example_vi"] if match else "") or ""
                    ).strip(),
                    "seen_source": "seen_in_media",
                    "seen_count": int(row["hit_count"] or 1),
                }
            )

    # 3. Fallback: high-frequency daily survival & active-stage vocabulary
    if len(candidates) < limit:
        params: list[Any] = []
        order_clauses = ["CASE WHEN id LIKE 'surv_%' THEN 0 ELSE 1 END"]
        if stage and stage.strip():
            order_clauses.append("CASE WHEN stage_code = ? THEN 0 ELSE 1 END")
            params.append(stage.strip())
        order_clauses.append("stage_code ASC, lemma ASC")
        params.append(limit * 2)
        surv_rows = conn.execute(
            f"""
            SELECT id AS vocab_id, lemma, article, plural, pos, stage_code,
                   en, vi, example_de, example_en, example_vi
            FROM vocab_items
            WHERE {clean_filter}
            ORDER BY {", ".join(order_clauses)}
            LIMIT ?
            """,
            tuple(params),
        ).fetchall()
        for row in surv_rows:
            if len(candidates) >= limit:
                break
            article = str(row["article"] or "").strip().lower()
            article = article if article in _VALID_ARTICLES else ""
            key = _norm_key(row["lemma"], article)
            if key in seen:
                continue
            seen.add(key)
            candidates.append(
                {
                    "vocab_id": row["vocab_id"],
                    "lemma": row["lemma"],
                    "article": article,
                    "plural": row["plural"] or "",
                    "pos": row["pos"] or ("noun" if article else ""),
                    "stage_code": row["stage_code"] or "A1.1",
                    "en": row["en"],
                    "vi": row["vi"],
                    "example_de": row["example_de"] or "",
                    "example_en": row["example_en"] or "",
                    "example_vi": row["example_vi"] or "",
                    "seen_source": "daily_survival",
                    "seen_count": 0,
                }
            )

    return candidates


def _mask_article_in_prompt(prompt_de: str, article: str) -> str:
    if not article:
        return prompt_de
    masked = re.sub(rf"\b{re.escape(article)}\b", "___", prompt_de, flags=re.IGNORECASE)
    return masked.strip()


def _fill_four_options(expected: str, pool_values: list[str], rng: random.Random) -> list[str]:
    opts = [expected]
    for val in pool_values:
        if len(opts) >= 4:
            break
        cleaned = val.strip()
        if cleaned and cleaned not in opts:
            opts.append(cleaned)
    fallback_idx = 1
    while len(opts) < 4:
        opts.append(f"Option {fallback_idx}")
        fallback_idx += 1
    rng.shuffle(opts)
    return opts


def get_habit_quiz(
    conn: sqlite3.Connection,
    count: int = 3,
    stage: str | None = None,
) -> dict[str, Any]:
    target_count = max(1, min(20, int(count)))
    candidates = _collect_prioritized_candidates(conn, stage=stage, limit=max(24, target_count * 6))
    rng = random.Random()

    meaning_pool = [c["en"] for c in candidates if c["en"]]
    lemma_pool = [c["lemma"] for c in candidates if c["lemma"]]

    items: list[dict[str, Any]] = []
    for idx, item in enumerate(candidates[:target_count]):
        lemma = item["lemma"]
        article = item["article"]
        plural = item["plural"]
        en = item["en"]
        vi = item["vi"]
        example_de = item["example_de"]
        has_article = article in _VALID_ARTICLES
        can_chunk = bool(
            example_de and re.search(rf"\b{re.escape(lemma)}\b", example_de, flags=re.IGNORECASE)
        )

        if has_article:
            cycle = idx % 3
            if cycle == 0:
                prompt_type = "article_mc"
            elif cycle == 1 and can_chunk:
                prompt_type = "chunk_mc"
            else:
                prompt_type = "meaning_mc"
        else:
            prompt_type = "chunk_mc" if (idx % 2 == 1 and can_chunk) else "meaning_mc"

        if prompt_type == "article_mc":
            expected_answer = article
            prompt_de = _mask_article_in_prompt(f"___ {lemma}", article)
            question_en = f"Which definite article goes with '{lemma}' ({en})?"
            question_vi = f"Mạo từ xác định nào đi với '{lemma}' ({vi})?"
            options = list(_ARTICLE_OPTIONS)
            rng.shuffle(options)
            explanation_en = (
                f"Correct: {article} {lemma}" + (f" ({plural})" if plural else "") + f" — {en}."
            )
            explanation_vi = (
                f"Đáp án đúng: {article} {lemma}" + (f" ({plural})" if plural else "") + f" — {vi}."
            )
        elif prompt_type == "chunk_mc":
            expected_answer = lemma
            prompt_de = re.sub(
                rf"\b{re.escape(lemma)}\b",
                "___",
                example_de,
                count=1,
                flags=re.IGNORECASE,
            )
            question_en = f"Fill the missing German word ({en}):"
            question_vi = f"Điền từ tiếng Đức còn thiếu ({vi}):"
            distractors = [v for v in lemma_pool if v != expected_answer]
            rng.shuffle(distractors)
            options = _fill_four_options(expected_answer, distractors, rng)
            head = f"{article} {lemma}" if has_article else lemma
            explanation_en = f"{head} — {en}. Full sentence: {example_de}"
            explanation_vi = f"{head} — {vi}. Câu đầy đủ: {example_de}"
        else:
            expected_answer = en
            prompt_de = f"{article} {lemma}" if has_article else lemma
            question_en = f"What does '{prompt_de}' mean?"
            question_vi = f"'{prompt_de}' nghĩa là gì? (chọn nghĩa tiếng Anh tương ứng)"
            distractors = [v for v in meaning_pool if v != expected_answer]
            rng.shuffle(distractors)
            options = _fill_four_options(expected_answer, distractors, rng)
            explanation_en = f"{prompt_de} = {en} ({vi})."
            explanation_vi = f"{prompt_de} = {vi} ({en})."

        items.append(
            {
                "id": f"habit_{idx + 1}_{item['vocab_id'] or lemma.lower()}",
                "vocab_id": item["vocab_id"],
                "lemma": lemma,
                "article": article,
                "plural": plural,
                "pos": item["pos"],
                "en": en,
                "vi": vi,
                "example_de": example_de,
                "example_en": item["example_en"],
                "example_vi": item["example_vi"],
                "seen_source": item["seen_source"],
                "seen_count": item["seen_count"],
                "prompt_type": prompt_type,
                "question_en": question_en,
                "question_vi": question_vi,
                "prompt_de": prompt_de,
                "options": options,
                "expected_answer": expected_answer,
                "explanation_en": explanation_en,
                "explanation_vi": explanation_vi,
            }
        )

    return {"items": items, "cards": items, "count": len(items)}


def complete_habit_quiz(
    conn: sqlite3.Connection,
    vocab_ids: list[str],
    correct_count: int,
    required_snooze_words: int = 3,
    source: str = "habit",
) -> dict[str, Any]:
    updated_count = 0
    seen_ids: set[str] = set()
    for raw_id in vocab_ids:
        vid = str(raw_id or "").strip()
        if not vid or vid in seen_ids:
            continue
        seen_ids.add(vid)
        exists = conn.execute("SELECT 1 FROM vocab_items WHERE id = ?", (vid,)).fetchone()
        if exists is None:
            continue
        _update_sm2(conn, "user_vocab_mastery", "vocab_id", vid, True)
        record_word_encounter(conn, vocab_id=vid, source="habit", commit=False)
        updated_count += 1

    credit = max(0, int(correct_count))
    now_iso = datetime.now(timezone.utc).isoformat()
    if credit > 0:
        conn.execute(
            """
            UPDATE daemon_state
            SET words_completed_since_snooze = words_completed_since_snooze + ?,
                updated_at = ?
            WHERE id = 1
            """,
            (credit, now_iso),
        )
    conn.commit()

    row = conn.execute(
        "SELECT words_completed_since_snooze FROM daemon_state WHERE id = 1"
    ).fetchone()
    total_completed = int(row["words_completed_since_snooze"] or 0) if row is not None else 0
    return {
        "updated_count": updated_count,
        "words_completed_since_snooze": total_completed,
        "required_snooze_words": required_snooze_words,
        "source": source,
    }


def get_habit_wordlist(
    conn: sqlite3.Connection,
    limit: int = 80,
    stage: str | None = None,
) -> dict[str, Any]:
    safe_limit = max(1, min(200, int(limit)))
    candidates = _collect_prioritized_candidates(conn, stage=stage, limit=safe_limit)
    items = [
        {
            "lemma": c["lemma"],
            "article": c["article"],
            "en": c["en"],
            "vi": c["vi"],
            "example_de": c["example_de"],
            "seen_source": c["seen_source"],
        }
        for c in candidates[:safe_limit]
    ]
    return {"items": items, "cards": items, "count": len(items)}
