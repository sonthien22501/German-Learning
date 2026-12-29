import shutil
from pathlib import Path

from fastapi.testclient import TestClient

from app.db import get_connection
from app.main import app


def _make_client(tmp_path: Path, monkeypatch) -> tuple[TestClient, Path]:
    db_path = tmp_path / "api_deutsch.db"
    monkeypatch.setenv("DEUTSCH_DB_PATH", str(db_path))
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    return TestClient(app), db_path


def test_all_13_api_endpoints_end_to_end(tmp_path: Path, monkeypatch) -> None:
    client, db_path = _make_client(tmp_path, monkeypatch)

    with client:
        # 1. GET /api/health
        r = client.get("/api/health")
        assert r.status_code == 200
        health = r.json()
        assert health["status"] == "ok"
        assert health["stages"] == 8
        assert isinstance(health["gemini_enabled"], bool)
        assert isinstance(health["whisper_enabled"], bool)

        # 2. GET /api/stages
        r = client.get("/api/stages")
        assert r.status_code == 200
        stages = r.json()
        assert len(stages) == 8
        assert stages[0]["code"] == "A1.1"
        assert stages[0]["unlocked"] is True
        assert stages[0]["concept_count"] >= 4
        assert stages[0]["vocab_count"] >= 10

        # 3. GET /api/stages/{code}/curriculum
        r = client.get("/api/stages/A1.1/curriculum")
        assert r.status_code == 200
        curr = r.json()
        assert curr["stage"]["code"] == "A1.1"
        assert len(curr["concepts"]) >= 4
        assert len(curr["vocab"]) >= 10

        assert client.get("/api/stages/Z9.9/curriculum").status_code == 404

        # 4. POST /api/annotate
        r = client.post("/api/annotate", json={"text": "Tür offen"})
        assert r.status_code == 200
        ann = r.json()
        tuer = next(t for t in ann["tokens"] if t["text"] == "Tür")
        assert tuer["is_noun"] is True
        assert tuer["article"] == "die"
        assert tuer["omitted_article"] is True

        # 5. GET /api/exercises/next + 6. POST /api/exercises/submit
        r = client.get("/api/exercises/next?stage=A1.1&mode=practice&types=article_gender")
        assert r.status_code == 200
        ex = r.json()
        assert ex["exercise_type"] == "article_gender"
        assert ex["annotated_tokens"]

        with get_connection(db_path) as conn:
            expected = conn.execute(
                "SELECT expected_answer FROM exercise_history WHERE exercise_id = ?",
                (ex["exercise_id"],),
            ).fetchone()["expected_answer"]

        r = client.post(
            "/api/exercises/submit",
            json={
                "exercise_id": ex["exercise_id"],
                "question_hash": ex["question_hash"],
                "concept_id": ex["concept_id"],
                "vocab_id": ex.get("vocab_id"),
                "answer": expected,
            },
        )
        assert r.status_code == 200
        sub = r.json()
        assert sub["correct"] is True
        assert sub["variant_queued"] is False

        # 7. POST /api/exams/start + 8. POST /api/exams/{exam_id}/submit (limit_test unlock)
        r = client.post("/api/exams/start", json={"stage": "A1.1", "mode": "limit_test"})
        assert r.status_code == 200
        exam = r.json()
        assert exam["pass_threshold"] == 80
        assert len(exam["questions"]) == 10
        assert all("expected_answer" not in q for q in exam["questions"])

        import json

        with get_connection(db_path) as conn:
            stored = json.loads(
                conn.execute(
                    "SELECT questions_json FROM exam_attempts WHERE exam_id = ?",
                    (exam["exam_id"],),
                ).fetchone()["questions_json"]
            )
        answers = [
            {"question_id": q["question_id"], "answer": q["expected_answer"]} for q in stored
        ]

        r = client.post(f"/api/exams/{exam['exam_id']}/submit", json={"answers": answers})
        assert r.status_code == 200
        exam_res = r.json()
        assert exam_res["score_pct"] == 100.0
        assert exam_res["passed"] is True
        assert exam_res["unlocked_next_stage"] == "A1.2"

        # 9. POST /api/speaking/evaluate (JSON + empty multipart rejection)
        r = client.post(
            "/api/speaking/evaluate",
            json={"target_text": "Die Tür ist offen", "spoken_text": "Die Tur ist offen"},
        )
        assert r.status_code == 200
        spk = r.json()
        assert spk["overall_score"] < 90
        assert any(w["target"] == "Tür" and w["status"] == "close" for w in spk["words"])

        r_empty = client.post(
            "/api/speaking/evaluate",
            data={"target_text": "Die Tür ist offen"},
            files={"audio": ("empty.webm", b"", "audio/webm")},
        )
        assert r_empty.status_code == 400

        # 10. GET /api/tts (validation + WAV response)
        assert client.get("/api/tts?text=").status_code == 400
        assert client.get("/api/tts", params={"text": "x" * 1201}).status_code == 400
        if shutil.which("say") and shutil.which("ffmpeg"):
            r_tts = client.get("/api/tts", params={"text": "Guten Tag", "rate": "1.0"})
            assert r_tts.status_code == 200
            assert r_tts.headers["content-type"].startswith("audio/wav")
            assert r_tts.content[:4] == b"RIFF"

        # 11. GET /api/daemon/ticker rotates across calls
        t1 = client.get("/api/daemon/ticker").json()
        t2 = client.get("/api/daemon/ticker").json()
        assert t1["lemma"] and t1["vi"] and t1["en"]
        assert t1["vocab_id"] != t2["vocab_id"]

        # 12. POST /api/daemon/snooze gate (server-side authoritative count)
        s_reject = client.post("/api/daemon/snooze", json={"minutes": 30, "words_completed": 2})
        assert s_reject.status_code == 200
        sr = s_reject.json()
        assert sr["accepted"] is False
        assert sr["required_words"] == 3
        assert sr["snoozed_until"] is None

        # Complete 2 more real exercises so daemon_state.words_completed_since_snooze reaches 3
        for _ in range(2):
            ex_i = client.get(
                "/api/exercises/next?stage=A1.1&mode=practice&types=article_gender"
            ).json()
            with get_connection(db_path) as conn:
                exp_i = conn.execute(
                    "SELECT expected_answer FROM exercise_history WHERE exercise_id = ?",
                    (ex_i["exercise_id"],),
                ).fetchone()["expected_answer"]
            assert (
                client.post(
                    "/api/exercises/submit",
                    json={
                        "exercise_id": ex_i["exercise_id"],
                        "question_hash": ex_i["question_hash"],
                        "concept_id": ex_i["concept_id"],
                        "vocab_id": ex_i.get("vocab_id"),
                        "answer": exp_i,
                    },
                ).json()["correct"]
                is True
            )

        s_accept = client.post("/api/daemon/snooze", json={"minutes": 30, "words_completed": 3})
        assert s_accept.status_code == 200
        sa = s_accept.json()
        assert sa["accepted"] is True
        assert sa["required_words"] == 3
        assert sa["snoozed_until"] is not None

        # 13. GET /api/stats
        r = client.get("/api/stats")
        assert r.status_code == 200
        stats = r.json()
        assert stats["total_completed"] >= 1
        assert stats["today_completed"] >= 1
        assert stats["total_concepts"] >= 32
        assert stats["active_stage"]
        assert isinstance(stats["weak_concepts"], list)


def test_tts_rejects_shell_metacharacters_safely(tmp_path: Path, monkeypatch) -> None:
    if not (shutil.which("say") and shutil.which("ffmpeg")):
        return
    client, _ = _make_client(tmp_path, monkeypatch)
    marker = tmp_path / "pwned.txt"
    payload = f"Hallo; touch {marker}"
    with client:
        r = client.get("/api/tts", params={"text": payload})
        assert r.status_code == 200
    assert not marker.exists()
