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


def _create_synthetic_pdf(path, pages: list[dict]) -> None:
    """Create a synthetic PDF using PyMuPDF.

    Each entry in `pages` can have:
      - `text`: string to draw on the page
      - `image`: bool (if True, embeds a tiny raster image with no text)
    """
    import pymupdf

    doc = pymupdf.open()
    for spec in pages:
        page = doc.new_page(width=595, height=842)
        text = spec.get("text")
        if text:
            page.insert_text((50, 72), text, fontsize=12)
        if spec.get("image"):
            pix = pymupdf.Pixmap(pymupdf.csRGB, pymupdf.IRect(0, 0, 64, 64), 0)
            pix.clear_with(240)
            page.insert_image(pymupdf.Rect(50, 100, 200, 250), pixmap=pix)
    doc.save(str(path))
    doc.close()


def _init_seeded_conn(tmp_path):
    from app.db import seed_database

    db_path = tmp_path / "test.db"
    init_db(db_path)
    conn = get_connection(db_path)
    seed_database(conn)
    return db_path, conn


def test_discover_registers_contiguous_zero_skip_ledger(tmp_path):
    from app.services.pdf_ingestor import discover_and_register_books, verify_ledger_integrity

    books_dir = tmp_path / "books"
    books_dir.mkdir()
    outside_pdf = tmp_path / "outside.pdf"
    _create_synthetic_pdf(outside_pdf, [{"text": "Secret"}])

    _create_synthetic_pdf(
        books_dir / "A1.1.pdf",
        [{"text": "Page 1"}, {"text": "Page 2"}, {"text": "Page 3"}],
    )
    _create_synthetic_pdf(
        books_dir / "Grammatikaktiv.pdf",
        [{"text": "Page 1"}, {"text": "Page 2"}],
    )
    (books_dir / "escape.pdf").symlink_to(outside_pdf)

    _, conn = _init_seeded_conn(tmp_path)
    try:
        res1 = discover_and_register_books(conn, books_dir=books_dir)
        book_ids = {b["book_id"] for b in res1["books"]}
        assert book_ids == {"a1-1", "grammatikaktiv"}
        assert "escape" not in book_ids

        a1_pages = [
            r["page_number"]
            for r in conn.execute(
                "SELECT page_number, status FROM textbook_pages WHERE book_id = ? ORDER BY page_number",
                ("a1-1",),
            ).fetchall()
        ]
        assert a1_pages == [1, 2, 3]
        gram_pages = [
            r["page_number"]
            for r in conn.execute(
                "SELECT page_number FROM textbook_pages WHERE book_id = ? ORDER BY page_number",
                ("grammatikaktiv",),
            ).fetchall()
        ]
        assert gram_pages == [1, 2]

        # Idempotent second scan
        res2 = discover_and_register_books(conn, books_dir=books_dir)
        assert {b["book_id"] for b in res2["books"]} == {"a1-1", "grammatikaktiv"}
        assert (
            conn.execute(
                "SELECT COUNT(*) FROM textbook_pages WHERE book_id = ?", ("a1-1",)
            ).fetchone()[0]
            == 3
        )
        integrity = verify_ledger_integrity(conn)
        assert integrity["valid"] is True
        assert all(b["missing_page_numbers"] == [] for b in integrity["books"])
    finally:
        conn.close()


def test_ingest_embedded_text_and_blank_no_content(tmp_path):
    from app.services.pdf_ingestor import (
        discover_and_register_books,
        get_page_detail,
        ingest_page,
    )

    books_dir = tmp_path / "books"
    books_dir.mkdir()
    _create_synthetic_pdf(
        books_dir / "A1.1.pdf",
        [
            {
                "text": (
                    "Kapitel 1: Im Cafe\n"
                    "Grammatik: Artikel im Nominativ\n"
                    "der Kaffee, -s\n"
                    "die Rechnung, -en\n"
                    "das Wasser\n"
                    "Ich trinke Kaffee im Cafe.\n"
                )
            },
            {},  # Blank page -> no_content
            {"image": True},  # Image-only page -> uses ocr_fn
        ],
    )

    _, conn = _init_seeded_conn(tmp_path)
    try:
        discover_and_register_books(conn, books_dir=books_dir)

        p1 = ingest_page(conn, "a1-1", 1)
        assert p1["status"] == "extracted"
        assert p1["extraction_method"] == "pymupdf_text"
        assert p1["concepts_count"] >= 1
        assert p1["vocab_count"] >= 3
        assert p1["exercises_count"] >= 1

        detail1 = get_page_detail(conn, "a1-1", 1)
        assert len(detail1["concepts"]) >= 1
        assert len(detail1["vocab"]) >= 3
        assert len(detail1["exercises"]) >= 1
        assert "Kapitel 1" in detail1["chapter_label"]

        p2 = ingest_page(conn, "a1-1", 2, ocr_fn=lambda _img: ("", "macos_vision"))
        assert p2["status"] == "no_content"

        def _fake_ocr(_img: bytes) -> tuple[str, str]:
            return (
                "Kapitel 2: Einkaufen\nder Apfel, -e\ndie Milch\nIch kaufe Milch.",
                "macos_vision",
            )

        p3 = ingest_page(conn, "a1-1", 3, ocr_fn=_fake_ocr)
        assert p3["status"] == "extracted"
        assert p3["extraction_method"] == "macos_vision"
        assert p3["vocab_count"] >= 2
    finally:
        conn.close()


def test_reingest_force_is_idempotent_no_duplicates(tmp_path):
    from app.services.pdf_ingestor import discover_and_register_books, ingest_page

    books_dir = tmp_path / "books"
    books_dir.mkdir()
    _create_synthetic_pdf(
        books_dir / "A1.1.pdf",
        [
            {
                "text": (
                    "Kapitel 1: Im Cafe\n"
                    "Grammatik: Artikel im Nominativ\n"
                    "der Kaffee, -s\n"
                    "die Rechnung, -en\n"
                    "das Wasser\n"
                )
            }
        ],
    )

    _, conn = _init_seeded_conn(tmp_path)
    try:
        discover_and_register_books(conn, books_dir=books_dir)
        ingest_page(conn, "a1-1", 1, force=True)

        counts_after_first = {
            "concepts": conn.execute("SELECT COUNT(*) FROM grammar_concepts").fetchone()[0],
            "vocab": conn.execute("SELECT COUNT(*) FROM vocab_items").fetchone()[0],
            "exercises": conn.execute("SELECT COUNT(*) FROM exercise_templates").fetchone()[0],
            "extractions": conn.execute("SELECT COUNT(*) FROM textbook_extractions").fetchone()[0],
        }

        ingest_page(conn, "a1-1", 1, force=True)
        counts_after_second = {
            "concepts": conn.execute("SELECT COUNT(*) FROM grammar_concepts").fetchone()[0],
            "vocab": conn.execute("SELECT COUNT(*) FROM vocab_items").fetchone()[0],
            "exercises": conn.execute("SELECT COUNT(*) FROM exercise_templates").fetchone()[0],
            "extractions": conn.execute("SELECT COUNT(*) FROM textbook_extractions").fetchone()[0],
        }
        assert counts_after_second == counts_after_first
    finally:
        conn.close()


def test_grammatikaktiv_stage_detection_and_fk_safety(tmp_path):
    from app.services.pdf_ingestor import (
        detect_page_stage,
        discover_and_register_books,
        ingest_page,
    )

    valid_stages = {"A1.1", "A1.2", "A2.1", "A2.2", "B1.1", "B1.2", "B2.1", "B2.2"}
    assert detect_page_stage("Niveau B1: Nebensätze mit weil", "A1.1", valid_stages) == "B1.1"
    assert detect_page_stage("Kapitel A2.2 Perfekt", "A1.1", valid_stages) == "A2.2"
    assert detect_page_stage("Niveau C2 Spezial", "A1.1", valid_stages) == "A1.1"

    books_dir = tmp_path / "books"
    books_dir.mkdir()
    _create_synthetic_pdf(
        books_dir / "Grammatikaktiv.pdf",
        [
            {"text": "Niveau B1\nGrammatik: Nebensätze\nder Satz, -e\n"},
            {"text": "Niveau C2\nGrammatik: Spezialregel\ndas Beispiel, -e\n"},
        ],
    )

    _, conn = _init_seeded_conn(tmp_path)
    try:
        discover_and_register_books(conn, books_dir=books_dir)
        p1 = ingest_page(conn, "grammatikaktiv", 1)
        p2 = ingest_page(conn, "grammatikaktiv", 2)
        assert p1["detected_stage_code"] == "B1.1"
        assert p2["detected_stage_code"] == "A1.1"
    finally:
        conn.close()


def test_batch_fault_isolation_and_retry_failed(tmp_path):
    from app.services.pdf_ingestor import (
        discover_and_register_books,
        ingest_book_batch,
        verify_ledger_integrity,
    )

    books_dir = tmp_path / "books"
    books_dir.mkdir()
    _create_synthetic_pdf(
        books_dir / "A1.1.pdf",
        [
            {"image": True},
            {"image": True},
            {"image": True},
        ],
    )

    _, conn = _init_seeded_conn(tmp_path)
    try:
        discover_and_register_books(conn, books_dir=books_dir)

        calls = {"n": 0}

        def _flaky_ocr(_img: bytes) -> tuple[str, str]:
            calls["n"] += 1
            if calls["n"] == 2:
                raise RuntimeError("ocr crash")
            return (f"Kapitel {calls['n']}\nder Tisch, -e\n", "macos_vision")

        batch1 = ingest_book_batch(conn, "a1-1", max_pages=3, ocr_fn=_flaky_ocr)
        assert batch1["processed"] == 3
        statuses = {
            r["page_number"]: (r["status"], r["error_message"])
            for r in conn.execute(
                "SELECT page_number, status, error_message FROM textbook_pages WHERE book_id = ?",
                ("a1-1",),
            ).fetchall()
        }
        assert statuses[1][0] == "extracted"
        assert statuses[2][0] == "failed"
        assert "ocr crash" in statuses[2][1]
        assert statuses[3][0] == "extracted"

        retry_calls = {"n": 0}

        def _fixed_ocr(_img: bytes) -> tuple[str, str]:
            retry_calls["n"] += 1
            return ("Kapitel 2\ndie Lampe, -n\n", "macos_vision")

        batch2 = ingest_book_batch(conn, "a1-1", max_pages=3, retry_failed=True, ocr_fn=_fixed_ocr)
        assert retry_calls["n"] == 1
        assert batch2["processed"] == 1
        assert batch2["book_summary"]["coverage_pct"] == 100.0

        integrity = verify_ledger_integrity(conn, book_id="a1-1")
        assert integrity["valid"] is True
        assert integrity["books"][0]["missing_page_numbers"] == []
    finally:
        conn.close()


def test_verify_ledger_integrity_detects_manual_gap(tmp_path):
    from app.services.pdf_ingestor import discover_and_register_books, verify_ledger_integrity

    books_dir = tmp_path / "books"
    books_dir.mkdir()
    _create_synthetic_pdf(
        books_dir / "A1.1.pdf",
        [{"text": "Page 1"}, {"text": "Page 2"}, {"text": "Page 3"}],
    )

    _, conn = _init_seeded_conn(tmp_path)
    try:
        discover_and_register_books(conn, books_dir=books_dir)
        conn.execute(
            "DELETE FROM textbook_pages WHERE book_id = ? AND page_number = ?",
            ("a1-1", 2),
        )
        conn.commit()
        integrity = verify_ledger_integrity(conn, book_id="a1-1")
        assert integrity["valid"] is False
        assert integrity["books"][0]["missing_page_numbers"] == [2]
    finally:
        conn.close()


def test_api_textbooks_scan_ledger_ingest_and_page_detail(tmp_path, monkeypatch):
    from fastapi.testclient import TestClient

    from app.main import app

    db_path = tmp_path / "api_test.db"
    books_dir = tmp_path / "books"
    books_dir.mkdir()
    _create_synthetic_pdf(
        books_dir / "A1.1.pdf",
        [
            {
                "text": (
                    "Kapitel 1: Im Cafe\n"
                    "Grammatik: Artikel im Nominativ\n"
                    "der Kaffee, -s\n"
                    "die Rechnung, -en\n"
                )
            },
            {},
            {"text": "Kapitel 2: Zuhause\ndas Zimmer\n"},
        ],
    )

    monkeypatch.setenv("DEUTSCH_DB_PATH", str(db_path))
    monkeypatch.setenv("DEUTSCH_BOOKS_DIR", str(books_dir))

    with TestClient(app) as client:
        scan_res = client.post("/api/textbooks/scan")
        assert scan_res.status_code == 200
        scan_data = scan_res.json()
        assert scan_data["total_books"] == 1
        assert scan_data["books"][0]["book_id"] == "a1-1"
        assert scan_data["books"][0]["pending_pages"] == 3

        list_res = client.get("/api/textbooks")
        assert list_res.status_code == 200
        assert list_res.json()["total_books"] == 1

        ingest_res = client.post("/api/textbooks/a1-1/ingest", json={"max_pages": 3})
        assert ingest_res.status_code == 200
        ingest_data = ingest_res.json()
        assert ingest_data["processed"] == 3
        assert ingest_data["book_summary"]["coverage_pct"] == 100.0
        assert ingest_data["book_summary"]["missing_gaps"] == 0

        ledger_res = client.get("/api/textbooks/a1-1/ledger?status=extracted")
        assert ledger_res.status_code == 200
        ledger_data = ledger_res.json()
        assert ledger_data["total_matching"] == 2
        assert [p["page_number"] for p in ledger_data["pages"]] == [1, 3]

        page_res = client.get("/api/textbooks/a1-1/pages/1")
        assert page_res.status_code == 200
        page_data = page_res.json()
        assert "Kapitel 1" in page_data["raw_text"]
        assert len(page_data["concepts"]) >= 1
        assert len(page_data["vocab"]) >= 2
        assert len(page_data["exercises"]) >= 1


def test_api_textbooks_error_bounds(tmp_path, monkeypatch):
    from fastapi.testclient import TestClient

    from app.main import app

    db_path = tmp_path / "api_err.db"
    books_dir = tmp_path / "books"
    books_dir.mkdir()
    _create_synthetic_pdf(books_dir / "A1.1.pdf", [{"text": "Kapitel 1\nder Hund\n"}])

    monkeypatch.setenv("DEUTSCH_DB_PATH", str(db_path))
    monkeypatch.setenv("DEUTSCH_BOOKS_DIR", str(books_dir))

    with TestClient(app) as client:
        assert client.post("/api/textbooks/scan").status_code == 200
        assert client.get("/api/textbooks/does-not-exist/ledger").status_code == 404
        assert client.get("/api/textbooks/a1-1/pages/0").status_code == 404
        assert client.get("/api/textbooks/a1-1/pages/999").status_code == 404
        assert client.post("/api/textbooks/a1-1/ingest", json={"max_pages": 100}).status_code == 422
        assert client.post("/api/textbooks/a1-1/ingest", json={"max_pages": 0}).status_code == 422
        assert (
            client.post(
                "/api/textbooks/a1-1/ingest", json={"start_page": 3, "end_page": 1}
            ).status_code
            == 422
        )
        assert client.get("/api/textbooks/a1-1/ledger?status=bogus").status_code == 422


def test_cli_scan_ingest_and_verify(tmp_path):
    from app import cli_ingest

    db_path = tmp_path / "cli_test.db"
    books_dir = tmp_path / "books"
    books_dir.mkdir()
    _create_synthetic_pdf(
        books_dir / "A1.1.pdf",
        [
            {"text": "Kapitel 1: Hallo\nder Name, -n\n"},
            {},
            {"text": "Kapitel 2: Zahlen\ndie Zahl, -en\n"},
        ],
    )

    # Scan only + --verify --strict-complete should exit 2 because pages are still pending
    rc_pending = cli_ingest.main(
        [
            "--db",
            str(db_path),
            "--books-dir",
            str(books_dir),
            "--scan",
            "--verify",
            "--strict-complete",
        ]
    )
    assert rc_pending == 2

    # Ingest all 3 pages + --verify --strict-complete should exit 0
    rc_complete = cli_ingest.main(
        [
            "--db",
            str(db_path),
            "--books-dir",
            str(books_dir),
            "--scan",
            "--book",
            "a1-1",
            "--pages",
            "1-3",
            "--verify",
            "--strict-complete",
        ]
    )
    assert rc_complete == 0
