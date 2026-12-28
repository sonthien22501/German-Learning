from pathlib import Path

import pytest

from app.db import get_connection, init_db, seed_database
from app.services.exam_service import start_exam, submit_exam


def _setup_db(tmp_path: Path) -> Path:
    db_path = tmp_path / "exams.db"
    init_db(db_path)
    with get_connection(db_path) as conn:
        seed_database(conn)
    return db_path


def _exam_answers_map(conn, exam_id: str) -> dict[str, str]:
    import json

    row = conn.execute(
        "SELECT questions_json FROM exam_attempts WHERE exam_id = ?", (exam_id,)
    ).fetchone()
    questions = json.loads(row["questions_json"])
    return {q["question_id"]: q["expected_answer"] for q in questions}


def test_limit_test_below_80_does_not_unlock_and_above_80_unlocks(tmp_path: Path) -> None:
    db_path = _setup_db(tmp_path)

    with get_connection(db_path) as conn:
        # Target locked stage A2.1 directly (skip-ahead attempt)
        exam_fail = start_exam(conn, stage="A2.1", mode="limit_test")
        assert exam_fail["pass_threshold"] == 80
        assert len(exam_fail["questions"]) == 10
        expected_map = _exam_answers_map(conn, exam_fail["exam_id"])

        # Score 70% (7 right, 3 wrong)
        answers_70 = []
        for idx, q in enumerate(exam_fail["questions"]):
            ans = expected_map[q["question_id"]] if idx < 7 else "WRONG"
            answers_70.append({"question_id": q["question_id"], "answer": ans})

        res_fail = submit_exam(conn, exam_fail["exam_id"], answers_70)
        assert res_fail["score_pct"] == 70.0
        assert res_fail["passed"] is False
        assert res_fail["unlocked_next_stage"] is None

        a21_row = conn.execute(
            "SELECT unlocked, mastered FROM stages WHERE code = 'A2.1'"
        ).fetchone()
        a22_row = conn.execute(
            "SELECT unlocked, mastered FROM stages WHERE code = 'A2.2'"
        ).fetchone()
        assert a21_row["mastered"] == 0
        assert a21_row["unlocked"] == 0
        assert a22_row["unlocked"] == 0

        # Score 90% (9 right, 1 wrong)
        exam_pass = start_exam(conn, stage="A2.1", mode="limit_test")
        expected_map_2 = _exam_answers_map(conn, exam_pass["exam_id"])
        answers_90 = []
        for idx, q in enumerate(exam_pass["questions"]):
            ans = expected_map_2[q["question_id"]] if idx < 9 else "WRONG"
            answers_90.append({"question_id": q["question_id"], "answer": ans})

        res_pass = submit_exam(conn, exam_pass["exam_id"], answers_90)
        assert res_pass["score_pct"] == 90.0
        assert res_pass["passed"] is True
        assert res_pass["unlocked_next_stage"] == "A2.2"

        a21_after = conn.execute(
            "SELECT unlocked, mastered FROM stages WHERE code = 'A2.1'"
        ).fetchone()
        a22_after = conn.execute(
            "SELECT unlocked, mastered FROM stages WHERE code = 'A2.2'"
        ).fetchone()
        assert a21_after["mastered"] == 1
        assert a21_after["unlocked"] == 1
        assert a22_after["unlocked"] == 1


def test_mock_exam_returns_12_unique_questions_and_70_threshold(tmp_path: Path) -> None:
    db_path = _setup_db(tmp_path)
    with get_connection(db_path) as conn:
        exam = start_exam(conn, stage="A1.1", mode="mock_exam")
        assert exam["mode"] == "mock_exam"
        assert exam["pass_threshold"] == 70
        assert len(exam["questions"]) == 12
        hashes = [q["question_hash"] for q in exam["questions"]]
        assert len(hashes) == len(set(hashes)), "Mock exam must not contain duplicate hashes"


def test_revision_prioritizes_previously_wrong_concepts(tmp_path: Path) -> None:
    db_path = _setup_db(tmp_path)
    with get_connection(db_path) as conn:
        conn.execute(
            """
            INSERT INTO exercise_history (
                exercise_id, question_hash, stage_code, concept_id, vocab_id,
                exercise_type, prompt_de, expected_answer, user_answer, correct, shown_at, answered_at
            )
            VALUES
                ('h1', 'qh1', 'A1.1', 'a11_negation', 'v_zeit', 'grammar_cloze', 'p1', 'keine', 'kein', 0, datetime('now'), datetime('now')),
                ('h2', 'qh2', 'A1.1', 'a11_negation', 'v_tuer', 'grammar_cloze', 'p2', 'nicht', 'kein', 0, datetime('now'), datetime('now'))
            """
        )
        conn.commit()

        rev = start_exam(conn, stage="A1.1", mode="revision")
        assert rev["mode"] == "revision"
        assert len(rev["questions"]) >= 6
        concept_ids = [q["concept_id"] for q in rev["questions"]]
        assert "a11_negation" in concept_ids
        assert concept_ids[0] == "a11_negation"


def test_invalid_exam_mode_raises(tmp_path: Path) -> None:
    db_path = _setup_db(tmp_path)
    with get_connection(db_path) as conn:
        with pytest.raises(ValueError):
            start_exam(conn, stage="A1.1", mode="bogus_mode")
