from __future__ import annotations

import json
import sqlite3
from datetime import datetime, timezone
from typing import Any

from app.services.subtitle_service import save_vocab_item

_VALID_ARTICLES = {"der", "die", "das"}
_STOPWORDS = {
    "und",
    "oder",
    "aber",
    "denn",
    "weil",
    "dass",
    "wenn",
    "als",
    "ich",
    "du",
    "er",
    "sie",
    "es",
    "wir",
    "ihr",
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
    "einer",
    "ist",
    "sind",
    "war",
    "waren",
    "hat",
    "haben",
    "nicht",
    "auch",
    "noch",
    "schon",
    "sehr",
    "hier",
    "dort",
    "was",
    "wer",
    "wie",
    "wo",
}


def _iso_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _parse_video_ids(raw: str | None) -> list[str]:
    if not raw:
        return []
    try:
        parsed = json.loads(raw)
        if isinstance(parsed, list):
            return [str(v) for v in parsed if str(v).strip()]
    except (ValueError, TypeError):
        pass
    return []


def record_immersion_cues(
    conn: sqlite3.Connection,
    video_id: str | None,
    video_title: str,
    enriched_cues: list[dict[str, Any]],
) -> int:
    vid = (video_id or "").strip()
    if not vid or not enriched_cues:
        return 0

    title = (video_title or "").strip()
    now = _iso_now()
    cue_count = sum(1 for c in enriched_cues if str(c.get("text_de") or "").strip())

    conn.execute(
        """
        INSERT INTO watched_videos (video_id, title, cue_count, first_watched_at, last_watched_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(video_id) DO UPDATE SET
            title = CASE WHEN excluded.title != '' THEN excluded.title ELSE watched_videos.title END,
            cue_count = watched_videos.cue_count + excluded.cue_count,
            last_watched_at = excluded.last_watched_at
        """,
        (vid, title, cue_count, now, now),
    )

    recorded = 0
    for cue in enriched_cues:
        cue_de = str(cue.get("text_de") or "").strip()
        cue_en = str(cue.get("text_en") or "").strip()
        cue_vi = str(cue.get("text_vi") or "").strip()
        for token in cue.get("tokens") or []:
            if not token.get("is_noun"):
                continue
            lemma = str(token.get("lemma") or token.get("text") or "").strip()
            if len(lemma) < 3 or not lemma.isalpha() or lemma.lower() in _STOPWORDS:
                continue

            raw_article = str(token.get("article") or "").strip().lower()
            article = raw_article if raw_article in _VALID_ARTICLES else ""
            plural = str(token.get("plural") or "").strip()
            en = str(token.get("en") or "").strip()
            vi = str(token.get("vi") or "").strip()

            existing = conn.execute(
                """
                SELECT * FROM immersion_vocab_hits
                WHERE lower(lemma) = lower(?) AND article = ?
                LIMIT 1
                """,
                (lemma, article),
            ).fetchone()

            if existing is not None:
                video_ids = _parse_video_ids(existing["video_ids_json"])
                if vid not in video_ids:
                    video_ids.append(vid)
                new_hit_count = int(existing["hit_count"]) + 1
                new_plural = existing["plural"] or plural
                new_en = existing["en"] or en
                new_vi = existing["vi"] or vi

                cur_ex_de = str(existing["example_de"] or "")
                should_replace_ex = bool(cue_de) and (
                    not cur_ex_de or (len(cur_ex_de) > 140 and len(cue_de) <= 140)
                )
                new_ex_de = cue_de if should_replace_ex else cur_ex_de
                new_ex_en = cue_en if should_replace_ex else (existing["example_en"] or cue_en)
                new_ex_vi = cue_vi if should_replace_ex else (existing["example_vi"] or cue_vi)
                new_title = title if title else existing["video_title"]

                conn.execute(
                    """
                    UPDATE immersion_vocab_hits
                    SET plural = ?,
                        en = ?,
                        vi = ?,
                        example_de = ?,
                        example_en = ?,
                        example_vi = ?,
                        video_id = ?,
                        video_title = ?,
                        hit_count = ?,
                        distinct_videos = ?,
                        video_ids_json = ?,
                        last_seen_at = ?
                    WHERE id = ?
                    """,
                    (
                        new_plural,
                        new_en,
                        new_vi,
                        new_ex_de,
                        new_ex_en,
                        new_ex_vi,
                        vid,
                        new_title,
                        new_hit_count,
                        len(video_ids),
                        json.dumps(video_ids, ensure_ascii=False),
                        now,
                        existing["id"],
                    ),
                )
            else:
                conn.execute(
                    """
                    INSERT INTO immersion_vocab_hits (
                        lemma, article, plural, en, vi,
                        example_de, example_en, example_vi,
                        video_id, video_title,
                        hit_count, distinct_videos, video_ids_json, last_seen_at
                    )
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, ?, ?)
                    """,
                    (
                        lemma,
                        article,
                        plural,
                        en,
                        vi,
                        cue_de,
                        cue_en,
                        cue_vi,
                        vid,
                        title,
                        json.dumps([vid], ensure_ascii=False),
                        now,
                    ),
                )
            recorded += 1

    conn.commit()
    return recorded


def get_immersion_digest(
    conn: sqlite3.Connection,
    limit: int = 30,
    video_id: str | None = None,
) -> dict[str, Any]:
    total_videos = int(conn.execute("SELECT COUNT(*) FROM watched_videos").fetchone()[0])
    video_rows = conn.execute(
        "SELECT video_id, title, cue_count, first_watched_at, last_watched_at "
        "FROM watched_videos ORDER BY last_watched_at DESC LIMIT 20"
    ).fetchall()
    videos = [dict(r) for r in video_rows]

    saved_map: dict[tuple[str, str], str] = {}
    for row in conn.execute(
        "SELECT id, lower(lemma) AS l, coalesce(article, '') AS a FROM vocab_items"
    ).fetchall():
        saved_map[(row["l"], row["a"])] = row["id"]

    filter_vid = (video_id or "").strip()
    hit_rows = conn.execute("SELECT * FROM immersion_vocab_hits").fetchall()

    words: list[dict[str, Any]] = []
    saved_count = 0
    for row in hit_rows:
        video_ids = _parse_video_ids(row["video_ids_json"])
        if filter_vid and filter_vid not in video_ids:
            continue
        key = (str(row["lemma"]).lower(), str(row["article"] or ""))
        vocab_id = saved_map.get(key)
        already_saved = vocab_id is not None
        if already_saved:
            saved_count += 1
        words.append(
            {
                "id": int(row["id"]),
                "lemma": row["lemma"],
                "article": row["article"] or "",
                "plural": row["plural"] or "",
                "en": row["en"] or "",
                "vi": row["vi"] or "",
                "example_de": row["example_de"] or "",
                "example_en": row["example_en"] or "",
                "example_vi": row["example_vi"] or "",
                "video_id": row["video_id"] or "",
                "video_title": row["video_title"] or "",
                "hit_count": int(row["hit_count"]),
                "distinct_videos": int(row["distinct_videos"]),
                "last_seen_at": row["last_seen_at"],
                "already_saved": already_saved,
                "vocab_id": vocab_id,
            }
        )

    # Sort: unsaved first, then distinct_videos DESC, hit_count DESC, last_seen_at DESC
    words.sort(key=lambda w: w["last_seen_at"], reverse=True)
    words.sort(key=lambda w: (w["already_saved"], -w["distinct_videos"], -w["hit_count"]))

    safe_limit = max(1, limit)
    return {
        "total_videos": total_videos,
        "total_mined_words": len(words),
        "saved_count": saved_count,
        "videos": videos,
        "words": words[:safe_limit],
    }


def promote_immersion_words(
    conn: sqlite3.Connection,
    words: list[dict[str, str]] | None = None,
    top_n: int = 10,
    stage_code: str | None = None,
    video_id: str | None = None,
) -> dict[str, Any]:
    targets: list[dict[str, Any]] = []
    if words:
        for req in words:
            lemma = str(req.get("lemma") or "").strip()
            if not lemma:
                continue
            article = req.get("article")
            if article is not None:
                norm_art = str(article).strip().lower()
                row = conn.execute(
                    "SELECT * FROM immersion_vocab_hits WHERE lower(lemma) = lower(?) AND article = ? LIMIT 1",
                    (lemma, norm_art),
                ).fetchone()
            else:
                row = conn.execute(
                    "SELECT * FROM immersion_vocab_hits WHERE lower(lemma) = lower(?) ORDER BY hit_count DESC LIMIT 1",
                    (lemma,),
                ).fetchone()

            if row is not None:
                targets.append(
                    {
                        "lemma": row["lemma"],
                        "article": row["article"] or "",
                        "plural": row["plural"] or "",
                        "en": row["en"] or "",
                        "vi": row["vi"] or "",
                        "example_de": row["example_de"] or "",
                        "example_en": row["example_en"] or "",
                        "example_vi": row["example_vi"] or "",
                        "stage_code": stage_code or "",
                    }
                )
            else:
                targets.append(
                    {
                        "lemma": lemma,
                        "article": str(article or "").strip().lower(),
                        "plural": str(req.get("plural") or ""),
                        "en": str(req.get("en") or ""),
                        "vi": str(req.get("vi") or ""),
                        "example_de": str(req.get("example_de") or ""),
                        "example_en": str(req.get("example_en") or ""),
                        "example_vi": str(req.get("example_vi") or ""),
                        "stage_code": stage_code or "",
                    }
                )
    else:
        safe_top = max(1, top_n)
        digest = get_immersion_digest(conn, limit=safe_top, video_id=video_id or None)
        unsaved = [w for w in digest["words"] if not w["already_saved"]][:safe_top]
        for w in unsaved:
            targets.append(
                {
                    "lemma": w["lemma"],
                    "article": w["article"],
                    "plural": w["plural"],
                    "en": w["en"],
                    "vi": w["vi"],
                    "example_de": w["example_de"],
                    "example_en": w["example_en"],
                    "example_vi": w["example_vi"],
                    "stage_code": stage_code or "",
                }
            )

    promoted_count = 0
    already_saved_count = 0
    vocab_ids: list[str] = []
    items: list[dict[str, Any]] = []
    for payload in targets:
        saved = save_vocab_item(conn, payload)
        vocab_ids.append(saved["vocab_id"])
        items.append(saved)
        if saved["already_saved"]:
            already_saved_count += 1
        else:
            promoted_count += 1

    return {
        "promoted_count": promoted_count,
        "already_saved_count": already_saved_count,
        "vocab_ids": vocab_ids,
        "items": items,
    }
