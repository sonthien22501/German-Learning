from __future__ import annotations

import json
import sqlite3
from pathlib import Path

from app.a11_core_seed import seed_a11_core_pack
from app.knowledge_seed import seed_knowledge_and_resources
from app.seed_data import EXERCISE_TEMPLATES, GRAMMAR_CONCEPTS, STAGES, VOCAB_ITEMS
from app.survival_seed import seed_survival_pack

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS stages (
    code TEXT PRIMARY KEY,
    title_de TEXT NOT NULL,
    title_en TEXT NOT NULL,
    title_vi TEXT NOT NULL,
    order_index INTEGER NOT NULL UNIQUE,
    unlocked INTEGER NOT NULL DEFAULT 0,
    mastered INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS grammar_concepts (
    id TEXT PRIMARY KEY,
    stage_code TEXT NOT NULL REFERENCES stages(code) ON DELETE CASCADE,
    title_de TEXT NOT NULL,
    title_en TEXT NOT NULL,
    title_vi TEXT NOT NULL,
    explanation_en TEXT NOT NULL,
    explanation_vi TEXT NOT NULL,
    formula TEXT NOT NULL DEFAULT '',
    examples_json TEXT NOT NULL DEFAULT '[]',
    order_index INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS vocab_items (
    id TEXT PRIMARY KEY,
    stage_code TEXT NOT NULL REFERENCES stages(code) ON DELETE CASCADE,
    lemma TEXT NOT NULL,
    article TEXT,
    plural TEXT NOT NULL DEFAULT '',
    pos TEXT NOT NULL DEFAULT 'noun',
    en TEXT NOT NULL,
    vi TEXT NOT NULL,
    example_de TEXT NOT NULL,
    example_en TEXT NOT NULL,
    example_vi TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS exercise_templates (
    id TEXT PRIMARY KEY,
    stage_code TEXT NOT NULL REFERENCES stages(code) ON DELETE CASCADE,
    concept_id TEXT NOT NULL REFERENCES grammar_concepts(id) ON DELETE CASCADE,
    vocab_id TEXT REFERENCES vocab_items(id) ON DELETE SET NULL,
    exercise_type TEXT NOT NULL,
    prompt_de TEXT NOT NULL,
    prompt_en TEXT NOT NULL,
    prompt_vi TEXT NOT NULL,
    expected_answer TEXT NOT NULL,
    expected_hint TEXT NOT NULL DEFAULT '',
    options_json TEXT NOT NULL DEFAULT '[]'
);

CREATE TABLE IF NOT EXISTS user_concept_mastery (
    concept_id TEXT PRIMARY KEY REFERENCES grammar_concepts(id) ON DELETE CASCADE,
    repetitions INTEGER NOT NULL DEFAULT 0,
    interval_days REAL NOT NULL DEFAULT 1.0,
    ease_factor REAL NOT NULL DEFAULT 2.5,
    mastery_score REAL NOT NULL DEFAULT 0.0,
    attempts INTEGER NOT NULL DEFAULT 0,
    correct_count INTEGER NOT NULL DEFAULT 0,
    last_reviewed_at TEXT,
    next_review_at TEXT
);

CREATE TABLE IF NOT EXISTS user_vocab_mastery (
    vocab_id TEXT PRIMARY KEY REFERENCES vocab_items(id) ON DELETE CASCADE,
    repetitions INTEGER NOT NULL DEFAULT 0,
    interval_days REAL NOT NULL DEFAULT 1.0,
    ease_factor REAL NOT NULL DEFAULT 2.5,
    mastery_score REAL NOT NULL DEFAULT 0.0,
    attempts INTEGER NOT NULL DEFAULT 0,
    correct_count INTEGER NOT NULL DEFAULT 0,
    last_reviewed_at TEXT,
    next_review_at TEXT
);

CREATE TABLE IF NOT EXISTS exercise_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    exercise_id TEXT NOT NULL,
    question_hash TEXT NOT NULL,
    stage_code TEXT NOT NULL,
    concept_id TEXT,
    vocab_id TEXT,
    exercise_type TEXT NOT NULL,
    prompt_de TEXT NOT NULL,
    expected_answer TEXT NOT NULL,
    user_answer TEXT,
    correct INTEGER,
    shown_at TEXT NOT NULL,
    answered_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_history_hash ON exercise_history(question_hash);
CREATE INDEX IF NOT EXISTS idx_history_concept ON exercise_history(concept_id);
CREATE INDEX IF NOT EXISTS idx_history_stage ON exercise_history(stage_code);

CREATE TABLE IF NOT EXISTS pending_remediation (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    concept_id TEXT NOT NULL REFERENCES grammar_concepts(id) ON DELETE CASCADE,
    stage_code TEXT NOT NULL,
    failed_hash TEXT NOT NULL,
    created_at TEXT NOT NULL,
    resolved INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_remediation_open ON pending_remediation(resolved, stage_code);

CREATE TABLE IF NOT EXISTS exam_attempts (
    exam_id TEXT PRIMARY KEY,
    stage_code TEXT NOT NULL REFERENCES stages(code) ON DELETE CASCADE,
    mode TEXT NOT NULL,
    pass_threshold REAL NOT NULL,
    questions_json TEXT NOT NULL,
    answers_json TEXT,
    results_json TEXT,
    score_pct REAL,
    passed INTEGER,
    unlocked_next_stage TEXT,
    created_at TEXT NOT NULL,
    submitted_at TEXT
);

CREATE TABLE IF NOT EXISTS daemon_state (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    ticker_index INTEGER NOT NULL DEFAULT 0,
    snoozed_until TEXT,
    words_completed_since_snooze INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS subtitle_cache (
    text_hash TEXT PRIMARY KEY,
    text_de TEXT NOT NULL,
    text_en TEXT NOT NULL DEFAULT '',
    text_vi TEXT NOT NULL DEFAULT '',
    source TEXT NOT NULL DEFAULT 'offline_gloss',
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS word_lookup_cache (
    word_key TEXT PRIMARY KEY,
    word TEXT NOT NULL,
    lemma TEXT NOT NULL,
    pos TEXT NOT NULL DEFAULT '',
    article TEXT NOT NULL DEFAULT '',
    plural TEXT NOT NULL DEFAULT '',
    en TEXT NOT NULL DEFAULT '',
    vi TEXT NOT NULL DEFAULT '',
    note_en TEXT NOT NULL DEFAULT '',
    note_vi TEXT NOT NULL DEFAULT '',
    source TEXT NOT NULL DEFAULT 'local',
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS watched_videos (
    video_id TEXT PRIMARY KEY,
    title TEXT NOT NULL DEFAULT '',
    cue_count INTEGER NOT NULL DEFAULT 0,
    first_watched_at TEXT NOT NULL,
    last_watched_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS immersion_vocab_hits (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    lemma TEXT NOT NULL,
    article TEXT NOT NULL DEFAULT '',
    plural TEXT NOT NULL DEFAULT '',
    en TEXT NOT NULL DEFAULT '',
    vi TEXT NOT NULL DEFAULT '',
    example_de TEXT NOT NULL DEFAULT '',
    example_en TEXT NOT NULL DEFAULT '',
    example_vi TEXT NOT NULL DEFAULT '',
    video_id TEXT NOT NULL DEFAULT '',
    video_title TEXT NOT NULL DEFAULT '',
    hit_count INTEGER NOT NULL DEFAULT 1,
    distinct_videos INTEGER NOT NULL DEFAULT 1,
    video_ids_json TEXT NOT NULL DEFAULT '[]',
    last_seen_at TEXT NOT NULL,
    UNIQUE(lemma, article)
);

CREATE TABLE IF NOT EXISTS textbook_sources (
    id TEXT PRIMARY KEY,
    filename TEXT NOT NULL UNIQUE,
    file_path TEXT NOT NULL,
    file_sha256 TEXT NOT NULL DEFAULT '',
    default_stage_code TEXT NOT NULL REFERENCES stages(code),
    book_kind TEXT NOT NULL DEFAULT 'coursebook',
    total_pages INTEGER NOT NULL DEFAULT 0,
    registered_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS textbook_pages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    book_id TEXT NOT NULL REFERENCES textbook_sources(id) ON DELETE CASCADE,
    page_number INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    extraction_method TEXT NOT NULL DEFAULT '',
    detected_stage_code TEXT NOT NULL DEFAULT '',
    chapter_label TEXT NOT NULL DEFAULT '',
    raw_text TEXT NOT NULL DEFAULT '',
    page_hash TEXT NOT NULL DEFAULT '',
    concepts_count INTEGER NOT NULL DEFAULT 0,
    vocab_count INTEGER NOT NULL DEFAULT 0,
    exercises_count INTEGER NOT NULL DEFAULT 0,
    error_message TEXT NOT NULL DEFAULT '',
    processed_at TEXT,
    UNIQUE(book_id, page_number)
);

CREATE INDEX IF NOT EXISTS idx_textbook_pages_book_status
    ON textbook_pages(book_id, status);

CREATE TABLE IF NOT EXISTS textbook_extractions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    book_id TEXT NOT NULL REFERENCES textbook_sources(id) ON DELETE CASCADE,
    page_number INTEGER NOT NULL,
    item_type TEXT NOT NULL,
    item_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE(book_id, page_number, item_type, item_id)
);

CREATE INDEX IF NOT EXISTS idx_textbook_extractions_book_page
    ON textbook_extractions(book_id, page_number);

CREATE TABLE IF NOT EXISTS knowledge_items (
    id TEXT PRIMARY KEY,
    category TEXT NOT NULL,
    stage_code TEXT NOT NULL DEFAULT 'ALL',
    title_en TEXT NOT NULL,
    title_vi TEXT NOT NULL DEFAULT '',
    body_en TEXT NOT NULL,
    body_vi TEXT NOT NULL DEFAULT '',
    example_de TEXT NOT NULL DEFAULT '',
    example_en TEXT NOT NULL DEFAULT '',
    example_vi TEXT NOT NULL DEFAULT '',
    tags_json TEXT NOT NULL DEFAULT '[]',
    is_builtin INTEGER NOT NULL DEFAULT 0,
    is_pinned INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS learning_resources (
    id TEXT PRIMARY KEY,
    category TEXT NOT NULL,
    level_range TEXT NOT NULL DEFAULT 'A1-B2',
    title TEXT NOT NULL,
    url TEXT NOT NULL,
    description_en TEXT NOT NULL,
    description_vi TEXT NOT NULL DEFAULT '',
    how_to_use_en TEXT NOT NULL DEFAULT '',
    how_to_use_vi TEXT NOT NULL DEFAULT '',
    is_free INTEGER NOT NULL DEFAULT 1,
    is_builtin INTEGER NOT NULL DEFAULT 0,
    is_bookmarked INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS encountered_words (
    word_key TEXT PRIMARY KEY,
    vocab_id TEXT,
    lemma TEXT NOT NULL,
    article TEXT NOT NULL DEFAULT '',
    plural TEXT NOT NULL DEFAULT '',
    pos TEXT NOT NULL DEFAULT '',
    stage_code TEXT NOT NULL DEFAULT 'A1.1',
    en TEXT NOT NULL DEFAULT '',
    vi TEXT NOT NULL DEFAULT '',
    example_de TEXT NOT NULL DEFAULT '',
    example_en TEXT NOT NULL DEFAULT '',
    example_vi TEXT NOT NULL DEFAULT '',
    sources_json TEXT NOT NULL DEFAULT '[]',
    seen_count INTEGER NOT NULL DEFAULT 1,
    first_seen_at TEXT NOT NULL,
    last_seen_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS user_prefs (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
"""


def get_connection(db_path: str | Path) -> sqlite3.Connection:
    path = Path(db_path)
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(path), check_same_thread=False, timeout=5.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA busy_timeout = 5000;")
    conn.execute("PRAGMA foreign_keys=ON")
    return conn


def init_db(db_path: str | Path) -> None:
    conn = get_connection(db_path)
    try:
        conn.execute("PRAGMA journal_mode=WAL")
        conn.executescript(SCHEMA_SQL)
        conn.execute(
            """
            INSERT OR IGNORE INTO daemon_state (id, ticker_index, snoozed_until, words_completed_since_snooze, updated_at)
            VALUES (1, 0, NULL, 0, datetime('now'))
            """
        )
        conn.commit()
    finally:
        conn.close()


def seed_database(conn: sqlite3.Connection) -> None:
    conn.execute(
        "DELETE FROM exercise_templates WHERE id LIKE 'tb_%' AND (prompt_en LIKE '%[DE]%' OR prompt_vi LIKE '%[DE]%' OR concept_id LIKE 'tb_%')"
    )
    conn.execute(
        "DELETE FROM grammar_concepts WHERE id LIKE 'tb_%' AND (explanation_en = explanation_vi OR length(trim(explanation_en)) < 25 OR title_de LIKE '%ÜBUNGEN%' OR title_de LIKE '%0))%')"
    )
    conn.execute(
        "DELETE FROM user_vocab_mastery WHERE vocab_id IN (SELECT id FROM vocab_items WHERE id LIKE 'tb_v_%' AND (en LIKE '[DE]%' OR vi LIKE '[DE]%'))"
    )
    conn.execute(
        "DELETE FROM vocab_items WHERE id LIKE 'tb_v_%' AND (en LIKE '[DE]%' OR vi LIKE '[DE]%')"
    )
    orphaned_pages = conn.execute(
        """
        SELECT DISTINCT book_id, page_number
        FROM textbook_extractions
        WHERE (item_type = 'concept' AND item_id NOT IN (SELECT id FROM grammar_concepts))
           OR (item_type = 'vocab' AND item_id NOT IN (SELECT id FROM vocab_items))
           OR (item_type = 'exercise' AND item_id NOT IN (SELECT id FROM exercise_templates))
        """
    ).fetchall()
    if orphaned_pages:
        conn.execute(
            """
            DELETE FROM textbook_extractions
            WHERE (item_type = 'concept' AND item_id NOT IN (SELECT id FROM grammar_concepts))
               OR (item_type = 'vocab' AND item_id NOT IN (SELECT id FROM vocab_items))
               OR (item_type = 'exercise' AND item_id NOT IN (SELECT id FROM exercise_templates))
            """
        )
        for row in orphaned_pages:
            book_id = row["book_id"]
            page_number = row["page_number"]
            counts = conn.execute(
                """
                SELECT
                    SUM(CASE WHEN item_type = 'concept' THEN 1 ELSE 0 END) AS c_cnt,
                    SUM(CASE WHEN item_type = 'vocab' THEN 1 ELSE 0 END) AS v_cnt,
                    SUM(CASE WHEN item_type = 'exercise' THEN 1 ELSE 0 END) AS e_cnt
                FROM textbook_extractions
                WHERE book_id = ? AND page_number = ?
                """,
                (book_id, page_number),
            ).fetchone()
            c_cnt = int(counts["c_cnt"] or 0) if counts else 0
            v_cnt = int(counts["v_cnt"] or 0) if counts else 0
            e_cnt = int(counts["e_cnt"] or 0) if counts else 0
            next_status = "pending" if (c_cnt + v_cnt + e_cnt) == 0 else None
            if next_status == "pending":
                conn.execute(
                    """
                    UPDATE textbook_pages
                    SET status = 'pending',
                        concepts_count = 0,
                        vocab_count = 0,
                        exercises_count = 0
                    WHERE book_id = ? AND page_number = ? AND status = 'extracted'
                    """,
                    (book_id, page_number),
                )
            else:
                conn.execute(
                    """
                    UPDATE textbook_pages
                    SET concepts_count = ?,
                        vocab_count = ?,
                        exercises_count = ?
                    WHERE book_id = ? AND page_number = ?
                    """,
                    (c_cnt, v_cnt, e_cnt, book_id, page_number),
                )
    conn.executemany(
        """
        INSERT OR IGNORE INTO stages (code, title_de, title_en, title_vi, order_index, unlocked, mastered)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        [
            (
                s["code"],
                s["title_de"],
                s["title_en"],
                s["title_vi"],
                s["order_index"],
                1 if s["order_index"] == 1 else 0,
                0,
            )
            for s in STAGES
        ],
    )

    conn.executemany(
        """
        INSERT OR IGNORE INTO grammar_concepts (
            id, stage_code, title_de, title_en, title_vi,
            explanation_en, explanation_vi, formula, examples_json, order_index
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        [
            (
                c["id"],
                c["stage_code"],
                c["title_de"],
                c["title_en"],
                c["title_vi"],
                c["explanation_en"],
                c["explanation_vi"],
                c.get("formula", ""),
                json.dumps(c.get("examples", []), ensure_ascii=False),
                c.get("order_index", 0),
            )
            for c in GRAMMAR_CONCEPTS
        ],
    )

    conn.executemany(
        """
        INSERT OR IGNORE INTO vocab_items (
            id, stage_code, lemma, article, plural, pos,
            en, vi, example_de, example_en, example_vi
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        [
            (
                v["id"],
                v["stage_code"],
                v["lemma"],
                v.get("article"),
                v.get("plural", ""),
                v.get("pos", "noun"),
                v["en"],
                v["vi"],
                v["example_de"],
                v["example_en"],
                v["example_vi"],
            )
            for v in VOCAB_ITEMS
        ],
    )

    conn.executemany(
        """
        INSERT OR IGNORE INTO exercise_templates (
            id, stage_code, concept_id, vocab_id, exercise_type,
            prompt_de, prompt_en, prompt_vi, expected_answer, expected_hint, options_json
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        [
            (
                t["id"],
                t["stage_code"],
                t["concept_id"],
                t.get("vocab_id"),
                t["exercise_type"],
                t["prompt_de"],
                t["prompt_en"],
                t["prompt_vi"],
                t["expected_answer"],
                t.get("expected_hint", ""),
                json.dumps(t.get("options", []), ensure_ascii=False),
            )
            for t in EXERCISE_TEMPLATES
        ],
    )

    conn.execute(
        """
        INSERT OR IGNORE INTO daemon_state (id, ticker_index, snoozed_until, words_completed_since_snooze, updated_at)
        VALUES (1, 0, NULL, 0, datetime('now'))
        """
    )
    seed_knowledge_and_resources(conn)
    seed_survival_pack(conn)
    seed_a11_core_pack(conn)
    conn.commit()
