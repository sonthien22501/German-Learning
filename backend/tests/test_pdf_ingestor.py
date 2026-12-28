from __future__ import annotations

from app.db import get_connection, init_db


def test_textbook_ledger_tables_exist(tmp_path):
    db_path = tmp_path / "test.db"
    init_db(db_path)
    conn = get_connection(db_path)
    tables = {
        row["name"]
        for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()
    }
    assert {"textbook_sources", "textbook_pages", "textbook_extractions"} <= tables
    conn.close()
