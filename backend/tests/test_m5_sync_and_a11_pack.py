from __future__ import annotations

from datetime import datetime, timedelta, timezone
from pathlib import Path

from fastapi.testclient import TestClient

from app.db import get_connection, init_db, seed_database
from app.main import app


def _setup_client(tmp_path: Path, monkeypatch) -> tuple[TestClient, Path]:
    db_path = tmp_path / "test_m5j.db"
    init_db(db_path)
    with get_connection(db_path) as conn:
        seed_database(conn)
    monkeypatch.setenv("DEUTSCH_DB_PATH", str(db_path))
    return TestClient(app), db_path


def test_a11_core_pack_volume_quality_and_uniqueness(tmp_path: Path) -> None:
    db_path = tmp_path / "a11_pack.db"
    init_db(db_path)
    with get_connection(db_path) as conn:
        seed_database(conn)
        # Re-seed to confirm idempotency
        seed_database(conn)

        rows = conn.execute(
            "SELECT * FROM vocab_items WHERE stage_code = 'A1.1' ORDER BY lemma"
        ).fetchall()
        assert len(rows) >= 280, f"Expected >=280 A1.1 words, got {len(rows)}"

        seen_keys: set[tuple[str, str]] = set()
        for r in rows:
            lemma = (r["lemma"] or "").strip()
            article = (r["article"] or "").strip()
            key = (lemma.lower(), article.lower())
            assert key not in seen_keys, f"Duplicate A1.1 entry: {key}"
            seen_keys.add(key)

            for field in ("en", "vi", "example_de", "example_en", "example_vi"):
                val = (r[field] or "").strip()
                assert val, f"Empty {field} for {lemma}"
                assert "[DE]" not in val, f"[DE] placeholder in {field} for {lemma}"

            if r["pos"] == "noun":
                assert article in ("der", "die", "das"), (
                    f"Invalid article {article!r} for noun {lemma!r}"
                )
                plural = (r["plural"] or "").strip()
                if plural:
                    assert plural.startswith("die "), (
                        f"Plural must start with 'die ' for {lemma!r}, got {plural!r}"
                    )


def test_curriculum_syncs_learned_flag_and_orders_due_unlearned_learned(
    tmp_path: Path, monkeypatch
) -> None:
    client, db_path = _setup_client(tmp_path, monkeypatch)
    with client:
        r1 = client.get("/api/stages/A1.1/curriculum")
        assert r1.status_code == 200
        body1 = r1.json()
        assert body1["stage"]["learned_vocab_count"] == 0
        vocab1 = body1["vocab"]
        assert len(vocab1) >= 280
        assert vocab1[0]["learned"] is False
        assert "attempts" in vocab1[0]
        assert "mastery_score" in vocab1[0]

        first_id = vocab1[0]["id"]
        second_id = vocab1[1]["id"]
        third_id = vocab1[2]["id"]

        # Mark word #0 remembered via habit/complete
        done = client.post(
            "/api/habit/complete",
            json={"vocab_ids": [first_id], "correct_count": 1, "source": "learn"},
        )
        assert done.status_code == 200

        r2 = client.get("/api/stages/A1.1/curriculum")
        assert r2.status_code == 200
        body2 = r2.json()
        assert body2["stage"]["learned_vocab_count"] == 1
        vocab2 = body2["vocab"]
        # Learned word with future review date moves behind unlearned words
        assert vocab2[0]["id"] != first_id
        assert vocab2[0]["id"] == second_id
        assert vocab2[-1]["id"] == first_id
        assert vocab2[-1]["learned"] is True
        assert vocab2[-1]["attempts"] >= 1
        assert vocab2[-1]["mastery_score"] > 0

        # Force word #2 to be due for review right now -> must appear FIRST (SRS priority)
        past_iso = (datetime.now(timezone.utc) - timedelta(hours=2)).isoformat()
        with get_connection(db_path) as conn:
            conn.execute(
                """
                INSERT INTO user_vocab_mastery (
                    vocab_id, repetitions, interval_days, ease_factor,
                    mastery_score, attempts, correct_count, last_reviewed_at, next_review_at
                )
                VALUES (?, 1, 1.0, 2.5, 0.67, 1, 1, ?, ?)
                """,
                (third_id, past_iso, past_iso),
            )
            conn.commit()

        r3 = client.get("/api/stages/A1.1/curriculum")
        assert r3.status_code == 200
        body3 = r3.json()
        assert body3["stage"]["learned_vocab_count"] == 2
        vocab3 = body3["vocab"]
        # Order: due (#third_id) -> unlearned (#second_id, ...) -> future-learned (#first_id)
        assert vocab3[0]["id"] == third_id
        assert vocab3[0]["learned"] is True
        assert vocab3[1]["id"] == second_id
        assert vocab3[1]["learned"] is False
        assert vocab3[-1]["id"] == first_id
        assert vocab3[-1]["learned"] is True


def test_prefs_persist_write_rep_target(tmp_path: Path, monkeypatch) -> None:
    client, db_path = _setup_client(tmp_path, monkeypatch)
    with client:
        r_default = client.get("/api/prefs")
        assert r_default.status_code == 200
        assert r_default.json()["write_rep_target"] == 1

        r_put = client.put("/api/prefs", json={"write_rep_target": 5})
        assert r_put.status_code == 200
        assert r_put.json()["write_rep_target"] == 5

        # Unlimited (0) should also persist cleanly
        r_get = client.get("/api/prefs")
        assert r_get.status_code == 200
        assert r_get.json()["write_rep_target"] == 5

        r_zero = client.put("/api/prefs", json={"write_rep_target": 0})
        assert r_zero.status_code == 200
        assert r_zero.json()["write_rep_target"] == 0

    # Verify persistence across fresh DB connection
    with get_connection(db_path) as conn:
        row = conn.execute("SELECT value FROM user_prefs WHERE key = 'write_rep_target'").fetchone()
        assert row is not None
        assert row["value"] == "0"

    # Reject out-of-range value
    with client:
        r_bad = client.put("/api/prefs", json={"write_rep_target": -1})
        assert r_bad.status_code == 422
