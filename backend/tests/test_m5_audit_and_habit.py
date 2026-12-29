from __future__ import annotations

import json
import subprocess
from pathlib import Path
from unittest.mock import MagicMock, patch

import httpx
from fastapi.testclient import TestClient

from app.db import get_connection, init_db, seed_database
from app.knowledge_seed import KNOWLEDGE_CATEGORIES
from app.main import REQUIRED_SNOOZE_WORDS, app
from app.services import gemini_client as gemini_mod
from app.services import pronunciation
from app.services.exam_service import start_exam
from app.services.exercise_engine import get_next_exercise, shuffle_sentence_options
from app.services.gemini_client import GeminiClient
from app.services.lookup_service import lookup_word


def _make_client(tmp_path: Path, monkeypatch, *, gemini_key: str = "") -> tuple[TestClient, Path]:
    db_path = tmp_path / "m5_test.db"
    monkeypatch.setenv("DEUTSCH_DB_PATH", str(db_path))
    if gemini_key:
        monkeypatch.setenv("GEMINI_API_KEY", gemini_key)
    else:
        monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    init_db(db_path)
    with get_connection(db_path) as conn:
        seed_database(conn)
    return TestClient(app), db_path


def test_sqlite_busy_timeout_and_wal(tmp_path: Path) -> None:
    db_path = tmp_path / "pragmas.db"
    init_db(db_path)
    with get_connection(db_path) as conn:
        busy_timeout = conn.execute("PRAGMA busy_timeout").fetchone()[0]
        journal_mode = conn.execute("PRAGMA journal_mode").fetchone()[0]
    assert int(busy_timeout) == 5000
    assert str(journal_mode).lower() == "wal"


def test_daemon_ticker_includes_snooze_state_and_snooze_prevents_bypass(
    tmp_path: Path, monkeypatch
) -> None:
    client, db_path = _make_client(tmp_path, monkeypatch)
    with client:
        ticker = client.get("/api/daemon/ticker")
        assert ticker.status_code == 200
        tdata = ticker.json()
        assert "snoozed_until" in tdata
        assert tdata["words_completed_since_snooze"] == 0
        assert tdata["required_snooze_words"] == REQUIRED_SNOOZE_WORDS

        # Spoofed payload must be rejected when DB count < REQUIRED_SNOOZE_WORDS
        spoof = client.post("/api/daemon/snooze", json={"minutes": 30, "words_completed": 99})
        assert spoof.status_code == 200
        sdata = spoof.json()
        assert sdata["accepted"] is False
        assert sdata["snoozed_until"] is None
        assert sdata["words_completed"] == 0
        assert sdata["required_words"] == REQUIRED_SNOOZE_WORDS

        # Complete 3 real exercises
        for _ in range(3):
            ex = client.get(
                "/api/exercises/next?stage=A1.1&mode=practice&types=article_gender"
            ).json()
            with get_connection(db_path) as conn:
                expected = conn.execute(
                    "SELECT expected_answer FROM exercise_history WHERE exercise_id = ?",
                    (ex["exercise_id"],),
                ).fetchone()["expected_answer"]
            sub = client.post(
                "/api/exercises/submit",
                json={
                    "exercise_id": ex["exercise_id"],
                    "question_hash": ex["question_hash"],
                    "concept_id": ex["concept_id"],
                    "vocab_id": ex.get("vocab_id"),
                    "answer": expected,
                },
            )
            assert sub.status_code == 200
            assert sub.json()["correct"] is True

        ticker_after = client.get("/api/daemon/ticker").json()
        assert ticker_after["words_completed_since_snooze"] == 3

        # Even if client passes words_completed: 0, server trusts SQLite count (>= 3)
        ok = client.post("/api/daemon/snooze", json={"minutes": 30, "words_completed": 0})
        assert ok.status_code == 200
        odata = ok.json()
        assert odata["accepted"] is True
        assert odata["snoozed_until"] is not None
        assert odata["words_completed"] == 3

        # Snooze reset counter to 0 and persists snoozed_until in ticker
        ticker_snoozed = client.get("/api/daemon/ticker").json()
        assert ticker_snoozed["snoozed_until"] == odata["snoozed_until"]
        assert ticker_snoozed["words_completed_since_snooze"] == 0


def test_sentence_order_options_are_never_in_solved_order(tmp_path: Path) -> None:
    solved = ["Heute", "lerne", "ich", "Deutsch"]
    for seed in range(20):
        import random

        shuffled = shuffle_sentence_options(solved, rng=random.Random(seed))
        assert sorted(shuffled) == sorted(solved)
        assert shuffled != solved

    # Identical tokens must not infinite-loop
    assert shuffle_sentence_options(["ja", "ja"]) == ["ja", "ja"]
    assert shuffle_sentence_options(["ein"]) == ["ein"]

    db_path = tmp_path / "order.db"
    init_db(db_path)
    with get_connection(db_path) as conn:
        seed_database(conn)
        for _ in range(10):
            ex = get_next_exercise(conn, stage="A1.1", mode="practice", types=["sentence_order"])
            row = conn.execute(
                "SELECT expected_answer FROM exercise_history WHERE exercise_id = ?",
                (ex["exercise_id"],),
            ).fetchone()
            expected = row["expected_answer"].strip()
            opts = ex["options"]
            if len(opts) > 1 and len(set(opts)) > 1:
                assert " ".join(opts).strip() != expected

        exam = start_exam(conn, stage="A1.1", mode="mock_exam")
        stored = json.loads(
            conn.execute(
                "SELECT questions_json FROM exam_attempts WHERE exam_id = ?",
                (exam["exam_id"],),
            ).fetchone()["questions_json"]
        )
        order_qs = [q for q in stored if q["exercise_type"] == "sentence_order"]
        assert order_qs, "Expected at least one sentence_order question in mock exam"
        for q in order_qs:
            opts = q["options"]
            if len(opts) > 1 and len(set(opts)) > 1:
                assert " ".join(opts).strip() != q["expected_answer"].strip()


def test_tts_voice_fallback_and_returns_503_on_subprocess_error(
    tmp_path: Path, monkeypatch
) -> None:
    pronunciation._synthesize_cached.cache_clear()
    client, _ = _make_client(tmp_path, monkeypatch)

    calls: list[list[str]] = []

    def fake_run_fallback(cmd, **kwargs):
        calls.append(list(cmd))
        if cmd[0] == "say" and "-v" in cmd:
            raise subprocess.CalledProcessError(1, cmd, stderr=b"Voice Anna not found")
        if cmd[0] == "say":
            Path(cmd[cmd.index("-o") + 1]).write_bytes(b"AIFF")
        elif cmd[0] == "ffmpeg":
            Path(cmd[-1]).write_bytes(b"RIFF\x00\x00\x00\x00WAVE")

    with (
        patch("app.services.pronunciation.shutil.which", return_value="/usr/bin/fake"),
        patch("app.services.pronunciation.subprocess.run", side_effect=fake_run_fallback),
    ):
        wav = pronunciation.synthesize_german_tts("Fallback Test", rate=1.0)
        assert wav.startswith(b"RIFF")
        assert any(c[0] == "say" and "-v" in c for c in calls)
        assert any(c[0] == "say" and "-v" not in c for c in calls)

    pronunciation._synthesize_cached.cache_clear()

    def fake_timeout(cmd, **kwargs):
        raise subprocess.TimeoutExpired(cmd, timeout=15)

    with (
        client,
        patch("app.services.pronunciation.shutil.which", return_value="/usr/bin/fake"),
        patch("app.services.pronunciation.subprocess.run", side_effect=fake_timeout),
    ):
        r = client.get("/api/tts", params={"text": "Timeout Test"})
        assert r.status_code == 503
        assert "tts" in r.json()["detail"].lower()


def test_speaking_evaluate_returns_503_without_asr_and_caches_whisper(
    tmp_path: Path, monkeypatch
) -> None:
    client, _ = _make_client(tmp_path, monkeypatch)
    with (
        client,
        patch("app.services.pronunciation.whisper_available", return_value=False),
    ):
        r = client.post(
            "/api/speaking/evaluate",
            data={"target_text": "Guten Tag"},
            files={"audio": ("clip.m4a", b"fake-audio-bytes", "audio/mp4")},
        )
        assert r.status_code == 503
        assert (
            "speech-to-text" in r.json()["detail"].lower()
            or "gemini_api_key" in r.json()["detail"].lower()
        )

    # MIME detection forwards detected content type to Gemini
    seen_mimes: list[str] = []

    def fake_transcribe(self, audio_bytes: bytes, mime_type: str = "audio/webm") -> str | None:
        seen_mimes.append(mime_type)
        return ""  # genuine silence after ASR ran

    monkeypatch.setenv("GEMINI_API_KEY", "fake-key")
    with (
        client,
        patch("app.services.pronunciation.whisper_available", return_value=False),
        patch.object(GeminiClient, "transcribe_audio", fake_transcribe),
    ):
        r_silent = client.post(
            "/api/speaking/evaluate",
            data={"target_text": "Guten Tag"},
            files={"audio": ("clip.ogg", b"fake-audio-bytes", "audio/ogg")},
        )
        assert r_silent.status_code == 200
        assert r_silent.json()["overall_score"] == 0
        assert seen_mimes == ["audio/ogg"]

    # WhisperModel loader must be cached with lru_cache
    assert hasattr(pronunciation, "_load_whisper_model")
    assert hasattr(pronunciation._load_whisper_model, "cache_clear")
    pronunciation._load_whisper_model.cache_clear()
    fake_cls = MagicMock(return_value=object())
    fake_mod = MagicMock(WhisperModel=fake_cls)
    with patch.dict("sys.modules", {"faster_whisper": fake_mod}):
        m1 = pronunciation._load_whisper_model()
        m2 = pronunciation._load_whisper_model()
        assert m1 is m2
        assert fake_cls.call_count == 1
    pronunciation._load_whisper_model.cache_clear()


def test_lookup_preserves_case_for_essen_and_weg_without_cache_collision(
    tmp_path: Path, monkeypatch
) -> None:
    client, db_path = _make_client(tmp_path, monkeypatch)
    monkeypatch.setattr(
        "app.services.lookup_service.httpx.get",
        MagicMock(side_effect=httpx.ConnectError("offline in unit test")),
    )
    with client:
        # Seed cache for lowercase "essen" first to verify uppercase "Essen" does not collide
        with get_connection(db_path) as conn:
            conn.execute(
                """
                INSERT INTO word_lookup_cache (
                    word_key, word, lemma, pos, article, plural,
                    en, vi, note_en, note_vi, source, updated_at
                )
                VALUES ('essen', 'essen', 'essen', 'verb', '', '', 'to eat', 'ăn', '', '', 'gemini', datetime('now'))
                """
            )
            conn.commit()

        r_noun = client.post("/api/lookup", json={"word": "  Essen.  "})
        assert r_noun.status_code == 200
        d_noun = r_noun.json()
        assert d_noun["word"] == "Essen"
        assert d_noun["article"] == "das"
        assert d_noun["pos"] == "noun"

        r_verb = client.post("/api/lookup", json={"word": "essen"})
        assert r_verb.status_code == 200
        d_verb = r_verb.json()
        assert d_verb["word"] == "essen"
        assert d_verb["pos"] == "verb"
        assert d_verb["article"] == ""

        r_weg_noun = client.post("/api/lookup", json={"word": "Weg"})
        assert r_weg_noun.status_code == 200
        assert r_weg_noun.json()["article"] == "der"
        assert r_weg_noun.json()["pos"] == "noun"

        r_weg_lower = client.post("/api/lookup", json={"word": "weg"})
        assert r_weg_lower.status_code == 200
        assert r_weg_lower.json()["article"] == ""
        assert r_weg_lower.json()["pos"] != "noun"


def test_habit_quiz_new_user_and_seen_learned_priority_and_complete(
    tmp_path: Path, monkeypatch
) -> None:
    client, db_path = _make_client(tmp_path, monkeypatch)
    with client:
        # 1. Brand-new A0 user with 0 history -> daily_survival cards
        r_new = client.get("/api/habit/quiz?count=3&stage=A1.1")
        assert r_new.status_code == 200
        q_new = r_new.json()
        assert len(q_new["items"]) == 3
        for card in q_new["items"]:
            assert card["seen_source"] == "daily_survival"
            assert len(card["options"]) == 4
            assert card["expected_answer"] in card["options"]
            assert card["question_en"] and card["question_vi"]
            assert card["en"] and card["vi"]

        # 2. Add immersion hit and learned mastery rows
        with get_connection(db_path) as conn:
            conn.execute(
                """
                INSERT INTO user_vocab_mastery (vocab_id, repetitions, interval_days, ease_factor, mastery_score, attempts, correct_count)
                VALUES ('v_tuer', 1, 1.0, 2.5, 0.5, 1, 1)
                """
            )
            conn.execute(
                """
                INSERT INTO immersion_vocab_hits (lemma, article, plural, en, vi, example_de, example_en, example_vi, hit_count, last_seen_at)
                VALUES ('Pfand', 'das', 'die Pfänder', 'bottle deposit', 'tiền cược vỏ chai', 'Ich bringe das Pfand zurück.', 'I return the bottle deposit.', 'Tôi trả vỏ chai lấy tiền cược.', 5, datetime('now'))
                """
            )
            conn.commit()

        r_seen = client.get("/api/habit/quiz?count=3&stage=A1.1")
        assert r_seen.status_code == 200
        items = r_seen.json()["items"]
        assert len(items) == 3
        sources = {c["seen_source"] for c in items}
        assert "learned" in sources or "seen_in_media" in sources
        for card in items:
            if card["prompt_type"] == "article_mc" and card["article"]:
                art = card["article"].lower()
                assert not card["prompt_de"].lower().startswith(f"{art} ")
                assert f" {art} " not in f" {card['prompt_de'].lower()} "

        # 3. Complete habit quiz -> updates SRS and increments snooze counter
        vocab_ids = [c["vocab_id"] for c in items if c["vocab_id"]]
        r_comp = client.post(
            "/api/habit/complete",
            json={"vocab_ids": vocab_ids, "correct_count": 3, "source": "extension"},
        )
        assert r_comp.status_code == 200
        cdata = r_comp.json()
        assert cdata["updated_count"] >= 1
        assert cdata["words_completed_since_snooze"] == 3
        assert cdata["required_snooze_words"] == REQUIRED_SNOOZE_WORDS

        # Now snooze succeeds strictly from server-side state
        s_ok = client.post("/api/daemon/snooze", json={"minutes": 15, "words_completed": 0})
        assert s_ok.status_code == 200
        assert s_ok.json()["accepted"] is True

        # 4. Wordlist endpoint
        r_wl = client.get("/api/habit/wordlist?limit=40&stage=A1.1")
        assert r_wl.status_code == 200
        wl = r_wl.json()["items"]
        assert 1 <= len(wl) <= 40
        assert all(
            {"lemma", "article", "en", "vi", "example_de", "seen_source"} <= set(w) for w in wl
        )
        assert any(w["seen_source"] in ("learned", "seen_in_media") for w in wl)


def test_survival_seed_pack_present_and_idempotent(tmp_path: Path) -> None:
    db_path = tmp_path / "survival.db"
    init_db(db_path)
    with get_connection(db_path) as conn:
        seed_database(conn)
        c1 = conn.execute("SELECT COUNT(*) FROM vocab_items").fetchone()[0]
        k1 = conn.execute("SELECT COUNT(*) FROM knowledge_items").fetchone()[0]
        seed_database(conn)
        c2 = conn.execute("SELECT COUNT(*) FROM vocab_items").fetchone()[0]
        k2 = conn.execute("SELECT COUNT(*) FROM knowledge_items").fetchone()[0]
        assert c1 == c2
        assert k1 == k2

        lemmas = {r["lemma"] for r in conn.execute("SELECT lemma FROM vocab_items").fetchall()}
        for expected in (
            "Pfand",
            "Kassenbon",
            "Kasse",
            "Bargeld",
            "EC-Karte",
            "Angebot",
            "Krankmeldung",
            "Anhang",
            "Rückmeldung",
            "Feierabend",
            "Anmeldung",
            "Bescheid",
            "Aktenzeichen",
            "Überweisung",
            "Mietvertrag",
            "Kündigung",
            "Krankenversicherung",
            "Gehaltsvorstellung",
            "Berufserfahrung",
            "Zusammenarbeit",
            "Arbeitsvertrag",
        ):
            assert expected in lemmas, f"Missing survival lemma: {expected}"

        cats = {
            r["category"]
            for r in conn.execute("SELECT DISTINCT category FROM knowledge_items").fetchall()
        }
        assert cats.issubset(set(KNOWLEDGE_CATEGORIES))
        assert k1 >= 46


def test_gemini_429_circuit_breaker_falls_back_to_openai_compatible(
    tmp_path: Path, monkeypatch
) -> None:
    fake_opencode = tmp_path / "opencode.json"
    fake_opencode.write_text(
        json.dumps(
            {
                "provider": {
                    "river": {
                        "options": {
                            "baseURL": "https://api.river.test/v1",
                            "apiKey": "river-test-key",
                        },
                        "models": {
                            "deepseek-ai/DeepSeek-V4.1-Flash": {},
                        },
                    }
                }
            }
        ),
        encoding="utf-8",
    )
    monkeypatch.setenv("GEMINI_API_KEY", "fake-gemini-key")
    monkeypatch.setenv("ALLOW_RIVER_FALLBACK", "1")
    monkeypatch.delenv("FALLBACK_LLM_BASE_URL", raising=False)
    monkeypatch.delenv("FALLBACK_LLM_API_KEY", raising=False)
    monkeypatch.delenv("FALLBACK_LLM_MODEL", raising=False)
    monkeypatch.setattr(gemini_mod, "_OPENCODE_CONFIG_PATH", fake_opencode)
    gemini_mod.reset_gemini_quota_cooldown()

    gemini_calls: list[str] = []
    fallback_calls: list[dict] = []

    def fake_post(url: str, **kwargs):
        req = httpx.Request("POST", url)
        if "generativelanguage.googleapis.com" in url:
            gemini_calls.append(url)
            resp = httpx.Response(429, request=req)
            raise httpx.HTTPStatusError("quota exceeded", request=req, response=resp)

        if "api.river.test/v1/chat/completions" in url:
            payload = kwargs.get("json", {})
            fallback_calls.append(payload)
            prompt = payload["messages"][0]["content"]
            if "Explain this German word" in prompt:
                content = json.dumps(
                    {
                        "lemma": "Feuertopf",
                        "pos": "noun",
                        "article": "der",
                        "plural": "die Feuertöpfe",
                        "en": "hot pot",
                        "vi": "lẩu",
                        "note_en": "Compound of Feuer and Topf.",
                        "note_vi": "Từ ghép của Feuer và Topf.",
                    }
                )
            else:
                content = json.dumps(
                    {
                        "translations": [
                            {
                                "i": 0,
                                "source": "Let's eat hot pot!",
                                "de": "Lass uns Feuertopf essen!",
                                "en": "Let's eat hot pot!",
                                "vi": "Cùng ăn lẩu nào!",
                            }
                        ]
                    }
                )
            return httpx.Response(
                200,
                request=req,
                json={"choices": [{"message": {"content": content}}]},
            )
        raise AssertionError(f"Unexpected URL: {url}")

    monkeypatch.setattr("app.services.gemini_client.httpx.post", fake_post)
    client = GeminiClient()
    assert client.is_enabled() is True

    # Call 1: tries Gemini models (all 429), trips cooldown, succeeds via Tier 2
    word = client.lookup_word("Feuertopf")
    assert word is not None
    assert word["lemma"] == "Feuertopf"
    assert word["article"] == "der"
    assert word["plural"] == "die Feuertöpfe"
    assert word["en"] == "hot pot"
    assert word["vi"] == "lẩu"
    first_gemini_count = len(gemini_calls)
    assert first_gemini_count == 3
    assert len(fallback_calls) == 1
    assert fallback_calls[0]["model"] == "deepseek-ai/DeepSeek-V4.1-Flash"

    # Call 2: cooldown active -> 0 new Gemini HTTP calls, jumps straight to Tier 2
    translated = client.translate_to_trilingual_batch(
        [{"source": "Let's eat hot pot!", "source_lang": "en"}]
    )
    assert len(gemini_calls) == first_gemini_count
    assert len(fallback_calls) == 2
    assert translated == {
        "Let's eat hot pot!": {
            "de": "Lass uns Feuertopf essen!",
            "en": "Let's eat hot pot!",
            "vi": "Cùng ăn lẩu nào!",
        }
    }

    gemini_mod.reset_gemini_quota_cooldown()


def test_lookup_word_falls_back_to_wiktionary_and_mymemory_without_ai(
    tmp_path: Path, monkeypatch
) -> None:
    db_path = tmp_path / "wikt.db"
    init_db(db_path)
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.delenv("FALLBACK_LLM_BASE_URL", raising=False)
    monkeypatch.delenv("FALLBACK_LLM_API_KEY", raising=False)
    monkeypatch.delenv("FALLBACK_LLM_MODEL", raising=False)

    wikitext = (
        "== Feuertopf ({{Sprache|Deutsch}}) ==\n"
        "=== {{Wortart|Substantiv|Deutsch}}, {{m}} ===\n"
        "{{Deutsch Substantiv Übersicht\n"
        "|Genus=m\n"
        "|Nominativ Singular=Feuertopf\n"
        "|Nominativ Plural=Feuertöpfe\n"
        "}}\n"
        "{{Ü-Tabelle|Ü-links=\n"
        "*{{en}}: {{Ü|en|hot pot}}\n"
        "}}\n"
    )
    called_urls: list[str] = []

    def fake_get(url: str, **kwargs):
        called_urls.append(url)
        req = httpx.Request("GET", url)
        if "de.wiktionary.org" in url:
            assert "User-Agent" in (kwargs.get("headers") or {})
            return httpx.Response(
                200,
                request=req,
                json={
                    "query": {
                        "pages": [
                            {
                                "title": "Feuertopf",
                                "revisions": [{"slots": {"main": {"content": wikitext}}}],
                            }
                        ]
                    }
                },
            )
        if "api.mymemory.translated.net" in url:
            params = kwargs.get("params") or {}
            assert params.get("langpair") == "de|vi"
            return httpx.Response(
                200,
                request=req,
                json={"responseStatus": 200, "responseData": {"translatedText": "lẩu"}},
            )
        raise AssertionError(f"Unexpected URL: {url}")

    monkeypatch.setattr("app.services.lookup_service.httpx.get", fake_get)
    offline_gemini = GeminiClient(api_key="")
    assert offline_gemini.is_enabled() is False

    with get_connection(db_path) as conn:
        result = lookup_word(conn, "Feuertopf", gemini=offline_gemini)
        assert result["lemma"] == "Feuertopf"
        assert result["pos"] == "noun"
        assert result["article"] == "der"
        assert result["plural"] == "die Feuertöpfe"
        assert result["en"] == "hot pot"
        assert result["vi"] == "lẩu"
        assert result["source"] == "wiktionary"

        # Second call hits SQLite cache without hitting network again
        cached = lookup_word(conn, "Feuertopf", gemini=offline_gemini)
        assert cached["source"] == "cache"
        assert cached["article"] == "der"
        assert cached["plural"] == "die Feuertöpfe"
        assert cached["en"] == "hot pot"
        assert cached["vi"] == "lẩu"

    assert any("de.wiktionary.org" in u for u in called_urls)
    assert any("api.mymemory.translated.net" in u for u in called_urls)
    assert len(called_urls) == 2


def test_de_placeholder_templates_purged_and_never_selected(tmp_path: Path) -> None:
    from app.services.pdf_ingestor import _persist_page_items

    db_path = tmp_path / "de_placeholder.db"
    init_db(db_path)
    with get_connection(db_path) as conn:
        seed_database(conn)

        # Insert untranslated textbook placeholder templates (both EN and VI variants)
        conn.execute(
            """
            INSERT INTO exercise_templates (
                id, stage_code, concept_id, vocab_id, exercise_type,
                prompt_de, prompt_en, prompt_vi, expected_answer, expected_hint, options_json
            )
            VALUES (?, ?, ?, NULL, 'article_gender', ?, ?, ?, 'die', 'die Verben', '["der","die","das"]')
            """,
            (
                "tb_test_de_en",
                "A1.1",
                "a11_articles",
                "___ Verben",
                "Choose the article for 'Verben' ([DE] Verben)",
                "Chọn mạo từ cho 'Verben' (động từ)",
            ),
        )
        conn.execute(
            """
            INSERT INTO exercise_templates (
                id, stage_code, concept_id, vocab_id, exercise_type,
                prompt_de, prompt_en, prompt_vi, expected_answer, expected_hint, options_json
            )
            VALUES (?, ?, ?, NULL, 'article_gender', ?, ?, ?, 'die', 'die Endungen', '["der","die","das"]')
            """,
            (
                "tb_test_de_vi",
                "A1.1",
                "a11_articles",
                "___ Endungen",
                "Choose the article for 'Endungen' (endings)",
                "Chọn mạo từ cho 'Endungen' ([DE] Endungen)",
            ),
        )
        # Also remove all non-placeholder templates so selectors would be forced to pick [DE] if unguarded
        conn.execute("DELETE FROM exercise_templates WHERE id NOT LIKE 'tb_test_de_%'")
        conn.commit()

        # 1. Exercise engine must NEVER pick [DE] templates
        ex = get_next_exercise(conn, stage="A1.1", mode="practice", types=["article_gender"])
        assert "[DE]" not in ex["prompt_en"]
        assert "[DE]" not in ex["prompt_vi"]

        # 2. Exam service must NEVER pick [DE] templates
        exam = start_exam(conn, stage="A1.1", mode="mock_exam")
        for q in exam["questions"]:
            assert "[DE]" not in q["prompt_en"]
            assert "[DE]" not in q["prompt_vi"]

        # 3. seed_database must purge tb_% [DE] templates
        seed_database(conn)
        remaining = conn.execute(
            "SELECT id FROM exercise_templates WHERE id LIKE 'tb_test_de_%'"
        ).fetchall()
        assert remaining == []

        # 4. pdf_ingestor._persist_page_items must NOT insert [DE] exercise templates
        conn.execute(
            """
            INSERT OR IGNORE INTO textbook_sources (
                id, filename, file_path, file_sha256,
                default_stage_code, book_kind, total_pages, registered_at, updated_at
            )
            VALUES ('tbtest', 'tbtest.pdf', '/tmp/tbtest.pdf', '', 'A1.1', 'coursebook', 1, datetime('now'), datetime('now'))
            """
        )
        conn.execute(
            "INSERT OR IGNORE INTO textbook_pages (book_id, page_number, status) VALUES ('tbtest', 1, 'pending')"
        )
        _, _, ex_count = _persist_page_items(
            conn,
            book_id="tbtest",
            page_number=1,
            stage_code="A1.1",
            parsed={
                "concepts": [],
                "vocab": [
                    {
                        "lemma": "Verben",
                        "article": "die",
                        "en": "[DE] Verben",
                        "vi": "[DE] Verben",
                        "example_de": "Die Verben.",
                    }
                ],
                "exercises": [
                    {
                        "exercise_type": "article_gender",
                        "prompt_de": "___ Verben",
                        "prompt_en": "Choose the article for 'Verben' ([DE] Verben)",
                        "prompt_vi": "Chọn mạo từ cho 'Verben' ([DE] Verben)",
                        "expected_answer": "die",
                        "expected_hint": "die Verben",
                        "options": ["der", "die", "das"],
                        "_vocab_lemma": "Verben",
                        "_vocab_article": "die",
                    },
                    {
                        "exercise_type": "article_gender",
                        "prompt_de": "___ Tisch",
                        "prompt_en": "Choose the article for 'Tisch' (table)",
                        "prompt_vi": "Chọn mạo từ cho 'Tisch' (cái bàn)",
                        "expected_answer": "der",
                        "expected_hint": "der Tisch",
                        "options": ["der", "die", "das"],
                        "_vocab_lemma": "Tisch",
                        "_vocab_article": "der",
                    },
                ],
            },
            now="2026-12-29T12:00:00+00:00",
        )
        assert ex_count == 1
        bad_rows = conn.execute(
            "SELECT id FROM exercise_templates WHERE id LIKE 'tb_tbtest_%' AND (prompt_en LIKE '%[DE]%' OR prompt_vi LIKE '%[DE]%')"
        ).fetchall()
        assert bad_rows == []
