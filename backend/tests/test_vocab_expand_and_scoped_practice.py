from __future__ import annotations

from collections import Counter
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.db import get_connection
from app.main import app
from app.seed_data import VOCAB_ITEMS

EXPECTED_STAGES = ("A1.1", "A1.2", "A2.1", "A2.2", "B1.1", "B1.2", "B2.1", "B2.2")


def _make_client(tmp_path: Path, monkeypatch) -> tuple[TestClient, Path]:
    db_path = tmp_path / "vocab_expand.db"
    monkeypatch.setenv("DEUTSCH_DB_PATH", str(db_path))
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    return TestClient(app), db_path


def test_vocab_pack_count_uniqueness_and_validity() -> None:
    assert len(VOCAB_ITEMS) >= 240, f"Expected >=240 vocab items, got {len(VOCAB_ITEMS)}"

    ids = [v["id"] for v in VOCAB_ITEMS]
    assert len(ids) == len(set(ids)), "Duplicate vocab IDs found"

    lemma_keys = [
        (v["lemma"].strip().lower(), (v.get("article") or "").strip().lower()) for v in VOCAB_ITEMS
    ]
    assert len(lemma_keys) == len(set(lemma_keys)), "Duplicate (lemma, article) pairs found"

    by_stage = Counter(v["stage_code"] for v in VOCAB_ITEMS)
    for stage in EXPECTED_STAGES:
        assert by_stage[stage] >= 25, f"Stage {stage} has only {by_stage[stage]} items (<25)"

    for item in VOCAB_ITEMS:
        assert item["stage_code"] in EXPECTED_STAGES
        assert item["lemma"] and item["lemma"].strip()
        assert item["en"] and item["en"].strip()
        assert item["vi"] and item["vi"].strip()
        assert item["example_de"] and item["example_de"].strip()
        assert item["example_en"] and item["example_en"].strip()
        assert item["example_vi"] and item["example_vi"].strip()
        if item.get("pos", "noun") == "noun":
            assert item.get("article") in ("der", "die", "das"), f"Bad article for {item['id']}"
        else:
            assert item.get("article") in (None, ""), (
                f"Non-noun {item['id']} should not have article"
            )


def test_vocab_expand_offline_returns_disabled(tmp_path: Path, monkeypatch) -> None:
    client, _db_path = _make_client(tmp_path, monkeypatch)
    with client:
        r = client.post(
            "/api/vocab/expand",
            json={"stage_code": "A1.1", "topic": "Everyday life", "count": 10},
        )
        assert r.status_code == 200
        body = r.json()
        assert body["stage_code"] == "A1.1"
        assert body["topic"] == "Everyday life"
        assert body["gemini_enabled"] is False
        assert body["added_count"] == 0
        assert body["skipped_duplicates"] == 0
        assert body["items"] == []
        assert body["total_stage_vocab"] >= 25

        bad = client.post(
            "/api/vocab/expand", json={"stage_code": "Z9.9", "topic": "Travel", "count": 5}
        )
        assert bad.status_code == 422


def test_vocab_expand_inserts_new_words_and_skips_duplicates(tmp_path: Path, monkeypatch) -> None:
    client, db_path = _make_client(tmp_path, monkeypatch)
    mock_pack = [
        {
            "lemma": "Kaugummi",
            "article": "der",
            "plural": "die Kaugummis",
            "pos": "noun",
            "en": "chewing gum",
            "vi": "kẹo cao su",
            "example_de": "Er kaut einen Kaugummi.",
            "example_en": "He is chewing gum.",
            "example_vi": "Anh ấy đang nhai kẹo cao su.",
        },
        {
            "lemma": "tüfteln",
            "article": "",
            "plural": "",
            "pos": "verb",
            "en": "to tinker",
            "vi": "mày mò",
            "example_de": "Sie tüftelt an einer Idee.",
            "example_en": "She is tinkering with an idea.",
            "example_vi": "Cô ấy đang mày mò một ý tưởng.",
        },
        # Duplicate of existing seed word "Tür"
        {
            "lemma": "Tür",
            "article": "die",
            "plural": "die Türen",
            "pos": "noun",
            "en": "door",
            "vi": "cánh cửa",
            "example_de": "Die Tür ist offen.",
            "example_en": "The door is open.",
            "example_vi": "Cánh cửa đang mở.",
        },
    ]

    with client:
        with (
            patch("app.services.gemini_client.GeminiClient.is_enabled", return_value=True),
            patch(
                "app.services.gemini_client.GeminiClient.generate_vocab_pack",
                return_value=mock_pack,
            ),
        ):
            r1 = client.post(
                "/api/vocab/expand",
                json={"stage_code": "A1.1", "topic": "Conversation", "count": 3},
            )
            assert r1.status_code == 200
            d1 = r1.json()
            assert d1["gemini_enabled"] is True
            assert d1["added_count"] == 2
            assert d1["skipped_duplicates"] == 1
            assert len(d1["items"]) == 2
            added_ids = [item["id"] for item in d1["items"]]
            assert all(vid.startswith("gen_") for vid in added_ids)

            # Mastery rows initialized
            with get_connection(db_path) as conn:
                for vid in added_ids:
                    row = conn.execute(
                        "SELECT vocab_id FROM user_vocab_mastery WHERE vocab_id = ?", (vid,)
                    ).fetchone()
                    assert row is not None

            # Running again with same pack skips all duplicates idempotently
            r2 = client.post(
                "/api/vocab/expand",
                json={"stage_code": "A1.1", "topic": "Conversation", "count": 3},
            )
            assert r2.status_code == 200
            d2 = r2.json()
            assert d2["added_count"] == 0
            assert d2["skipped_duplicates"] == 3
            assert d2["items"] == []
            assert d2["total_stage_vocab"] == d1["total_stage_vocab"]


def test_exercises_next_scoped_to_vocab_ids_including_non_nouns(
    tmp_path: Path, monkeypatch
) -> None:
    client, db_path = _make_client(tmp_path, monkeypatch)
    with client:
        # Insert a verb and an adjective explicitly so test is deterministic
        with get_connection(db_path) as conn:
            conn.execute(
                """
                INSERT INTO vocab_items (id, stage_code, lemma, article, plural, pos, en, vi, example_de, example_en, example_vi)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    "test_verb_1",
                    "A1.1",
                    "schwimmen",
                    None,
                    "",
                    "verb",
                    "to swim",
                    "bơi",
                    "Wir schwimmen im See.",
                    "We swim in the lake.",
                    "Chúng tôi bơi ở hồ.",
                ),
            )
            conn.execute(
                """
                INSERT INTO vocab_items (id, stage_code, lemma, article, plural, pos, en, vi, example_de, example_en, example_vi)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    "test_adj_1",
                    "A1.1",
                    "gemütlich",
                    None,
                    "",
                    "adjective",
                    "cozy",
                    "ấm cúng",
                    "Das Café ist sehr gemütlich.",
                    "The cafe is very cozy.",
                    "Quán cà phê rất ấm cúng.",
                ),
            )
            conn.commit()

        target_ids = {"test_verb_1", "test_adj_1"}
        # Even requesting article_gender on non-nouns must not crash or return empty options
        r_art = client.get(
            "/api/exercises/next?stage=A1.1&types=article_gender&vocab_ids=test_verb_1,test_adj_1"
        )
        assert r_art.status_code == 200
        ex_art = r_art.json()
        assert ex_art["vocab_id"] in target_ids
        assert ex_art["exercise_type"] in (
            "trilingual_translate",
            "speaking_repeat",
            "sentence_order",
        )

        # Multiple pulls must stay strictly inside requested vocab_ids
        for _ in range(5):
            r = client.get("/api/exercises/next?stage=A1.1&vocab_ids=test_verb_1,test_adj_1")
            assert r.status_code == 200
            ex = r.json()
            assert ex["vocab_id"] in target_ids
            assert "None " not in ex["prompt_de"]


def test_untranslated_de_placeholder_vocab_excluded(tmp_path: Path, monkeypatch) -> None:
    client, db_path = _make_client(tmp_path, monkeypatch)
    with client:
        with get_connection(db_path) as conn:
            conn.execute(
                """
                INSERT INTO vocab_items (id, stage_code, lemma, article, plural, pos, en, vi, example_de, example_en, example_vi)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    "placeholder_de_1",
                    "A1.1",
                    "Aaaaaplaceholder",
                    "der",
                    "",
                    "noun",
                    "[DE] Aaaaaplaceholder",
                    "[DE] Aaaaaplaceholder",
                    "Das ist ein Aaaaaplaceholder.",
                    "",
                    "",
                ),
            )
            conn.commit()

        cur = client.get("/api/stages/A1.1/curriculum")
        assert cur.status_code == 200
        vocab_ids = {v["id"] for v in cur.json()["vocab"]}
        assert "placeholder_de_1" not in vocab_ids

        ticker = client.get("/api/daemon/ticker")
        assert ticker.status_code == 200
        assert ticker.json()["vocab_id"] != "placeholder_de_1"

        for _ in range(10):
            ex = client.get("/api/exercises/next?stage=A1.1")
            assert ex.status_code == 200
            assert ex.json().get("vocab_id") != "placeholder_de_1"


def test_non_noun_empty_examples_fallback_to_lemma_and_translations(
    tmp_path: Path, monkeypatch
) -> None:
    client, db_path = _make_client(tmp_path, monkeypatch)
    with client:
        with get_connection(db_path) as conn:
            conn.execute(
                """
                INSERT INTO vocab_items (id, stage_code, lemma, article, plural, pos, en, vi, example_de, example_en, example_vi)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    "empty_ex_verb",
                    "A1.1",
                    "lachen",
                    None,
                    "",
                    "verb",
                    "to laugh",
                    "cười",
                    "",
                    "   ",
                    "",
                ),
            )
            conn.commit()

        for ex_type in ("trilingual_translate", "speaking_repeat", "article_gender"):
            r = client.get(
                f"/api/exercises/next?stage=A1.1&types={ex_type}&vocab_ids=empty_ex_verb"
            )
            assert r.status_code == 200
            ex = r.json()
            assert ex["vocab_id"] == "empty_ex_verb"
            assert ex["prompt_en"].strip() != ""
            assert ex["prompt_vi"].strip() != ""
            assert "''" not in ex["prompt_en"]
            assert "''" not in ex["prompt_vi"]
            assert "'   '" not in ex["prompt_en"]
            with get_connection(db_path) as conn:
                row = conn.execute(
                    "SELECT expected_answer FROM exercise_history WHERE exercise_id = ?",
                    (ex["exercise_id"],),
                ).fetchone()
            assert row is not None
            assert row["expected_answer"].strip() != ""
