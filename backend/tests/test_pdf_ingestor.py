from __future__ import annotations

import json

import httpx

from app.db import get_connection, init_db
from app.services.gemini_client import GeminiClient


def test_textbook_ledger_tables_exist(tmp_path):
    db_path = tmp_path / "test.db"
    init_db(db_path)
    conn = get_connection(db_path)
    tables = {
        row["name"]
        for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()
    }
    assert {"textbook_sources", "textbook_pages", "textbook_extractions"} <= tables
    conn.close()


def test_gemini_extract_textbook_page_disabled_returns_none():
    client = GeminiClient(api_key="")
    assert (
        client.extract_textbook_page(
            b"img",
            book_name="A1.1.pdf",
            page_number=1,
            default_stage_code="A1.1",
        )
        is None
    )


def test_gemini_extract_textbook_page_parses_structured_json(monkeypatch):
    client = GeminiClient(api_key="fake-key")

    class _FakeResp:
        def __init__(self, payload: dict):
            self._payload = payload

        def raise_for_status(self) -> None:
            return None

        def json(self) -> dict:
            return self._payload

    valid_json = {
        "raw_text": "Kapitel 1: Im Café\nder Kaffee, -s",
        "chapter_label": "Kapitel 1: Im Café",
        "detected_stage_code": "A1.1",
        "has_learning_content": True,
        "concepts": [
            {
                "title_de": "Artikel im Nominativ",
                "title_en": "Articles in Nominative",
                "title_vi": "Mạo từ ở cách 1",
                "explanation_en": "Use der, die, das for singular nouns.",
                "explanation_vi": "Dùng der, die, das cho danh từ số ít.",
                "formula": "der / die / das + Nomen",
                "examples": ["Der Kaffee ist heiß."],
            }
        ],
        "vocab": [
            {
                "lemma": "Kaffee",
                "article": "der",
                "plural": "-s",
                "pos": "noun",
                "en": "coffee",
                "vi": "cà phê",
                "example_de": "Ich trinke Kaffee.",
                "example_en": "I drink coffee.",
                "example_vi": "Tôi uống cà phê.",
            }
        ],
        "exercises": [
            {
                "exercise_type": "article_gender",
                "prompt_de": "___ Kaffee ist heiß.",
                "prompt_en": "The coffee is hot.",
                "prompt_vi": "Cà phê nóng.",
                "expected_answer": "der",
                "expected_hint": "masculine noun",
                "options": ["der", "die", "das"],
            }
        ],
    }

    def _fake_post(*args, **kwargs):
        return _FakeResp(
            {"candidates": [{"content": {"parts": [{"text": json.dumps(valid_json)}]}}]}
        )

    monkeypatch.setattr(httpx, "post", _fake_post)
    result = client.extract_textbook_page(
        b"\xff\xd8\xff",
        book_name="A1.1.pdf",
        page_number=1,
        default_stage_code="A1.1",
    )
    assert result is not None
    assert result["chapter_label"] == "Kapitel 1: Im Café"
    assert result["detected_stage_code"] == "A1.1"
    assert result["has_learning_content"] is True
    assert len(result["concepts"]) == 1
    assert len(result["vocab"]) == 1
    assert len(result["exercises"]) == 1

    # Malformed JSON returns None safely
    monkeypatch.setattr(
        httpx,
        "post",
        lambda *a, **kw: _FakeResp(
            {"candidates": [{"content": {"parts": [{"text": "not-json"}]}}]}
        ),
    )
    assert (
        client.extract_textbook_page(
            b"\xff\xd8\xff",
            book_name="A1.1.pdf",
            page_number=1,
            default_stage_code="A1.1",
        )
        is None
    )

    # HTTP error returns None safely
    def _raise_http(*args, **kwargs):
        raise httpx.ConnectError("network down")

    monkeypatch.setattr(httpx, "post", _raise_http)
    assert (
        client.extract_textbook_page(
            b"\xff\xd8\xff",
            book_name="A1.1.pdf",
            page_number=1,
            default_stage_code="A1.1",
        )
        is None
    )
