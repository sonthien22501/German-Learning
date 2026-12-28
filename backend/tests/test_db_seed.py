from pathlib import Path

from app.db import get_connection, init_db, seed_database

EXPECTED_STAGES = ["A1.1", "A1.2", "A2.1", "A2.2", "B1.1", "B1.2", "B2.1", "B2.2"]
EXPECTED_TABLES = {
    "stages",
    "grammar_concepts",
    "vocab_items",
    "exercise_templates",
    "user_concept_mastery",
    "user_vocab_mastery",
    "exercise_history",
    "pending_remediation",
    "exam_attempts",
    "daemon_state",
}


def test_init_and_seed_schema_and_counts(tmp_path: Path) -> None:
    db_path = tmp_path / "test_deutsch.db"
    init_db(db_path)

    with get_connection(db_path) as conn:
        tables = {
            row["name"]
            for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()
        }
        assert EXPECTED_TABLES.issubset(tables)

        fk_on = conn.execute("PRAGMA foreign_keys").fetchone()[0]
        assert fk_on == 1

        seed_database(conn)

        stages = conn.execute("SELECT * FROM stages ORDER BY order_index").fetchall()
        assert [row["code"] for row in stages] == EXPECTED_STAGES
        assert stages[0]["unlocked"] == 1
        assert all(row["unlocked"] == 0 for row in stages[1:])

        concepts = conn.execute("SELECT * FROM grammar_concepts").fetchall()
        assert len(concepts) >= 32
        per_stage: dict[str, int] = {}
        for c in concepts:
            per_stage[c["stage_code"]] = per_stage.get(c["stage_code"], 0) + 1
            for field in ("title_de", "title_en", "title_vi", "explanation_en", "explanation_vi"):
                assert c[field] and c[field].strip(), f"Empty {field} in concept {c['id']}"
        for code in EXPECTED_STAGES:
            assert per_stage.get(code, 0) >= 4, f"Stage {code} has fewer than 4 concepts"

        vocab = conn.execute("SELECT * FROM vocab_items").fetchall()
        assert len(vocab) >= 80
        lemmas = {v["lemma"] for v in vocab}
        for required_word in (
            "Tür",
            "Aufzug",
            "Schlüssel",
            "Zug",
            "Bewerbung",
            "Lebenslauf",
            "Vertrag",
            "Bahnhof",
            "Arbeit",
            "Termin",
        ):
            assert required_word in lemmas, f"Missing required vocab lemma: {required_word}"

        for v in vocab:
            if v["pos"] == "noun":
                assert v["article"] in ("der", "die", "das"), f"Bad article for {v['lemma']}"
            for field in ("en", "vi", "example_de", "example_en", "example_vi"):
                assert v[field] and v[field].strip(), f"Empty {field} in vocab {v['lemma']}"

        templates = conn.execute("SELECT * FROM exercise_templates").fetchall()
        assert len(templates) >= 96
        per_concept: dict[str, int] = {}
        for t in templates:
            per_concept[t["concept_id"]] = per_concept.get(t["concept_id"], 0) + 1
        for c in concepts:
            assert per_concept.get(c["id"], 0) >= 3, f"Concept {c['id']} has <3 templates"


def test_seed_database_is_idempotent(tmp_path: Path) -> None:
    db_path = tmp_path / "idempotent.db"
    init_db(db_path)

    with get_connection(db_path) as conn:
        seed_database(conn)
        counts_1 = (
            conn.execute("SELECT COUNT(*) FROM stages").fetchone()[0],
            conn.execute("SELECT COUNT(*) FROM grammar_concepts").fetchone()[0],
            conn.execute("SELECT COUNT(*) FROM vocab_items").fetchone()[0],
            conn.execute("SELECT COUNT(*) FROM exercise_templates").fetchone()[0],
        )

        # Modify stage state to verify re-seeding doesn't wipe progress
        conn.execute("UPDATE stages SET mastered = 1 WHERE code = 'A1.1'")
        conn.commit()

        seed_database(conn)
        counts_2 = (
            conn.execute("SELECT COUNT(*) FROM stages").fetchone()[0],
            conn.execute("SELECT COUNT(*) FROM grammar_concepts").fetchone()[0],
            conn.execute("SELECT COUNT(*) FROM vocab_items").fetchone()[0],
            conn.execute("SELECT COUNT(*) FROM exercise_templates").fetchone()[0],
        )
        assert counts_1 == counts_2
        mastered = conn.execute("SELECT mastered FROM stages WHERE code = 'A1.1'").fetchone()[0]
        assert mastered == 1
