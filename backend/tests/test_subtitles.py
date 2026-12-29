from pathlib import Path
from unittest.mock import MagicMock, patch

import httpx
from fastapi.testclient import TestClient

from app.db import get_connection, init_db
from app.main import app
from app.services.gemini_client import GeminiClient


def _make_client(tmp_path: Path, monkeypatch) -> tuple[TestClient, Path]:
    db_path = tmp_path / "subtitles_test.db"
    monkeypatch.setenv("DEUTSCH_DB_PATH", str(db_path))
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    return TestClient(app), db_path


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


def test_gemini_translate_subtitles_batch_preserves_completed_chunks_on_partial_failure() -> None:
    import json

    client = GeminiClient(api_key="test-key")
    lines = [f"Satz Nummer {i}." for i in range(26)]
    chunk1_translations = [
        {"de": line, "en": f"EN {i}", "vi": f"VI {i}"} for i, line in enumerate(lines[:25])
    ]

    class FakeResp:
        def __init__(self, text: str) -> None:
            self._text = text

        def raise_for_status(self) -> None:
            return None

        def json(self) -> dict:
            return {"candidates": [{"content": {"parts": [{"text": self._text}]}}]}

    valid_chunk1 = FakeResp(json.dumps({"translations": chunk1_translations}))

    # Case 1: chunk 2 raises network error
    with patch(
        "app.services.gemini_client.httpx.post",
        side_effect=[valid_chunk1, httpx.ConnectError("boom")],
    ):
        result = client.translate_subtitles_batch(lines)

    assert result is not None
    assert len(result) == 25
    assert result[lines[0]] == {"en": "EN 0", "vi": "VI 0"}
    assert result[lines[24]] == {"en": "EN 24", "vi": "VI 24"}

    # Case 2: chunk 2 returns malformed JSON
    with patch(
        "app.services.gemini_client.httpx.post",
        side_effect=[valid_chunk1, FakeResp("{not valid json")],
    ):
        result_bad_json = client.translate_subtitles_batch(lines)

    assert result_bad_json is not None
    assert len(result_bad_json) == 25

    # Case 3: all chunks fail -> returns None
    with patch(
        "app.services.gemini_client.httpx.post",
        side_effect=[httpx.ConnectError("fail 1"), httpx.ConnectError("fail 2")],
    ):
        assert client.translate_subtitles_batch(lines) is None


def test_enrich_subtitles_offline_annotates_nouns_and_builds_gloss(
    tmp_path: Path, monkeypatch
) -> None:
    client, _ = _make_client(tmp_path, monkeypatch)
    with client:
        resp = client.post(
            "/api/subtitles/enrich",
            json={
                "video_id": "abc123",
                "cues": [
                    {
                        "index": 0,
                        "start_ms": 0,
                        "end_ms": 2500,
                        "text_de": "Ich trinke Kaffee am Tisch.",
                    }
                ],
            },
        )
    assert resp.status_code == 200
    body = resp.json()
    assert body["video_id"] == "abc123"
    assert body["gemini_enabled"] is False
    cue = body["cues"][0]
    assert cue["translation_source"] == "offline_gloss"
    assert cue["text_en"].strip() != ""
    assert cue["text_vi"].strip() != ""

    tokens_by_text = {t["text"]: t for t in cue["tokens"]}
    assert tokens_by_text["Kaffee"]["is_noun"] is True
    assert tokens_by_text["Kaffee"]["article"] == "der"
    assert tokens_by_text["Kaffee"]["omitted_article"] is True
    assert tokens_by_text["Tisch"]["is_noun"] is True
    assert tokens_by_text["Tisch"]["article"] == "der"


def test_enrich_subtitles_preserves_youtube_tracks_and_handles_mixed(
    tmp_path: Path, monkeypatch
) -> None:
    client, _ = _make_client(tmp_path, monkeypatch)
    with client:
        resp = client.post(
            "/api/subtitles/enrich",
            json={
                "cues": [
                    {
                        "index": 0,
                        "start_ms": 0,
                        "end_ms": 1500,
                        "text_de": "Ich trinke Kaffee.",
                        "text_en": "I drink coffee.",
                        "text_vi": "Tôi uống cà phê.",
                    },
                    {
                        "index": 1,
                        "start_ms": 1500,
                        "end_ms": 3000,
                        "text_de": "Ich trinke Tee.",
                        "text_en": "I drink tea.",
                        "text_vi": "",
                    },
                ]
            },
        )
    assert resp.status_code == 200
    cues = resp.json()["cues"]
    assert cues[0]["text_en"] == "I drink coffee."
    assert cues[0]["text_vi"] == "Tôi uống cà phê."
    assert cues[0]["translation_source"] == "youtube"

    assert cues[1]["text_en"] == "I drink tea."
    assert cues[1]["text_vi"].strip() != ""
    assert cues[1]["translation_source"] == "mixed"


def test_enrich_subtitles_caches_gemini_and_upgrades_offline_gloss(
    tmp_path: Path, monkeypatch
) -> None:
    client, _ = _make_client(tmp_path, monkeypatch)
    payload = {
        "cues": [
            {
                "index": 0,
                "start_ms": 0,
                "end_ms": 2000,
                "text_de": "Der Tag ist schön.",
            }
        ]
    }
    with client:
        # 1. Offline call stores offline_gloss
        r1 = client.post("/api/subtitles/enrich", json=payload)
        assert r1.status_code == 200
        assert r1.json()["cues"][0]["translation_source"] == "offline_gloss"

        # 2. Gemini enabled upgrades cached offline_gloss -> gemini
        monkeypatch.setenv("GEMINI_API_KEY", "fake-key")
        with patch.object(
            GeminiClient,
            "translate_subtitles_batch",
            return_value={
                "Der Tag ist schön.": {
                    "en": "The day is beautiful.",
                    "vi": "Ngày hôm nay thật đẹp.",
                }
            },
        ) as mock_batch:
            r2 = client.post("/api/subtitles/enrich", json=payload)
        assert r2.status_code == 200
        assert mock_batch.call_count == 1
        c2 = r2.json()["cues"][0]
        assert c2["translation_source"] == "gemini"
        assert c2["text_en"] == "The day is beautiful."
        assert c2["text_vi"] == "Ngày hôm nay thật đẹp."

        # 3. Repeat call hits cache without invoking Gemini
        monkeypatch.delenv("GEMINI_API_KEY", raising=False)
        spy = MagicMock()
        with patch.object(GeminiClient, "translate_subtitles_batch", spy):
            r3 = client.post("/api/subtitles/enrich", json=payload)
        assert r3.status_code == 200
        assert spy.call_count == 0
        c3 = r3.json()["cues"][0]
        assert c3["translation_source"] == "cache"
        assert c3["text_en"] == "The day is beautiful."
        assert c3["text_vi"] == "Ngày hôm nay thật đẹp."


def test_enrich_subtitles_rejects_over_100_cues_and_handles_whitespace(
    tmp_path: Path, monkeypatch
) -> None:
    client, db_path = _make_client(tmp_path, monkeypatch)
    too_many = [
        {"index": i, "start_ms": i * 1000, "end_ms": (i + 1) * 1000, "text_de": f"Wort {i}"}
        for i in range(101)
    ]
    with client:
        r_422 = client.post("/api/subtitles/enrich", json={"cues": too_many})
        assert r_422.status_code == 422

        r_ws = client.post(
            "/api/subtitles/enrich",
            json={"cues": [{"index": 0, "start_ms": 0, "end_ms": 500, "text_de": "   "}]},
        )
        assert r_ws.status_code == 200
        ws_cue = r_ws.json()["cues"][0]
        assert ws_cue["tokens"] == []
        assert ws_cue["text_en"] == ""
        assert ws_cue["text_vi"] == ""
        assert ws_cue["translation_source"] == "none"

    with get_connection(db_path) as conn:
        count = conn.execute("SELECT COUNT(*) FROM subtitle_cache").fetchone()[0]
        assert count == 0


def test_save_vocab_inserts_new_word_and_deduplicates_idempotently(
    tmp_path: Path, monkeypatch
) -> None:
    client, db_path = _make_client(tmp_path, monkeypatch)
    word_payload = {
        "lemma": "Untertitel",
        "article": "der",
        "plural": "Untertitel",
        "en": "subtitle",
        "vi": "phụ đề",
        "example_de": "Der Untertitel hilft.",
    }
    with client:
        r1 = client.post("/api/vocab/save", json=word_payload)
        assert r1.status_code == 200
        d1 = r1.json()
        assert d1["already_saved"] is False
        vocab_id = d1["vocab_id"]
        assert vocab_id.startswith("yt_")
        assert d1["lemma"] == "Untertitel"
        assert d1["article"] == "der"

        with get_connection(db_path) as conn:
            v_row = conn.execute("SELECT * FROM vocab_items WHERE id = ?", (vocab_id,)).fetchone()
            assert v_row is not None
            m_row = conn.execute(
                "SELECT * FROM user_vocab_mastery WHERE vocab_id = ?", (vocab_id,)
            ).fetchone()
            assert m_row is not None
            assert m_row["next_review_at"] is not None

        # Duplicate check (case-insensitive)
        dup_payload = dict(word_payload, lemma="untertitel")
        r2 = client.post("/api/vocab/save", json=dup_payload)
        assert r2.status_code == 200
        d2 = r2.json()
        assert d2["already_saved"] is True
        assert d2["vocab_id"] == vocab_id

        with get_connection(db_path) as conn:
            cnt = conn.execute(
                "SELECT COUNT(*) FROM vocab_items WHERE lower(lemma) = 'untertitel'"
            ).fetchone()[0]
            assert cnt == 1

        # Invalid article and unknown stage_code -> 422
        assert (
            client.post("/api/vocab/save", json={**word_payload, "article": "xyz"}).status_code
            == 422
        )
        assert (
            client.post("/api/vocab/save", json={**word_payload, "stage_code": "C9"}).status_code
            == 422
        )


def test_cors_allows_youtube_and_chrome_extension(tmp_path: Path, monkeypatch) -> None:
    client, _ = _make_client(tmp_path, monkeypatch)
    with client:
        for origin in ("https://www.youtube.com", "chrome-extension://abcdef123456"):
            resp = client.options(
                "/api/subtitles/enrich",
                headers={
                    "Origin": origin,
                    "Access-Control-Request-Method": "POST",
                },
            )
            assert resp.status_code == 200
            assert resp.headers.get("access-control-allow-origin") == origin


def test_detect_caption_language_en_vi_de() -> None:
    from app.services.subtitle_service import detect_caption_language

    assert (
        detect_caption_language(
            "So today I'm putting that to the test by taking Japan's most popular foods"
        )
        == "en"
    )
    assert detect_caption_language("Hôm nay tôi thử món ăn ngon nhất ở Nhật") == "vi"
    assert detect_caption_language("Heute stelle ich das auf die Probe") == "de"
    assert detect_caption_language("Der Hund spielt im Park") == "de"
    assert detect_caption_language("Arbeit macht Spaß") == "de"
    assert detect_caption_language("Ich trinke Kaffee") == "de"


def test_gemini_translate_to_trilingual_batch_offline_and_parse() -> None:
    offline = GeminiClient(api_key="")
    assert (
        offline.translate_to_trilingual_batch([{"source": "Hello world", "source_lang": "en"}])
        is None
    )

    client = GeminiClient(api_key="test-key")
    fake_resp_body = {
        "candidates": [
            {
                "content": {
                    "parts": [
                        {
                            "text": (
                                '{"translations": [{'
                                '"source": "Today I test the food.", '
                                '"de": "Heute teste ich das Essen.", '
                                '"en": "Today I test the food.", '
                                '"vi": "Hôm nay tôi thử món ăn."'
                                "}]}"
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
            return fake_resp_body

    with patch("app.services.gemini_client.httpx.post", return_value=FakeResp()):
        result = client.translate_to_trilingual_batch(
            [{"source": "Today I test the food.", "source_lang": "en"}]
        )

    assert result == {
        "Today I test the food.": {
            "de": "Heute teste ich das Essen.",
            "en": "Today I test the food.",
            "vi": "Hôm nay tôi thử món ăn.",
        }
    }


def test_gemini_client_loads_dotenv_only_when_api_key_is_none(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.delenv("GEMINI_MODEL", raising=False)
    fake_env = tmp_path / ".env"
    fake_env.write_text(
        'GEMINI_API_KEY="from-dotenv-key"\nGEMINI_MODEL=gemini-2.5-pro\n',
        encoding="utf-8",
    )
    with patch("app.services.gemini_client._DOTENV_CANDIDATES", (fake_env,)):
        # Explicit empty string must NOT read .env
        explicit_empty = GeminiClient(api_key="")
        assert explicit_empty.is_enabled() is False

        # Default (api_key=None) reads .env fallback
        from_dotenv = GeminiClient()
        assert from_dotenv.is_enabled() is True
        assert from_dotenv.model == "gemini-2.5-pro"


def test_enrich_subtitles_english_cue_translates_annotates_and_caches(
    tmp_path: Path, monkeypatch
) -> None:
    client, _ = _make_client(tmp_path, monkeypatch)
    en_line = "So today I'm putting that to the test by drinking coffee at the table."
    de_line = "Heute trinke ich Kaffee am Tisch."
    vi_line = "Hôm nay tôi uống cà phê ở bàn."

    payload_explicit = {
        "cues": [
            {
                "index": 0,
                "start_ms": 0,
                "end_ms": 3000,
                "text_de": "",
                "text_en": en_line,
                "source_lang": "en",
            }
        ]
    }
    payload_auto_in_de = {
        "cues": [
            {
                "index": 0,
                "start_ms": 0,
                "end_ms": 3000,
                "text_de": en_line,
                "source_lang": "auto",
            }
        ]
    }

    with client:
        monkeypatch.setenv("GEMINI_API_KEY", "fake-key")
        with patch.object(
            GeminiClient,
            "translate_to_trilingual_batch",
            return_value={en_line: {"de": de_line, "en": en_line, "vi": vi_line}},
        ) as mock_batch:
            r1 = client.post("/api/subtitles/enrich", json=payload_explicit)

        assert r1.status_code == 200
        assert mock_batch.call_count == 1
        c1 = r1.json()["cues"][0]
        assert c1["translation_source"] == "gemini"
        assert c1["text_de"] == de_line
        assert c1["text_en"] == en_line
        assert c1["text_vi"] == vi_line
        tokens_by_text = {t["text"]: t for t in c1["tokens"]}
        assert tokens_by_text["Kaffee"]["is_noun"] is True
        assert tokens_by_text["Kaffee"]["article"] == "der"
        assert tokens_by_text["Tisch"]["is_noun"] is True
        assert tokens_by_text["Tisch"]["article"] == "der"

        # 2nd call with auto-detected English inside text_de hits SQLite cache
        spy = MagicMock()
        with patch.object(GeminiClient, "translate_to_trilingual_batch", spy):
            r2 = client.post("/api/subtitles/enrich", json=payload_auto_in_de)

        assert r2.status_code == 200
        assert spy.call_count == 0
        c2 = r2.json()["cues"][0]
        assert c2["translation_source"] == "cache"
        assert c2["text_de"] == de_line
        assert c2["text_en"] == en_line
        assert c2["text_vi"] == vi_line
        assert any(t["text"] == "Kaffee" and t["is_noun"] for t in c2["tokens"])


def test_enrich_subtitles_english_cue_offline_returns_needs_gemini(
    tmp_path: Path, monkeypatch
) -> None:
    client, db_path = _make_client(tmp_path, monkeypatch)
    en_line = "So today I'm putting that to the test by taking Japan's most popular foods"
    with client:
        resp = client.post(
            "/api/subtitles/enrich",
            json={
                "cues": [
                    {
                        "index": 0,
                        "start_ms": 0,
                        "end_ms": 3000,
                        "text_de": en_line,
                        "source_lang": "auto",
                    }
                ]
            },
        )
    assert resp.status_code == 200
    cue = resp.json()["cues"][0]
    assert cue["translation_source"] == "needs_gemini"
    assert cue["text_de"] == ""
    assert cue["text_en"] == en_line
    assert cue["text_vi"] == ""
    assert cue["tokens"] == []

    with get_connection(db_path) as conn:
        count = conn.execute("SELECT COUNT(*) FROM subtitle_cache").fetchone()[0]
        assert count == 0


def test_gemini_client_fails_over_on_429_503_and_skips_thought_parts() -> None:
    client = GeminiClient(api_key="test-key", model="gemini-3.5-flash-lite")
    called_urls: list[str] = []

    req_429 = httpx.Request("POST", "https://example.com")
    resp_429 = httpx.Response(429, request=req_429)
    resp_503 = httpx.Response(503, request=req_429)

    class FakeOkResp:
        status_code = 200

        def raise_for_status(self) -> None:
            return None

        def json(self) -> dict:
            return {
                "candidates": [
                    {
                        "content": {
                            "parts": [
                                {"text": "thinking about translation", "thought": True},
                                {
                                    "text": (
                                        '{"translations": [{'
                                        '"i": 0, '
                                        '"source": "Hello world", '
                                        '"de": "Hallo Welt!", '
                                        '"en": "Hello world!", '
                                        '"vi": "Xin chào thế giới!"'
                                        "}]}"
                                    )
                                },
                            ]
                        }
                    }
                ]
            }

    def fake_post(url: str, **kwargs):
        called_urls.append(url)
        if len(called_urls) == 1:
            raise httpx.HTTPStatusError("rate limited", request=req_429, response=resp_429)
        if len(called_urls) == 2:
            raise httpx.HTTPStatusError("overloaded", request=req_429, response=resp_503)
        return FakeOkResp()

    with patch("app.services.gemini_client.httpx.post", side_effect=fake_post):
        result = client.translate_to_trilingual_batch(
            [{"source": "Hello world!", "source_lang": "en"}]
        )

    assert len(called_urls) == 3
    assert "gemini-3.5-flash-lite" in called_urls[0]
    assert "gemini-3.1-flash-lite" in called_urls[1]
    assert "gemini-3-flash-preview" in called_urls[2]
    # Matched by index i=0 even though returned source omitted trailing "!"
    assert result == {
        "Hello world!": {
            "de": "Hallo Welt!",
            "en": "Hello world!",
            "vi": "Xin chào thế giới!",
        }
    }


def test_enrich_subtitles_returns_translation_unavailable_when_gemini_enabled_fails(
    tmp_path: Path, monkeypatch
) -> None:
    client, _ = _make_client(tmp_path, monkeypatch)
    monkeypatch.setenv("GEMINI_API_KEY", "fake-key")
    with client:
        with patch.object(
            GeminiClient,
            "translate_to_trilingual_batch",
            return_value=None,
        ):
            resp = client.post(
                "/api/subtitles/enrich",
                json={
                    "cues": [
                        {
                            "index": 0,
                            "start_ms": 0,
                            "end_ms": 2500,
                            "text_de": "",
                            "text_vi": "Hôm nay trời đẹp quá.",
                            "source_lang": "vi",
                        }
                    ]
                },
            )
    assert resp.status_code == 200
    body = resp.json()
    assert body["gemini_enabled"] is True
    assert body["cues"][0]["translation_source"] == "translation_unavailable"
