from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from app.db import get_connection, init_db, seed_database
from app.main import app
from app.services.exam_service import start_exam
from app.services.exercise_engine import get_next_exercise, submit_exercise
from app.services.habit_service import complete_habit_quiz
from app.services.immersion_service import promote_immersion_words, record_immersion_cues
from app.services.knowledge_service import list_resources
from app.services.pronunciation import MAX_TTS_CHARS, synthesize_german_tts


def _make_client(tmp_path: Path, monkeypatch) -> tuple[TestClient, Path]:
    db_path = tmp_path / "m6_ux.db"
    monkeypatch.setenv("DEUTSCH_DB_PATH", str(db_path))
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    return TestClient(app), db_path


def _setup_db(tmp_path: Path, name: str = "m6_direct.db") -> Path:
    db_path = tmp_path / name
    init_db(db_path)
    with get_connection(db_path) as conn:
        seed_database(conn)
    return db_path


def test_daemon_ticker_does_not_flood_encountered_words(tmp_path: Path, monkeypatch) -> None:
    client, db_path = _make_client(tmp_path, monkeypatch)
    with client:
        for _ in range(5):
            r = client.get("/api/daemon/ticker")
            assert r.status_code == 200

        with get_connection(db_path) as conn:
            cnt = conn.execute(
                "SELECT COUNT(*) FROM encountered_words WHERE sources_json LIKE '%ticker%'"
            ).fetchone()[0]
            total = conn.execute("SELECT COUNT(*) FROM encountered_words").fetchone()[0]
        assert cnt == 0
        assert total == 0


def test_complete_habit_quiz_preserves_source(tmp_path: Path) -> None:
    db_path = _setup_db(tmp_path, "habit_src.db")
    with get_connection(db_path) as conn:
        vocab_row = conn.execute("SELECT id FROM vocab_items LIMIT 1").fetchone()
        assert vocab_row is not None
        vid = vocab_row["id"]

        res = complete_habit_quiz(
            conn,
            vocab_ids=[vid],
            correct_count=1,
            source="youtube.com",
        )
        assert res["source"] == "youtube.com"
        row = conn.execute(
            "SELECT sources_json FROM encountered_words WHERE vocab_id = ?", (vid,)
        ).fetchone()
        assert row is not None
        assert "youtube.com" in row["sources_json"]
        assert '"habit"' not in row["sources_json"]


def test_start_exam_excludes_speaking_repeat(tmp_path: Path) -> None:
    db_path = _setup_db(tmp_path, "exam_no_speak.db")
    with get_connection(db_path) as conn:
        # Insert several speaking_repeat templates for A1.1 to ensure filter is exercised
        for i in range(10):
            conn.execute(
                """
                INSERT OR REPLACE INTO exercise_templates (
                    id, stage_code, concept_id, vocab_id, exercise_type,
                    prompt_de, prompt_en, prompt_vi, expected_answer, expected_hint, options_json
                )
                VALUES (?, 'A1.1', 'a11_articles', NULL, 'speaking_repeat',
                        ?, ?, ?, ?, '', '[]')
                """,
                (
                    f"spk_test_{i}",
                    f"Hallo Welt Nummer {i}.",
                    f"Say aloud: 'Hello world number {i}'",
                    f"Đọc to: 'Xin chào thế giới số {i}'",
                    f"Hallo Welt Nummer {i}.",
                ),
            )
        conn.commit()

        for mode in ("revision", "mock_exam", "limit_test"):
            for _ in range(5):
                exam = start_exam(conn, stage="A1.1", mode=mode)
                types = {q["exercise_type"] for q in exam["questions"]}
                assert "speaking_repeat" not in types


def test_max_tts_chars_accepts_400_char_german_letter(monkeypatch) -> None:
    assert MAX_TTS_CHARS >= 1200

    letter = (
        "Sehr geehrte Damen und Herren, hiermit bestätige ich den Eingang Ihres Schreibens "
        "vom vergangenen Montag bezüglich meines Antrags auf Verlängerung der Aufenthaltserlaubnis. "
        "Die angeforderten Unterlagen, einschließlich des aktuellen Arbeitsvertrags und der "
        "Meldebescheinigung, habe ich dieser Nachricht als PDF-Dateien beigefügt. Bitte teilen "
        "Sie mir mit, ob noch weitere Nachweise benötigt werden. Mit freundlichen Grüßen."
    )
    assert len(letter) > 350

    monkeypatch.setattr(
        "app.services.pronunciation._synthesize_cached", lambda _t, _w, _lang: b"RIFFwav"
    )
    wav = synthesize_german_tts(letter)
    assert wav == b"RIFFwav"


def test_list_resources_cefr_level_range_overlap(tmp_path: Path) -> None:
    db_path = _setup_db(tmp_path, "resources_cefr.db")
    with get_connection(db_path) as conn:
        conn.execute("DELETE FROM learning_resources")
        samples = [
            ("r_a1_a2", "A1-A2"),
            ("r_a1_b2", "A1-B2"),
            ("r_a1_c2", "A1-C2"),
            ("r_a2_b1", "A2-B1"),
            ("r_b1_only", "B1"),
            ("r_b2_c1", "B2-C1"),
        ]
        for rid, rng in samples:
            conn.execute(
                """
                INSERT INTO learning_resources (
                    id, category, level_range, title, url,
                    description_en, is_free, is_builtin, is_bookmarked, created_at
                )
                VALUES (?, 'apps', ?, ?, 'https://example.com', 'desc', 1, 0, 0, datetime('now'))
                """,
                (rid, rng, rid),
            )
        conn.commit()

        b1 = list_resources(conn, level="B1")
        b1_ids = {r["id"] for r in b1["resources"]}
        assert b1_ids == {"r_a1_b2", "r_a1_c2", "r_a2_b1", "r_b1_only"}

        a2 = list_resources(conn, level="A2")
        a2_ids = {r["id"] for r in a2["resources"]}
        assert a2_ids == {"r_a1_a2", "r_a1_b2", "r_a1_c2", "r_a2_b1"}


def test_dynamic_vocab_exercise_uses_article_concept_and_honors_vocab_ids(tmp_path: Path) -> None:
    db_path = _setup_db(tmp_path, "dyn_vocab.db")
    with get_connection(db_path) as conn:
        # Pick an existing curriculum noun (not starting with yt_)
        noun = conn.execute(
            "SELECT id, lemma FROM vocab_items WHERE stage_code = 'A1.1' AND pos = 'noun' AND article IN ('der','die','das') LIMIT 1"
        ).fetchone()
        assert noun is not None

        # Also add a yt_ word so we verify explicit vocab_ids beats source="youtube"
        conn.execute(
            """
            INSERT OR REPLACE INTO vocab_items (
                id, stage_code, lemma, article, plural, pos, en, vi,
                example_de, example_en, example_vi
            )
            VALUES ('yt_other_word', 'A1.1', 'Regenschirm', 'der', 'die Regenschirme',
                    'noun', 'umbrella', 'cái ô', 'Der Regenschirm ist groß.',
                    'The umbrella is big.', 'Cái ô thì to.')
            """
        )
        conn.commit()

        # Also add a distracting W-Questions concept with order_index 0 on A1.1 to prove
        # we pick the article/noun concept rather than random/arbitrary first row
        conn.execute(
            """
            INSERT OR REPLACE INTO grammar_concepts (
                id, stage_code, title_de, title_en, title_vi,
                explanation_en, explanation_vi, formula, examples_json, order_index
            )
            VALUES ('a11_w_questions_test', 'A1.1', 'W-Fragen', 'W-Questions', 'Câu hỏi W',
                    'Question words.', 'Từ để hỏi.', '', '[]', -10)
            """
        )
        conn.commit()

        for _ in range(10):
            ex = get_next_exercise(
                conn,
                stage="A1.1",
                types=["article_gender"],
                source="youtube",
                vocab_ids=[noun["id"]],
            )
            assert ex["vocab_id"] == noun["id"]
            assert ex["concept_id"] == "a11_articles"
            assert "W-Questions" not in ex["grammar_rule"]["title_en"]


def test_submit_exercise_is_idempotent_on_duplicate_submit(tmp_path: Path) -> None:
    db_path = _setup_db(tmp_path, "submit_idem.db")
    with get_connection(db_path) as conn:
        ex = get_next_exercise(conn, stage="A1.1", types=["article_gender"])
        expected = conn.execute(
            "SELECT expected_answer FROM exercise_history WHERE exercise_id = ?",
            (ex["exercise_id"],),
        ).fetchone()["expected_answer"]

        payload = {
            "exercise_id": ex["exercise_id"],
            "question_hash": ex["question_hash"],
            "concept_id": ex["concept_id"],
            "vocab_id": ex.get("vocab_id"),
            "answer": expected,
        }
        first = submit_exercise(conn, payload)
        second = submit_exercise(conn, payload)

        assert first["correct"] is True
        assert second["correct"] is True
        assert second["expected_answer"] == expected
        assert second["variant_queued"] is False

        snooze_cnt = conn.execute(
            "SELECT words_completed_since_snooze FROM daemon_state WHERE id = 1"
        ).fetchone()[0]
        assert snooze_cnt == 1

        c_attempts = conn.execute(
            "SELECT attempts, correct_count FROM user_concept_mastery WHERE concept_id = ?",
            (ex["concept_id"],),
        ).fetchone()
        assert c_attempts["attempts"] == 1
        assert c_attempts["correct_count"] == 1

        if ex.get("vocab_id"):
            v_attempts = conn.execute(
                "SELECT attempts, correct_count FROM user_vocab_mastery WHERE vocab_id = ?",
                (ex["vocab_id"],),
            ).fetchone()
            assert v_attempts["attempts"] == 1
            assert v_attempts["correct_count"] == 1


def test_seed_database_resets_orphaned_textbook_page_status(tmp_path: Path) -> None:
    db_path = _setup_db(tmp_path, "tb_reset.db")
    with get_connection(db_path) as conn:
        conn.execute(
            """
            INSERT INTO textbook_sources (
                id, filename, file_path, default_stage_code, book_kind, total_pages,
                registered_at, updated_at
            )
            VALUES ('book_1', 'test.pdf', '/tmp/test.pdf', 'A1.1', 'coursebook', 2,
                    datetime('now'), datetime('now'))
            """
        )
        # Page 1: only broken tb_v_ vocab item -> should be deleted and page reset to pending
        conn.execute(
            """
            INSERT INTO vocab_items (
                id, stage_code, lemma, article, plural, pos, en, vi,
                example_de, example_en, example_vi
            )
            VALUES ('tb_v_broken', 'A1.1', 'Testwort', 'der', '', 'noun',
                    '[DE] Testwort', '[DE] Testwort', 'Testwort.', '[DE] Testwort', '[DE] Testwort')
            """
        )
        conn.execute(
            """
            INSERT INTO textbook_pages (
                book_id, page_number, status, concepts_count, vocab_count, exercises_count
            )
            VALUES ('book_1', 1, 'extracted', 0, 1, 0)
            """
        )
        conn.execute(
            """
            INSERT INTO textbook_extractions (book_id, page_number, item_type, item_id, created_at)
            VALUES ('book_1', 1, 'vocab', 'tb_v_broken', datetime('now'))
            """
        )

        # Page 2: valid tb_v_ item -> should remain extracted with vocab_count=1
        conn.execute(
            """
            INSERT INTO vocab_items (
                id, stage_code, lemma, article, plural, pos, en, vi,
                example_de, example_en, example_vi
            )
            VALUES ('tb_v_valid', 'A1.1', 'Guteswort', 'das', '', 'noun',
                    'good word', 'từ hay', 'Das gute Wort.', 'The good word.', 'Từ hay.')
            """
        )
        conn.execute(
            """
            INSERT INTO textbook_pages (
                book_id, page_number, status, concepts_count, vocab_count, exercises_count
            )
            VALUES ('book_1', 2, 'extracted', 0, 1, 0)
            """
        )
        conn.execute(
            """
            INSERT INTO textbook_extractions (book_id, page_number, item_type, item_id, created_at)
            VALUES ('book_1', 2, 'vocab', 'tb_v_valid', datetime('now'))
            """
        )
        conn.commit()

        seed_database(conn)

        p1 = conn.execute(
            "SELECT status, concepts_count, vocab_count FROM textbook_pages WHERE book_id = 'book_1' AND page_number = 1"
        ).fetchone()
        p2 = conn.execute(
            "SELECT status, concepts_count, vocab_count FROM textbook_pages WHERE book_id = 'book_1' AND page_number = 2"
        ).fetchone()
        assert p1["status"] == "pending"
        assert p1["concepts_count"] == 0
        assert p1["vocab_count"] == 0
        assert p2["status"] == "extracted"
        assert p2["vocab_count"] == 1


def test_promote_immersion_words_filters_by_video_id(tmp_path: Path, monkeypatch) -> None:
    client, db_path = _make_client(tmp_path, monkeypatch)
    with client:
        with get_connection(db_path) as conn:
            record_immersion_cues(
                conn,
                "vid_alpha",
                "Alpha Video",
                [
                    {
                        "text_de": "Der Kühlschrank ist kalt.",
                        "text_en": "The fridge is cold.",
                        "text_vi": "Tủ lạnh bị lạnh.",
                        "tokens": [
                            {
                                "text": "Kühlschrank",
                                "lemma": "Kühlschrank",
                                "is_noun": True,
                                "article": "der",
                                "plural": "die Kühlschränke",
                                "en": "fridge",
                                "vi": "tủ lạnh",
                            }
                        ],
                    }
                ],
            )
            record_immersion_cues(
                conn,
                "vid_beta",
                "Beta Video",
                [
                    {
                        "text_de": "Die Waschmaschine ist laut.",
                        "text_en": "The washing machine is loud.",
                        "text_vi": "Máy giặt ồn.",
                        "tokens": [
                            {
                                "text": "Waschmaschine",
                                "lemma": "Waschmaschine",
                                "is_noun": True,
                                "article": "die",
                                "plural": "die Waschmaschinen",
                                "en": "washing machine",
                                "vi": "máy giặt",
                            }
                        ],
                    }
                ],
            )

        # Direct service call
        with get_connection(db_path) as conn:
            direct = promote_immersion_words(conn, top_n=10, video_id="vid_alpha")
            assert len(direct["vocab_ids"]) == 1
            assert [i["lemma"] for i in direct["items"]] == ["Kühlschrank"]

        # API call
        res = client.post(
            "/api/immersion/promote",
            json={"top_n": 10, "video_id": "vid_beta"},
        )
        assert res.status_code == 200
        body = res.json()
        assert len(body["vocab_ids"]) == 1
        assert [i["lemma"] for i in body["items"]] == ["Waschmaschine"]
