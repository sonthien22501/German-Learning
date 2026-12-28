from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from app.db import get_connection, init_db, seed_database
from app.main import app


def _make_client(tmp_path: Path, monkeypatch) -> tuple[TestClient, Path]:
    db_path = tmp_path / "immersion_test.db"
    monkeypatch.setenv("DEUTSCH_DB_PATH", str(db_path))
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    init_db(db_path)
    with get_connection(db_path) as conn:
        seed_database(conn)
    return TestClient(app), db_path


def test_immersion_tables_created(tmp_path: Path) -> None:
    db_path = tmp_path / "schema_test.db"
    init_db(db_path)
    with get_connection(db_path) as conn:
        tables = {
            r["name"]
            for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()
        }
    assert "watched_videos" in tables
    assert "immersion_vocab_hits" in tables


def test_record_immersion_cues_mines_nouns_across_videos_and_skips_non_nouns(
    tmp_path: Path, monkeypatch
) -> None:
    from app.services.immersion_service import get_immersion_digest, record_immersion_cues

    db_path = tmp_path / "miner.db"
    monkeypatch.setenv("DEUTSCH_DB_PATH", str(db_path))
    init_db(db_path)
    with get_connection(db_path) as conn:
        seed_database(conn)
        cues_v1 = [
            {
                "text_de": "Das Krankenhaus liegt neben der Bäckerei.",
                "text_en": "The hospital is next to the bakery.",
                "text_vi": "Bệnh viện nằm cạnh tiệm bánh.",
                "tokens": [
                    {"text": "Das", "is_noun": False, "lemma": "das", "article": None},
                    {
                        "text": "Krankenhaus",
                        "is_noun": True,
                        "lemma": "Krankenhaus",
                        "article": "das",
                        "plural": "Krankenhäuser",
                        "en": "hospital",
                        "vi": "bệnh viện",
                    },
                    {
                        "text": "Bäckerei",
                        "is_noun": True,
                        "lemma": "Bäckerei",
                        "article": "die",
                        "plural": "Bäckereien",
                        "en": "bakery",
                        "vi": "tiệm bánh",
                    },
                    {"text": "neben", "is_noun": False, "lemma": "neben", "article": None},
                ],
            }
        ]
        recorded_1 = record_immersion_cues(conn, "vid_1", "Morning Routine in Berlin", cues_v1)
        assert recorded_1 == 2

        # Second video repeats Krankenhaus (lowercase lemma variant should merge!)
        cues_v2 = [
            {
                "text_de": "Das Krankenhaus ist groß.",
                "text_en": "The hospital is big.",
                "text_vi": "Bệnh viện lớn.",
                "tokens": [
                    {
                        "text": "Krankenhaus",
                        "is_noun": True,
                        "lemma": "krankenhaus",
                        "article": "das",
                        "plural": "Krankenhäuser",
                        "en": "hospital",
                        "vi": "bệnh viện",
                    },
                ],
            }
        ]
        recorded_2 = record_immersion_cues(conn, "vid_2", "German City Vlog", cues_v2)
        assert recorded_2 == 1

        # Empty video_id is a no-op
        assert record_immersion_cues(conn, "   ", "Ignored", cues_v2) == 0

        digest = get_immersion_digest(conn, limit=10)
        assert digest["total_videos"] == 2
        assert digest["total_mined_words"] == 2
        assert digest["saved_count"] == 0
        # Krankenhaus appears in 2 distinct videos so ranks above Bäckerei (1 video)
        assert digest["words"][0]["lemma"].lower() == "krankenhaus"
        assert digest["words"][0]["hit_count"] == 2
        assert digest["words"][0]["distinct_videos"] == 2
        assert digest["words"][0]["example_de"] != ""
        assert digest["words"][1]["lemma"] == "Bäckerei"
        assert digest["words"][1]["distinct_videos"] == 1

        # Filtering by video_id returns only words seen in that video
        filtered = get_immersion_digest(conn, limit=10, video_id="vid_2")
        assert [w["lemma"].lower() for w in filtered["words"]] == ["krankenhaus"]


def test_subtitles_enrich_populates_digest_and_promote_is_idempotent(
    tmp_path: Path, monkeypatch
) -> None:
    client, db_path = _make_client(tmp_path, monkeypatch)
    with client:
        r_enrich = client.post(
            "/api/subtitles/enrich",
            json={
                "video_id": "yt_abc",
                "video_title": "Tag im Café",
                "cues": [
                    {
                        "index": 0,
                        "start_ms": 0,
                        "end_ms": 3000,
                        "text_de": "Das Krankenhaus liegt neben der Bäckerei.",
                    }
                ],
            },
        )
        assert r_enrich.status_code == 200

        r_digest = client.get("/api/immersion/digest?limit=20")
        assert r_digest.status_code == 200
        digest = r_digest.json()
        assert digest["total_videos"] == 1
        assert digest["videos"][0]["video_id"] == "yt_abc"
        assert digest["videos"][0]["title"] == "Tag im Café"
        lemmas = {w["lemma"] for w in digest["words"]}
        assert "Krankenhaus" in lemmas or "Bäckerei" in lemmas

        # Promote top words into vocab_items
        r_promote_1 = client.post(
            "/api/immersion/promote",
            json={"top_n": 2, "stage_code": "A1.1"},
        )
        assert r_promote_1.status_code == 200
        p1 = r_promote_1.json()
        assert p1["promoted_count"] >= 1
        assert p1["already_saved_count"] == 0
        assert len(p1["vocab_ids"]) >= 1

        # Repeating promotion is idempotent
        target_word = digest["words"][0]
        r_promote_2 = client.post(
            "/api/immersion/promote",
            json={
                "words": [{"lemma": target_word["lemma"], "article": target_word["article"]}],
                "stage_code": "A1.1",
            },
        )
        assert r_promote_2.status_code == 200
        p2 = r_promote_2.json()
        assert p2["promoted_count"] == 0
        assert p2["already_saved_count"] == 1

        # Digest now reflects saved_count > 0
        r_digest_after = client.get("/api/immersion/digest?limit=20")
        assert r_digest_after.status_code == 200
        assert r_digest_after.json()["saved_count"] >= 1

    with get_connection(db_path) as conn:
        yt_rows = conn.execute("SELECT id FROM vocab_items WHERE id LIKE 'yt_%'").fetchall()
        assert len(yt_rows) == p1["promoted_count"]


def test_exercises_next_youtube_source_targets_saved_yt_vocab_and_falls_back(
    tmp_path: Path, monkeypatch
) -> None:
    client, db_path = _make_client(tmp_path, monkeypatch)
    with client:
        # Fallback when no yt_* vocab exists yet (never 500)
        r_fallback = client.get("/api/exercises/next?stage=A1.1&source=youtube")
        assert r_fallback.status_code == 200
        assert r_fallback.json()["exercise_id"]

        # Save a custom YouTube noun not in standard A1.1 pool
        r_save = client.post(
            "/api/vocab/save",
            json={
                "lemma": "Fahrradhelm",
                "article": "der",
                "plural": "Fahrradhelme",
                "en": "bike helmet",
                "vi": "mũ bảo hiểm xe đạp",
                "example_de": "Der Fahrradhelm schützt meinen Kopf.",
                "example_en": "The bike helmet protects my head.",
                "example_vi": "Mũ bảo hiểm bảo vệ đầu tôi.",
                "stage_code": "A1.1",
            },
        )
        assert r_save.status_code == 200
        yt_id = r_save.json()["vocab_id"]
        assert yt_id.startswith("yt_")

        # Even if there is a pending remediation for another stage concept, source=youtube prioritizes yt_* vocab
        with get_connection(db_path) as conn:
            conn.execute(
                """
                INSERT INTO pending_remediation (concept_id, stage_code, failed_hash, created_at, resolved)
                VALUES ('a11_articles', 'A1.1', 'fake_hash', datetime('now'), 0)
                """
            )
            conn.commit()

        r_yt = client.get("/api/exercises/next?stage=A1.1&source=youtube&types=article_gender")
        assert r_yt.status_code == 200
        ex = r_yt.json()
        assert ex["vocab_id"] == yt_id
        assert "Fahrradhelm" in ex["prompt_de"]
