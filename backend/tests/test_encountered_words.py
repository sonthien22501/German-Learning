from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from app.db import get_connection, init_db, seed_database
from app.main import app


def _make_client(tmp_path: Path, monkeypatch) -> tuple[TestClient, Path]:
    db_path = tmp_path / "encounter_test.db"
    monkeypatch.setenv("DEUTSCH_DB_PATH", str(db_path))
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    init_db(db_path)
    with get_connection(db_path) as conn:
        seed_database(conn)
    return TestClient(app), db_path


def test_record_encounter_and_lookup_deduplicate_and_merge_sources(
    tmp_path: Path, monkeypatch
) -> None:
    client, db_path = _make_client(tmp_path, monkeypatch)
    with get_connection(db_path) as conn:
        row = conn.execute(
            "SELECT id, lemma, article, en, vi FROM vocab_items WHERE article IS NOT NULL AND trim(en) != '' LIMIT 1"
        ).fetchone()
        assert row is not None
        vocab_id = row["id"]
        lemma = row["lemma"]
        article = row["article"]
        vi = row["vi"]

    with client:
        # Record once via /api/vocab/encounter (learn)
        r1 = client.post(
            "/api/vocab/encounter",
            json={"vocab_ids": [vocab_id], "source": "learn"},
        )
        assert r1.status_code == 200
        assert r1.json()["recorded_count"] == 1

        # Record same word again via /api/lookup (lookup)
        r2 = client.post("/api/lookup", json={"word": lemma})
        assert r2.status_code == 200
        assert r2.json()["en"]

        # Record an ad-hoc word via /api/vocab/encounter with words payload
        r3 = client.post(
            "/api/vocab/encounter",
            json={
                "source": "learn",
                "words": [
                    {
                        "lemma": "Bäckerei",
                        "article": "die",
                        "plural": "die Bäckereien",
                        "pos": "noun",
                        "stage_code": "A1.2",
                        "en": "bakery",
                        "vi": "tiệm bánh",
                        "example_de": "Die Bäckerei ist um die Ecke.",
                    }
                ],
            },
        )
        assert r3.status_code == 200
        assert r3.json()["recorded_count"] == 1

        # Save word triggers source="saved"
        r4 = client.post(
            "/api/vocab/save",
            json={
                "lemma": "Bäckerei",
                "article": "die",
                "en": "bakery",
                "vi": "tiệm bánh",
                "stage_code": "A1.2",
            },
        )
        assert r4.status_code == 200

        # Query encountered list
        res = client.get("/api/vocab/encountered")
        assert res.status_code == 200
        data = res.json()
        assert data["total"] >= 2
        assert data["counts"]["all"] == data["total"]

        expected_key = f"{article.lower()}:{lemma}"
        matched = [item for item in data["items"] if item["word_key"] == expected_key]
        assert len(matched) == 1
        entry = matched[0]
        assert entry["seen_count"] == 2
        assert "learn" in entry["sources"]
        assert "lookup" in entry["sources"]
        assert entry["status"] == "seen"
        assert entry["attempts"] == 0

        # Filter lookup returns both words
        lookup_res = client.get("/api/vocab/encountered?filter=lookup")
        assert lookup_res.status_code == 200
        lookup_keys = {i["word_key"] for i in lookup_res.json()["items"]}
        assert expected_key in lookup_keys
        assert "die:Bäckerei" in lookup_keys

        # Vietnamese search matches
        vi_res = client.get(f"/api/vocab/encountered?search={vi}")
        assert vi_res.status_code == 200
        assert any(i["word_key"] == expected_key for i in vi_res.json()["items"])

        # German search matches Bäckerei
        de_res = client.get("/api/vocab/encountered?search=die%20Bäckerei")
        assert de_res.status_code == 200
        de_items = de_res.json()["items"]
        assert len(de_items) == 1
        assert de_items[0]["seen_count"] == 2
        assert "learn" in de_items[0]["sources"]
        assert "saved" in de_items[0]["sources"]


def test_merges_existing_mastery_immersion_and_lookup_cache_rows(
    tmp_path: Path, monkeypatch
) -> None:
    client, db_path = _make_client(tmp_path, monkeypatch)
    with get_connection(db_path) as conn:
        rows = conn.execute(
            "SELECT id, lemma, article, en, vi, stage_code FROM vocab_items WHERE article IS NOT NULL AND trim(en) != '' LIMIT 2"
        ).fetchall()
        mastered_row, learning_row = rows[0], rows[1]

        # Seed existing mastery rows before encountered_words was populated
        conn.execute(
            """
            INSERT INTO user_vocab_mastery (vocab_id, mastery_score, attempts, correct_count, last_reviewed_at)
            VALUES (?, 0.9, 5, 5, '2026-12-20T10:00:00+00:00')
            """,
            (mastered_row["id"],),
        )
        conn.execute(
            """
            INSERT INTO user_vocab_mastery (vocab_id, mastery_score, attempts, correct_count, last_reviewed_at)
            VALUES (?, 0.4, 4, 2, '2026-12-21T10:00:00+00:00')
            """,
            (learning_row["id"],),
        )
        # Seed existing YouTube immersion hit
        conn.execute(
            """
            INSERT INTO immersion_vocab_hits (
                lemma, article, plural, en, vi, example_de, example_en, example_vi,
                video_id, video_title, hit_count, distinct_videos, video_ids_json, last_seen_at
            ) VALUES (
                'Fernseher', 'der', 'die Fernseher', 'television', 'tivi',
                'Der Fernseher ist neu.', 'The TV is new.', 'Cái tivi mới.',
                'vid_99', 'Berlin Vlog', 3, 2, '["vid_99","vid_100"]', '2026-12-22T10:00:00+00:00'
            )
            """
        )
        # Seed existing word_lookup_cache row
        conn.execute(
            """
            INSERT INTO word_lookup_cache (
                word_key, word, lemma, pos, article, plural,
                en, vi, note_en, note_vi, source, updated_at
            ) VALUES (
                'Zukunft', 'Zukunft', 'Zukunft', 'noun', 'die', '',
                'future', 'tương lai', '', '', 'gemini', '2026-12-23T10:00:00+00:00'
            )
            """
        )
        conn.commit()

    with client:
        # All 4 should appear automatically without any POST /api/vocab/encounter
        res = client.get("/api/vocab/encountered")
        assert res.status_code == 200
        data = res.json()
        assert data["total"] == 4
        assert data["counts"] == {
            "all": 4,
            "weak": 2,  # learning_row (score 0.4) + Fernseher (seen 3x, 0 attempts)
            "mastered": 1,
            "media": 1,
            "lookup": 1,
        }
        # Sorted most recently seen first
        assert data["items"][0]["lemma"] == "Zukunft"
        assert data["items"][1]["lemma"] == "Fernseher"

        by_lemma = {i["lemma"]: i for i in data["items"]}
        assert by_lemma[mastered_row["lemma"]]["status"] == "mastered"
        assert by_lemma[learning_row["lemma"]]["status"] == "learning"
        assert by_lemma["Fernseher"]["status"] == "seen"
        assert "youtube" in by_lemma["Fernseher"]["sources"]
        assert by_lemma["Zukunft"]["status"] == "seen"
        assert "lookup" in by_lemma["Zukunft"]["sources"]

        # filter=weak returns learning_row and Fernseher
        weak_res = client.get("/api/vocab/encountered?filter=weak")
        assert weak_res.status_code == 200
        weak_lemmas = {i["lemma"] for i in weak_res.json()["items"]}
        assert weak_lemmas == {learning_row["lemma"], "Fernseher"}

        # filter=media returns only Fernseher
        media_res = client.get("/api/vocab/encountered?filter=media")
        assert media_res.status_code == 200
        assert [i["lemma"] for i in media_res.json()["items"]] == ["Fernseher"]

        # filter=learned returns both mastery rows
        learned_res = client.get("/api/vocab/encountered?filter=learned")
        assert learned_res.status_code == 200
        assert {i["lemma"] for i in learned_res.json()["items"]} == {
            mastered_row["lemma"],
            learning_row["lemma"],
        }

        # search=television (EN) and search=tương lai (VI)
        assert [
            i["lemma"]
            for i in client.get("/api/vocab/encountered?search=television").json()["items"]
        ] == ["Fernseher"]
        assert [
            i["lemma"]
            for i in client.get("/api/vocab/encountered?search=tương%20lai").json()["items"]
        ] == ["Zukunft"]

        # Habit quiz completion records source="habit"
        habit_res = client.post(
            "/api/habit/complete",
            json={"vocab_ids": [mastered_row["id"]], "correct_count": 1, "source": "habit"},
        )
        assert habit_res.status_code == 200
        updated = client.get(f"/api/vocab/encountered?search={mastered_row['lemma']}").json()[
            "items"
        ]
        assert any("habit" in i["sources"] for i in updated)
