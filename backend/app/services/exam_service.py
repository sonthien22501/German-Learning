from __future__ import annotations

import json
import random
import sqlite3
import uuid
from datetime import datetime, timezone
from typing import Any

from app.nlp.german_tagger import annotate_german_text
from app.services.exercise_engine import (
    _replace_prompt_chips,
    compute_question_hash,
    normalize_german_answer,
    shuffle_sentence_options,
)

EXAM_CONFIG: dict[str, dict[str, Any]] = {
    "revision": {"count": 8, "pass_threshold": 70.0},
    "mock_exam": {"count": 12, "pass_threshold": 70.0},
    "limit_test": {"count": 10, "pass_threshold": 80.0},
}


def _iso_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _public_question(q: dict[str, Any]) -> dict[str, Any]:
    return {
        "question_id": q["question_id"],
        "question_hash": q["question_hash"],
        "stage": q["stage"],
        "concept_id": q["concept_id"],
        "exercise_type": q["exercise_type"],
        "prompt_de": q["prompt_de"],
        "prompt_en": q["prompt_en"],
        "prompt_vi": q["prompt_vi"],
        "annotated_tokens": q["annotated_tokens"],
        "options": q["options"],
        "expected_hint": q["expected_hint"],
    }


def _build_question_from_template(
    conn: sqlite3.Connection, row: sqlite3.Row, idx: int
) -> dict[str, Any]:
    q_hash = compute_question_hash(
        row["concept_id"], row["exercise_type"], row["prompt_de"], row["expected_answer"]
    )
    prompt_de = row["prompt_de"]
    options = json.loads(row["options_json"] or "[]")
    if row["exercise_type"] == "sentence_order" and len(options) > 1:
        options = shuffle_sentence_options(options, expected_answer=row["expected_answer"])
        prompt_de = _replace_prompt_chips(prompt_de, options)
    annotated = annotate_german_text(prompt_de, conn=conn)["tokens"]
    return {
        "question_id": f"q_{idx + 1}_{uuid.uuid4().hex[:6]}",
        "question_hash": q_hash,
        "stage": row["stage_code"],
        "concept_id": row["concept_id"],
        "vocab_id": row["vocab_id"],
        "exercise_type": row["exercise_type"],
        "prompt_de": prompt_de,
        "prompt_en": row["prompt_en"],
        "prompt_vi": row["prompt_vi"],
        "annotated_tokens": annotated,
        "options": options,
        "expected_hint": row["expected_hint"] or "",
        "expected_answer": row["expected_answer"],
    }


def start_exam(conn: sqlite3.Connection, stage: str, mode: str) -> dict[str, Any]:
    if mode not in EXAM_CONFIG:
        raise ValueError(f"Unsupported exam mode: {mode!r}")

    stage_row = conn.execute("SELECT * FROM stages WHERE code = ?", (stage,)).fetchone()
    if stage_row is None:
        raise ValueError(f"Unknown stage code: {stage!r}")

    cfg = EXAM_CONFIG[mode]
    target_count = int(cfg["count"])
    pass_threshold = float(cfg["pass_threshold"])
    rng = random.Random()

    stage_templates = list(
        conn.execute(
            "SELECT * FROM exercise_templates WHERE stage_code = ? AND exercise_type != 'speaking_repeat' AND prompt_en NOT LIKE '%[DE]%' AND prompt_vi NOT LIKE '%[DE]%'",
            (stage,),
        ).fetchall()
    )
    all_templates = list(
        conn.execute(
            "SELECT * FROM exercise_templates WHERE exercise_type != 'speaking_repeat' AND prompt_en NOT LIKE '%[DE]%' AND prompt_vi NOT LIKE '%[DE]%'"
        ).fetchall()
    )

    selected: list[dict[str, Any]] = []
    seen_hashes: set[str] = set()

    def try_add(row: sqlite3.Row) -> bool:
        q_hash = compute_question_hash(
            row["concept_id"], row["exercise_type"], row["prompt_de"], row["expected_answer"]
        )
        if q_hash in seen_hashes:
            return False
        seen_hashes.add(q_hash)
        selected.append(_build_question_from_template(conn, row, len(selected)))
        return True

    if mode == "revision":
        wrong_rows = conn.execute(
            """
            SELECT concept_id, COUNT(*) AS wrong_cnt
            FROM exercise_history
            WHERE stage_code = ? AND correct = 0 AND concept_id IS NOT NULL
            GROUP BY concept_id
            ORDER BY wrong_cnt DESC
            """,
            (stage,),
        ).fetchall()
        priority_concepts = [r["concept_id"] for r in wrong_rows]
        for cid in priority_concepts:
            c_templates = [r for r in stage_templates if r["concept_id"] == cid]
            rng.shuffle(c_templates)
            for row in c_templates:
                if len(selected) >= target_count:
                    break
                try_add(row)
            if len(selected) >= target_count:
                break

    rng.shuffle(stage_templates)
    for row in stage_templates:
        if len(selected) >= target_count:
            break
        try_add(row)

    # Top up from adjacent/other templates if a stage has fewer unique templates than requested
    if len(selected) < target_count:
        rng.shuffle(all_templates)
        for row in all_templates:
            if len(selected) >= target_count:
                break
            try_add(row)

    exam_id = f"exam_{uuid.uuid4().hex[:12]}"
    conn.execute(
        """
        INSERT INTO exam_attempts (
            exam_id, stage_code, mode, pass_threshold, questions_json, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?)
        """,
        (
            exam_id,
            stage,
            mode,
            pass_threshold,
            json.dumps(selected, ensure_ascii=False),
            _iso_now(),
        ),
    )
    conn.commit()

    return {
        "exam_id": exam_id,
        "stage": stage,
        "mode": mode,
        "pass_threshold": pass_threshold,
        "questions": [_public_question(q) for q in selected],
    }


def submit_exam(
    conn: sqlite3.Connection, exam_id: str, answers: list[dict[str, Any]]
) -> dict[str, Any]:
    row = conn.execute("SELECT * FROM exam_attempts WHERE exam_id = ?", (exam_id,)).fetchone()
    if row is None:
        raise ValueError(f"Unknown exam_id: {exam_id!r}")

    stage_code = row["stage_code"]
    mode = row["mode"]
    pass_threshold = float(row["pass_threshold"])
    questions: list[dict[str, Any]] = json.loads(row["questions_json"])

    answer_map = {str(a.get("question_id", "")): str(a.get("answer", "")) for a in answers}
    results: list[dict[str, Any]] = []
    correct_count = 0

    for q in questions:
        qid = q["question_id"]
        user_answer = answer_map.get(qid, "")
        expected = q["expected_answer"]
        is_correct = normalize_german_answer(user_answer) == normalize_german_answer(expected)
        if is_correct:
            correct_count += 1
        concept_row = conn.execute(
            "SELECT explanation_en, explanation_vi FROM grammar_concepts WHERE id = ?",
            (q["concept_id"],),
        ).fetchone()
        results.append(
            {
                "question_id": qid,
                "concept_id": q["concept_id"],
                "correct": is_correct,
                "user_answer": user_answer,
                "expected_answer": expected,
                "explanation_en": concept_row["explanation_en"] if concept_row else "",
                "explanation_vi": concept_row["explanation_vi"] if concept_row else "",
            }
        )

    total = max(1, len(questions))
    score_pct = round((correct_count / total) * 100.0, 1)
    passed = score_pct >= pass_threshold

    unlocked_next_stage: str | None = None
    if passed and mode == "limit_test":
        conn.execute(
            "UPDATE stages SET unlocked = 1, mastered = 1 WHERE code = ?",
            (stage_code,),
        )
        cur_order = conn.execute(
            "SELECT order_index FROM stages WHERE code = ?", (stage_code,)
        ).fetchone()
        if cur_order is not None:
            nxt = conn.execute(
                "SELECT code FROM stages WHERE order_index = ?",
                (int(cur_order["order_index"]) + 1,),
            ).fetchone()
            if nxt is not None:
                unlocked_next_stage = nxt["code"]
                conn.execute(
                    "UPDATE stages SET unlocked = 1 WHERE code = ?",
                    (unlocked_next_stage,),
                )
    elif passed and mode == "mock_exam":
        cur_order = conn.execute(
            "SELECT order_index FROM stages WHERE code = ?", (stage_code,)
        ).fetchone()
        if cur_order is not None:
            nxt = conn.execute(
                "SELECT code FROM stages WHERE order_index = ?",
                (int(cur_order["order_index"]) + 1,),
            ).fetchone()
            if nxt is not None:
                unlocked_next_stage = nxt["code"]
                conn.execute(
                    "UPDATE stages SET unlocked = 1 WHERE code = ?",
                    (unlocked_next_stage,),
                )

    conn.execute(
        """
        UPDATE exam_attempts
        SET answers_json = ?, results_json = ?, score_pct = ?, passed = ?,
            unlocked_next_stage = ?, submitted_at = ?
        WHERE exam_id = ?
        """,
        (
            json.dumps(answers, ensure_ascii=False),
            json.dumps(results, ensure_ascii=False),
            score_pct,
            1 if passed else 0,
            unlocked_next_stage,
            _iso_now(),
            exam_id,
        ),
    )
    conn.commit()

    return {
        "exam_id": exam_id,
        "score_pct": score_pct,
        "passed": passed,
        "unlocked_next_stage": unlocked_next_stage,
        "results": results,
    }
