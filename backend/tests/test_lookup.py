from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.db import get_connection, init_db
from app.main import app
from app.services.gemini_client import GeminiClient


def _make_client(tmp_path: Path, monkeypatch, *, gemini_key: str = "") -> tuple[TestClient, Path]:
    db_path = tmp_path / "lookup_test.db"
    monkeypatch.setenv("DEUTSCH_DB_PATH", str(db_path))
    if gemini_key:
        monkeypatch.setenv("GEMINI_API_KEY", gemini_key)
    else:
        monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    init_db(db_path)
    return TestClient(app), db_path


def test_word_lookup_cache_table_created(tmp_path: Path) -> None:
    db_path = tmp_path / "schema_test.db"
    init_db(db_path)
    with get_connection(db_path) as conn:
        row = conn.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND name='word_lookup_cache'"
        ).fetchone()
        assert row is not None


def test_lookup_known_local_noun_and_function_word(tmp_path: Path, monkeypatch) -> None:
    client, _db_path = _make_client(tmp_path, monkeypatch)

    resp_noun = client.post("/api/lookup", json={"word": "Kaffee"})
    assert resp_noun.status_code == 200
    data_noun = resp_noun.json()
    assert data_noun["lemma"] == "Kaffee"
    assert data_noun["article"] == "der"
    assert data_noun["pos"] == "noun"
    assert "coffee" in data_noun["en"].lower()
    assert "cà phê" in data_noun["vi"].lower()
    assert data_noun["source"] == "local"

    resp_conn = client.post("/api/lookup", json={"word": "aber"})
    assert resp_conn.status_code == 200
    data_conn = resp_conn.json()
    assert data_conn["en"].lower() == "but"
    assert data_conn["vi"].lower() == "nhưng"
    assert data_conn["source"] == "local"


def test_lookup_unknown_adjective_uses_gemini_then_hits_cache(tmp_path: Path, monkeypatch) -> None:
    client, db_path = _make_client(tmp_path, monkeypatch, gemini_key="fake-key")

    mocked_result = {
        "lemma": "müde",
        "pos": "adjective",
        "article": "",
        "plural": "",
        "en": "tired",
        "vi": "mệt mỏi",
        "note_en": "Common predicative adjective after sein.",
        "note_vi": "Tính từ phổ biến đứng sau động từ sein.",
    }

    with patch.object(GeminiClient, "lookup_word", return_value=mocked_result) as mock_lookup:
        first = client.post(
            "/api/lookup",
            json={
                "word": "müde",
                "sentence_de": "Ich bin heute müde.",
                "sentence_en": "I am tired today.",
                "sentence_vi": "Hôm nay tôi mệt.",
            },
        )
        assert first.status_code == 200
        d1 = first.json()
        assert d1["lemma"] == "müde"
        assert d1["pos"] == "adjective"
        assert d1["en"] == "tired"
        assert d1["vi"] == "mệt mỏi"
        assert d1["note_en"] == "Common predicative adjective after sein."
        assert d1["note_vi"] == "Tính từ phổ biến đứng sau động từ sein."
        assert d1["source"] == "gemini"
        assert mock_lookup.call_count == 1

        # Verify persisted in word_lookup_cache
        with get_connection(db_path) as conn:
            row = conn.execute(
                "SELECT word_key, source, en, vi FROM word_lookup_cache WHERE word_key = 'müde'"
            ).fetchone()
            assert row is not None
            assert row["source"] == "gemini"

        # Second call hits SQLite cache without calling Gemini again
        second = client.post("/api/lookup", json={"word": "müde"})
        assert second.status_code == 200
        d2 = second.json()
        assert d2["source"] == "cache"
        assert d2["en"] == "tired"
        assert d2["vi"] == "mệt mỏi"
        assert mock_lookup.call_count == 1


def test_lookup_empty_word_returns_422(tmp_path: Path, monkeypatch) -> None:
    client, _db_path = _make_client(tmp_path, monkeypatch)
    resp = client.post("/api/lookup", json={"word": "   "})
    assert resp.status_code == 422


def test_gemini_lookup_word_parses_json_response() -> None:
    gemini = GeminiClient(api_key="test-key")
    payload = {
        "candidates": [
            {
                "content": {
                    "parts": [
                        {
                            "text": (
                                '{"lemma": "müde", "pos": "adjective", "article": "", '
                                '"plural": "", "en": "tired", "vi": "mệt mỏi", '
                                '"note_en": "Used after sein.", "note_vi": "Dùng sau sein."}'
                            )
                        }
                    ]
                }
            }
        ]
    }

    class FakeResp:
        def raise_for_status(self) -> None:
            return None

        def json(self) -> dict:
            return payload

    with patch("app.services.gemini_client.httpx.post", return_value=FakeResp()):
        result = gemini.lookup_word("müde", "Ich bin müde.")

    assert result == {
        "lemma": "müde",
        "pos": "adjective",
        "article": "",
        "plural": "",
        "en": "tired",
        "vi": "mệt mỏi",
        "note_en": "Used after sein.",
        "note_vi": "Dùng sau sein.",
    }
