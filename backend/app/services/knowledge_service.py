from __future__ import annotations

import json
import random
import sqlite3
import uuid
from datetime import datetime, timezone
from typing import Any
from urllib.parse import urlparse

from app.knowledge_seed import KNOWLEDGE_CATEGORIES, RESOURCE_CATEGORIES
from app.nlp.german_tagger import annotate_german_text

VALID_STAGES = {"ALL", "A1.1", "A1.2", "A2.1", "A2.2", "B1.1", "B1.2", "B2.1", "B2.2"}
KNOWLEDGE_CONTENT_FIELDS = {
    "category",
    "stage_code",
    "title_en",
    "title_vi",
    "body_en",
    "body_vi",
    "example_de",
    "example_en",
    "example_vi",
    "tags",
}
RESOURCE_CONTENT_FIELDS = {
    "category",
    "level_range",
    "title",
    "url",
    "description_en",
    "description_vi",
    "how_to_use_en",
    "how_to_use_vi",
    "is_free",
}


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _validate_url(raw_url: str) -> str:
    url = raw_url.strip()
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise ValueError("URL must start with http:// or https:// and include a valid host.")
    return url


def _normalize_stage(raw_stage: str | None) -> str:
    if not raw_stage:
        return "ALL"
    cleaned = raw_stage.strip()
    if cleaned.upper() == "ALL":
        return "ALL"
    if cleaned not in VALID_STAGES:
        raise ValueError(f"Invalid stage_code: {cleaned!r}")
    return cleaned


def _normalize_tags(raw_tags: Any) -> list[str]:
    if raw_tags is None:
        return []
    if not isinstance(raw_tags, list):
        raise ValueError("tags must be a list of strings.")
    return [str(t).strip() for t in raw_tags if str(t).strip()]


def _serialize_knowledge_row(
    row: sqlite3.Row,
    conn: sqlite3.Connection | None = None,
    *,
    annotate: bool = False,
) -> dict[str, Any]:
    example_de = row["example_de"] or ""
    item: dict[str, Any] = {
        "id": row["id"],
        "category": row["category"],
        "stage_code": row["stage_code"],
        "title_en": row["title_en"],
        "title_vi": row["title_vi"] or "",
        "body_en": row["body_en"],
        "body_vi": row["body_vi"] or "",
        "example_de": example_de,
        "example_en": row["example_en"] or "",
        "example_vi": row["example_vi"] or "",
        "tags": json.loads(row["tags_json"] or "[]"),
        "is_builtin": bool(row["is_builtin"]),
        "is_pinned": bool(row["is_pinned"]),
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }
    if annotate:
        item["annotated_example"] = (
            annotate_german_text(example_de, conn=conn)["tokens"] if example_de.strip() else []
        )
    return item


def _serialize_resource_row(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "category": row["category"],
        "level_range": row["level_range"] or "A1-B2",
        "title": row["title"],
        "url": row["url"],
        "description_en": row["description_en"],
        "description_vi": row["description_vi"] or "",
        "how_to_use_en": row["how_to_use_en"] or "",
        "how_to_use_vi": row["how_to_use_vi"] or "",
        "is_free": bool(row["is_free"]),
        "is_builtin": bool(row["is_builtin"]),
        "is_bookmarked": bool(row["is_bookmarked"]),
        "created_at": row["created_at"],
    }


def _build_knowledge_where(
    *,
    category: str | None = None,
    stage: str | None = None,
    search: str | None = None,
    pinned_only: bool = False,
) -> tuple[str, list[Any]]:
    clauses: list[str] = []
    params: list[Any] = []
    if category:
        clauses.append("category = ?")
        params.append(category.strip())
    if stage and stage.strip().upper() != "ALL":
        clauses.append("(stage_code = 'ALL' OR stage_code = ?)")
        params.append(stage.strip())
    if pinned_only:
        clauses.append("is_pinned = 1")
    if search and search.strip():
        pattern = f"%{search.strip()}%"
        clauses.append(
            "(title_en LIKE ? OR title_vi LIKE ? OR body_en LIKE ? OR body_vi LIKE ? "
            "OR example_de LIKE ? OR tags_json LIKE ?)"
        )
        params.extend([pattern, pattern, pattern, pattern, pattern, pattern])
    where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    return where_sql, params


def list_knowledge(
    conn: sqlite3.Connection,
    *,
    category: str | None = None,
    stage: str | None = None,
    search: str | None = None,
    pinned_only: bool = False,
) -> dict[str, Any]:
    counts_by_category: dict[str, int] = {cat: 0 for cat in KNOWLEDGE_CATEGORIES}
    for row in conn.execute(
        "SELECT category, COUNT(*) AS cnt FROM knowledge_items GROUP BY category"
    ).fetchall():
        counts_by_category[row["category"]] = int(row["cnt"])

    where_sql, params = _build_knowledge_where(
        category=category, stage=stage, search=search, pinned_only=pinned_only
    )
    rows = conn.execute(
        f"""
        SELECT * FROM knowledge_items
        {where_sql}
        ORDER BY is_pinned DESC, is_builtin ASC, created_at DESC, id ASC
        """,
        params,
    ).fetchall()
    items = [_serialize_knowledge_row(r, conn=conn, annotate=False) for r in rows]
    return {
        "total": len(items),
        "counts_by_category": counts_by_category,
        "items": items,
    }


def get_random_knowledge(
    conn: sqlite3.Connection,
    *,
    category: str | None = None,
    stage: str | None = None,
    exclude_id: str | None = None,
    pinned_only: bool = False,
    annotate: bool = True,
) -> dict[str, Any]:
    where_sql, params = _build_knowledge_where(
        category=category, stage=stage, pinned_only=pinned_only
    )
    rows = conn.execute(f"SELECT * FROM knowledge_items {where_sql}", params).fetchall()
    if not rows:
        raise LookupError("No matching knowledge items found.")

    candidates = rows
    if exclude_id and len(rows) > 1:
        filtered = [r for r in rows if r["id"] != exclude_id]
        if filtered:
            candidates = filtered

    chosen = random.choice(candidates)
    return _serialize_knowledge_row(chosen, conn=conn, annotate=annotate)


def create_knowledge_item(conn: sqlite3.Connection, payload: dict[str, Any]) -> dict[str, Any]:
    category = str(payload.get("category") or "personal_note").strip()
    if category not in KNOWLEDGE_CATEGORIES:
        raise ValueError(f"Invalid category: {category!r}")
    title_en = str(payload.get("title_en") or "").strip()
    body_en = str(payload.get("body_en") or "").strip()
    if not title_en:
        raise ValueError("title_en is required.")
    if not body_en:
        raise ValueError("body_en is required.")

    stage_code = _normalize_stage(payload.get("stage_code"))
    tags = _normalize_tags(payload.get("tags"))
    item_id = f"note_{uuid.uuid4().hex[:12]}"
    now = _now_iso()

    conn.execute(
        """
        INSERT INTO knowledge_items (
            id, category, stage_code, title_en, title_vi,
            body_en, body_vi, example_de, example_en, example_vi,
            tags_json, is_builtin, is_pinned, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)
        """,
        (
            item_id,
            category,
            stage_code,
            title_en,
            str(payload.get("title_vi") or "").strip(),
            body_en,
            str(payload.get("body_vi") or "").strip(),
            str(payload.get("example_de") or "").strip(),
            str(payload.get("example_en") or "").strip(),
            str(payload.get("example_vi") or "").strip(),
            json.dumps(tags, ensure_ascii=False),
            1 if payload.get("is_pinned") else 0,
            now,
            now,
        ),
    )
    conn.commit()
    row = conn.execute("SELECT * FROM knowledge_items WHERE id = ?", (item_id,)).fetchone()
    return _serialize_knowledge_row(row, conn=conn, annotate=True)


def update_knowledge_item(
    conn: sqlite3.Connection, item_id: str, payload: dict[str, Any]
) -> dict[str, Any]:
    row = conn.execute("SELECT * FROM knowledge_items WHERE id = ?", (item_id,)).fetchone()
    if row is None:
        raise LookupError(f"Knowledge item {item_id!r} not found.")

    provided_content = {
        k for k in payload.keys() if k in KNOWLEDGE_CONTENT_FIELDS and payload[k] is not None
    }
    if bool(row["is_builtin"]) and provided_content:
        raise PermissionError("Built-in knowledge items cannot be edited; only pinning is allowed.")

    updates: dict[str, Any] = {}
    if "is_pinned" in payload and payload["is_pinned"] is not None:
        updates["is_pinned"] = 1 if payload["is_pinned"] else 0

    if not bool(row["is_builtin"]):
        if "category" in provided_content:
            cat = str(payload["category"]).strip()
            if cat not in KNOWLEDGE_CATEGORIES:
                raise ValueError(f"Invalid category: {cat!r}")
            updates["category"] = cat
        if "stage_code" in provided_content:
            updates["stage_code"] = _normalize_stage(str(payload["stage_code"]))
        if "title_en" in provided_content:
            val = str(payload["title_en"]).strip()
            if not val:
                raise ValueError("title_en cannot be empty.")
            updates["title_en"] = val
        if "body_en" in provided_content:
            val = str(payload["body_en"]).strip()
            if not val:
                raise ValueError("body_en cannot be empty.")
            updates["body_en"] = val
        for opt_field in ("title_vi", "body_vi", "example_de", "example_en", "example_vi"):
            if opt_field in provided_content:
                updates[opt_field] = str(payload[opt_field]).strip()
        if "tags" in provided_content:
            updates["tags_json"] = json.dumps(_normalize_tags(payload["tags"]), ensure_ascii=False)

    if updates:
        updates["updated_at"] = _now_iso()
        set_sql = ", ".join(f"{col} = ?" for col in updates.keys())
        conn.execute(
            f"UPDATE knowledge_items SET {set_sql} WHERE id = ?",
            [*updates.values(), item_id],
        )
        conn.commit()

    refreshed = conn.execute("SELECT * FROM knowledge_items WHERE id = ?", (item_id,)).fetchone()
    return _serialize_knowledge_row(refreshed, conn=conn, annotate=True)


def delete_knowledge_item(conn: sqlite3.Connection, item_id: str) -> dict[str, Any]:
    row = conn.execute(
        "SELECT id, is_builtin FROM knowledge_items WHERE id = ?", (item_id,)
    ).fetchone()
    if row is None:
        raise LookupError(f"Knowledge item {item_id!r} not found.")
    if bool(row["is_builtin"]):
        raise PermissionError("Built-in knowledge items cannot be deleted.")
    conn.execute("DELETE FROM knowledge_items WHERE id = ?", (item_id,))
    conn.commit()
    return {"deleted": True, "id": item_id}


_CEFR_LEVELS = ("A1", "A2", "B1", "B2", "C1", "C2")
_CEFR_INDEX = {lvl: idx for idx, lvl in enumerate(_CEFR_LEVELS)}


def _level_range_matches(level_range: str, target_level: str) -> bool:
    target = target_level.strip().upper()
    rng = (level_range or "").strip().upper().replace("–", "-").replace("—", "-")
    if not target:
        return True
    target_idx = _CEFR_INDEX.get(target)
    if target_idx is None:
        return target in rng
    if "-" in rng:
        parts = [p.strip().rstrip("+") for p in rng.split("-")]
        indices = [_CEFR_INDEX[p] for p in parts if p in _CEFR_INDEX]
        if len(indices) >= 2:
            return min(indices) <= target_idx <= max(indices)
    cleaned = rng.strip()
    if cleaned.endswith("+") and cleaned[:-1].strip() in _CEFR_INDEX:
        return target_idx >= _CEFR_INDEX[cleaned[:-1].strip()]
    if cleaned in _CEFR_INDEX:
        return target_idx == _CEFR_INDEX[cleaned]
    return target in rng


def list_resources(
    conn: sqlite3.Connection,
    *,
    category: str | None = None,
    level: str | None = None,
    search: str | None = None,
    bookmarked_only: bool = False,
) -> dict[str, Any]:
    counts_by_category: dict[str, int] = {cat: 0 for cat in RESOURCE_CATEGORIES}
    for row in conn.execute(
        "SELECT category, COUNT(*) AS cnt FROM learning_resources GROUP BY category"
    ).fetchall():
        counts_by_category[row["category"]] = int(row["cnt"])

    clauses: list[str] = []
    params: list[Any] = []
    if category:
        clauses.append("category = ?")
        params.append(category.strip())
    if bookmarked_only:
        clauses.append("is_bookmarked = 1")
    if search and search.strip():
        pattern = f"%{search.strip()}%"
        clauses.append(
            "(title LIKE ? OR description_en LIKE ? OR description_vi LIKE ? "
            "OR how_to_use_en LIKE ? OR url LIKE ?)"
        )
        params.extend([pattern, pattern, pattern, pattern, pattern])

    where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    rows = conn.execute(
        f"""
        SELECT * FROM learning_resources
        {where_sql}
        ORDER BY is_bookmarked DESC, is_builtin ASC, category ASC, title ASC
        """,
        params,
    ).fetchall()
    level_filter = (level or "").strip()
    resources = [
        _serialize_resource_row(r)
        for r in rows
        if not level_filter or _level_range_matches(r["level_range"] or "", level_filter)
    ]
    return {
        "total": len(resources),
        "counts_by_category": counts_by_category,
        "resources": resources,
    }


def create_resource(conn: sqlite3.Connection, payload: dict[str, Any]) -> dict[str, Any]:
    category = str(payload.get("category") or "").strip()
    if category not in RESOURCE_CATEGORIES:
        raise ValueError(f"Invalid category: {category!r}")
    title = str(payload.get("title") or "").strip()
    description_en = str(payload.get("description_en") or "").strip()
    if not title:
        raise ValueError("title is required.")
    if not description_en:
        raise ValueError("description_en is required.")
    url = _validate_url(str(payload.get("url") or ""))

    resource_id = f"res_custom_{uuid.uuid4().hex[:12]}"
    now = _now_iso()
    conn.execute(
        """
        INSERT INTO learning_resources (
            id, category, level_range, title, url,
            description_en, description_vi, how_to_use_en, how_to_use_vi,
            is_free, is_builtin, is_bookmarked, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
        """,
        (
            resource_id,
            category,
            str(payload.get("level_range") or "A1-B2").strip() or "A1-B2",
            title,
            url,
            description_en,
            str(payload.get("description_vi") or "").strip(),
            str(payload.get("how_to_use_en") or "").strip(),
            str(payload.get("how_to_use_vi") or "").strip(),
            1 if payload.get("is_free", True) else 0,
            1 if payload.get("is_bookmarked") else 0,
            now,
        ),
    )
    conn.commit()
    row = conn.execute("SELECT * FROM learning_resources WHERE id = ?", (resource_id,)).fetchone()
    return _serialize_resource_row(row)


def update_resource(
    conn: sqlite3.Connection, resource_id: str, payload: dict[str, Any]
) -> dict[str, Any]:
    row = conn.execute("SELECT * FROM learning_resources WHERE id = ?", (resource_id,)).fetchone()
    if row is None:
        raise LookupError(f"Learning resource {resource_id!r} not found.")

    provided_content = {
        k for k in payload.keys() if k in RESOURCE_CONTENT_FIELDS and payload[k] is not None
    }
    if bool(row["is_builtin"]) and provided_content:
        raise PermissionError("Built-in resources cannot be edited; only bookmarking is allowed.")

    updates: dict[str, Any] = {}
    if "is_bookmarked" in payload and payload["is_bookmarked"] is not None:
        updates["is_bookmarked"] = 1 if payload["is_bookmarked"] else 0

    if not bool(row["is_builtin"]):
        if "category" in provided_content:
            cat = str(payload["category"]).strip()
            if cat not in RESOURCE_CATEGORIES:
                raise ValueError(f"Invalid category: {cat!r}")
            updates["category"] = cat
        if "url" in provided_content:
            updates["url"] = _validate_url(str(payload["url"]))
        if "title" in provided_content:
            val = str(payload["title"]).strip()
            if not val:
                raise ValueError("title cannot be empty.")
            updates["title"] = val
        if "description_en" in provided_content:
            val = str(payload["description_en"]).strip()
            if not val:
                raise ValueError("description_en cannot be empty.")
            updates["description_en"] = val
        for opt_field in ("level_range", "description_vi", "how_to_use_en", "how_to_use_vi"):
            if opt_field in provided_content:
                updates[opt_field] = str(payload[opt_field]).strip()
        if "is_free" in provided_content:
            updates["is_free"] = 1 if payload["is_free"] else 0

    if updates:
        set_sql = ", ".join(f"{col} = ?" for col in updates.keys())
        conn.execute(
            f"UPDATE learning_resources SET {set_sql} WHERE id = ?",
            [*updates.values(), resource_id],
        )
        conn.commit()

    refreshed = conn.execute(
        "SELECT * FROM learning_resources WHERE id = ?", (resource_id,)
    ).fetchone()
    return _serialize_resource_row(refreshed)


def delete_resource(conn: sqlite3.Connection, resource_id: str) -> dict[str, Any]:
    row = conn.execute(
        "SELECT id, is_builtin FROM learning_resources WHERE id = ?", (resource_id,)
    ).fetchone()
    if row is None:
        raise LookupError(f"Learning resource {resource_id!r} not found.")
    if bool(row["is_builtin"]):
        raise PermissionError("Built-in resources cannot be deleted.")
    conn.execute("DELETE FROM learning_resources WHERE id = ?", (resource_id,))
    conn.commit()
    return {"deleted": True, "id": resource_id}
