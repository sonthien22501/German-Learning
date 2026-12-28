from pathlib import Path
from unittest.mock import patch

from app.db import get_connection, init_db
from app.services.gemini_client import GeminiClient


def test_subtitle_cache_table_created(tmp_path: Path) -> None:
    db_path = tmp_path / "test.db"
    init_db(db_path)
    with get_connection(db_path) as conn:
        row = conn.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND name='subtitle_cache'"
        ).fetchone()
        assert row is not None


def test_gemini_translate_subtitles_batch_offline_returns_none() -> None:
    client = GeminiClient(api_key="")
    assert client.translate_subtitles_batch(["Ich lerne Deutsch."]) is None


def test_gemini_translate_subtitles_batch_parses_json_response() -> None:
    client = GeminiClient(api_key="test-key")
    fake_resp_body = {
        "candidates": [
            {
                "content": {
                    "parts": [
                        {
                            "text": '{"translations": [{"de": "Ich lerne Deutsch.", "en": "I am learning German.", "vi": "Tôi đang học tiếng Đức."}]}'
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
            return fake_resp_body

    with patch("app.services.gemini_client.httpx.post", return_value=FakeResp()):
        result = client.translate_subtitles_batch(["Ich lerne Deutsch."])
    assert result == {
        "Ich lerne Deutsch.": {
            "en": "I am learning German.",
            "vi": "Tôi đang học tiếng Đức.",
        }
    }
