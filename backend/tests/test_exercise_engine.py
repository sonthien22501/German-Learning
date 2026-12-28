from collections import Counter
from pathlib import Path

from app.db import get_connection, init_db, seed_database
from app.services.exercise_engine import get_next_exercise, submit_exercise
from app.services.gemini_client import GeminiClient


def _setup_db(tmp_path: Path) -> Path:
    db_path = tmp_path / "engine.db"
    init_db(db_path)
    with get_connection(db_path) as conn:
        seed_database(conn)
    return db_path


def test_unlimited_flow_never_repeats_three_times(tmp_path: Path) -> None:
    db_path = _setup_db(tmp_path)
    counts: Counter[str] = Counter()

    with get_connection(db_path) as conn:
        for _ in range(25):
            ex = get_next_exercise(conn, stage="A1.1", mode="practice")
            assert ex["exercise_id"]
            assert ex["question_hash"]
            assert ex["stage"] == "A1.1"
            assert ex["annotated_tokens"]
            assert ex["grammar_rule"]["title_de"]
            assert ex["grammar_rule"]["explanation_en"]
            assert ex["grammar_rule"]["explanation_vi"]
            counts[ex["question_hash"]] += 1

            result = submit_exercise(
                conn,
                {
                    "exercise_id": ex["exercise_id"],
                    "question_hash": ex["question_hash"],
                    "concept_id": ex["concept_id"],
                    "vocab_id": ex.get("vocab_id"),
                    "answer": "wrong_answer_to_force_variants",
                },
            )
            assert result["correct"] is False
            assert result["variant_queued"] is True

    assert max(counts.values()) < 3, f"Found hash repeated >=3 times: {counts.most_common(3)}"


def test_wrong_answer_remediates_same_concept_with_fresh_variant(tmp_path: Path) -> None:
    db_path = _setup_db(tmp_path)

    with get_connection(db_path) as conn:
        first = get_next_exercise(conn, stage="A1.1", mode="practice")
        failed_concept = first["concept_id"]
        failed_hash = first["question_hash"]
        failed_prompt = first["prompt_de"]

        res = submit_exercise(
            conn,
            {
                "exercise_id": first["exercise_id"],
                "question_hash": failed_hash,
                "concept_id": failed_concept,
                "vocab_id": first.get("vocab_id"),
                "answer": "DEFINITELY_WRONG",
            },
        )
        assert res["correct"] is False
        assert res["variant_queued"] is True

        # Follow-up exercises must re-test failed_concept with a DIFFERENT prompt/hash
        followup = get_next_exercise(conn, stage="A1.1", mode="practice")
        assert followup["concept_id"] == failed_concept
        assert followup["question_hash"] != failed_hash
        assert followup["prompt_de"] != failed_prompt


def test_all_five_exercise_types_supported(tmp_path: Path) -> None:
    db_path = _setup_db(tmp_path)
    expected_types = [
        "article_gender",
        "grammar_cloze",
        "sentence_order",
        "trilingual_translate",
        "speaking_repeat",
    ]
    with get_connection(db_path) as conn:
        for ex_type in expected_types:
            ex = get_next_exercise(conn, stage="A1.1", mode="practice", types=[ex_type])
            assert ex["exercise_type"] == ex_type
            assert ex["annotated_tokens"]
            assert ex["grammar_rule"]["title_en"]
            assert ex["grammar_rule"]["title_vi"]


def test_sm2_mastery_progression_and_case_umlaut_grading(tmp_path: Path) -> None:
    db_path = _setup_db(tmp_path)
    with get_connection(db_path) as conn:
        ex = get_next_exercise(conn, stage="A1.1", mode="practice", types=["article_gender"])
        row = conn.execute(
            "SELECT expected_answer FROM exercise_history WHERE exercise_id = ?",
            (ex["exercise_id"],),
        ).fetchone()
        expected = row["expected_answer"]

        res = submit_exercise(
            conn,
            {
                "exercise_id": ex["exercise_id"],
                "question_hash": ex["question_hash"],
                "concept_id": ex["concept_id"],
                "vocab_id": ex.get("vocab_id"),
                "answer": f"  {expected.upper()}.  ",
            },
        )
        assert res["correct"] is True
        assert res["next_review_days"] >= 1
        assert res["variant_queued"] is False
        assert res["annotated_solution"]

        cm = conn.execute(
            "SELECT * FROM user_concept_mastery WHERE concept_id = ?",
            (ex["concept_id"],),
        ).fetchone()
        assert cm is not None
        assert cm["repetitions"] >= 1
        assert cm["mastery_score"] > 0

        if ex.get("vocab_id"):
            vm = conn.execute(
                "SELECT * FROM user_vocab_mastery WHERE vocab_id = ?",
                (ex["vocab_id"],),
            ).fetchone()
            assert vm is not None
            assert vm["repetitions"] >= 1


def test_umlaut_strictness_not_silently_ignored(tmp_path: Path) -> None:
    db_path = _setup_db(tmp_path)
    with get_connection(db_path) as conn:
        conn.execute(
            """
            INSERT INTO exercise_history (
                exercise_id, question_hash, stage_code, concept_id, vocab_id,
                exercise_type, prompt_de, expected_answer, shown_at
            )
            VALUES ('ex_umlaut', 'hash_umlaut', 'A1.1', 'a11_articles', 'v_tuer',
                    'grammar_cloze', 'Die ___ ist offen.', 'Tür', datetime('now'))
            """
        )
        conn.commit()

        # Dropping umlaut (Tur != Tür) should be marked incorrect
        res_bad = submit_exercise(
            conn,
            {
                "exercise_id": "ex_umlaut",
                "question_hash": "hash_umlaut",
                "concept_id": "a11_articles",
                "vocab_id": "v_tuer",
                "answer": "Tur",
            },
        )
        assert res_bad["correct"] is False

        # Proper German digraph 'ue' -> 'ü' (Tuer == Tür) is accepted
        res_ok = submit_exercise(
            conn,
            {
                "exercise_id": "ex_umlaut",
                "question_hash": "hash_umlaut",
                "concept_id": "a11_articles",
                "vocab_id": "v_tuer",
                "answer": "Tuer",
            },
        )
        assert res_ok["correct"] is True


def test_gemini_client_offline_fallback(monkeypatch) -> None:
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    client = GeminiClient()
    assert client.is_enabled() is False
    result = client.generate_exercise_variant(
        {
            "id": "a11_articles",
            "stage_code": "A1.1",
            "title_de": "Bestimmter Artikel",
            "title_en": "Definite Articles",
            "title_vi": "Mạo từ xác định",
        },
        excluded_prompts=["___ Tür ist offen."],
    )
    assert result is None


def test_gemini_client_http_failure_graceful_fallback(monkeypatch) -> None:
    monkeypatch.setenv("GEMINI_API_KEY", "fake-test-key")
    client = GeminiClient()
    assert client.is_enabled() is True

    def _boom(*args, **kwargs):
        raise RuntimeError("network down")

    monkeypatch.setattr("app.services.gemini_client.httpx.post", _boom)
    assert (
        client.generate_exercise_variant(
            {
                "id": "a11_articles",
                "stage_code": "A1.1",
                "title_de": "Bestimmter Artikel",
                "title_en": "Definite Articles",
                "title_vi": "Mạo từ xác định",
            },
            excluded_prompts=[],
        )
        is None
    )
