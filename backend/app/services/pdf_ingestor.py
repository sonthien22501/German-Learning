from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import sqlite3
import subprocess
import sys
import tempfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

import pymupdf

from app.nlp.german_tagger import annotate_german_text
from app.services.gemini_client import GeminiClient
from app.services.subtitle_service import _OFFLINE_GLOSS_WORDS

VALID_PAGE_STATUSES = {"pending", "extracted", "no_content", "failed"}

_CEFR_SUBSTAGE_RE = re.compile(r"\b([AB][12]\.[12])\b", re.IGNORECASE)
_CEFR_COARSE_RE = re.compile(r"\b([AB][12])\b", re.IGNORECASE)
_CHAPTER_RE = re.compile(
    r"^\s*((?:Kapitel|Lektion|Einheit|Modul|Übung|Thema)\b[^\n]{0,110})",
    re.IGNORECASE | re.MULTILINE,
)
_ARTICLE_NOUN_RE = re.compile(
    r"\b(der|die|das)\s+([A-ZÄÖÜ][a-zäöüß]{2,})(?:\s*,\s*(¨?-[a-zäöüß]+))?",
    re.UNICODE,
)
_GRAMMAR_KEYWORD_RE = re.compile(
    r"\b(Grammatik|Regel|Nominativ|Akkusativ|Dativ|Genitiv|Perfekt|Präteritum|"
    r"Modalverben|Nebensätze|Wechselpräpositionen|Konjunktiv|Passiv|Artikel|"
    r"Verben|Adjektive|Pronomen|Satzbau|Trennbare)\b",
    re.IGNORECASE,
)
_NOUN_STOPLIST = {
    "Kapitel",
    "Lektion",
    "Einheit",
    "Modul",
    "Übung",
    "Thema",
    "Grammatik",
    "Seite",
    "Niveau",
    "Beispiel",
    "Regel",
    "Lösung",
    "Aufgabe",
}

_MACOS_VISION_SWIFT = r"""
import Foundation
import Vision
import AppKit

guard CommandLine.arguments.count > 1 else { exit(2) }
let path = CommandLine.arguments[1]
guard let nsImage = NSImage(contentsOfFile: path),
      let cgImage = nsImage.cgImage(forProposedRect: nil, context: nil, hints: nil) else {
    exit(3)
}

let request = VNRecognizeTextRequest()
request.recognitionLevel = .accurate
request.recognitionLanguages = ["de-DE", "en-US"]
request.usesLanguageCorrection = true

let handler = VNImageRequestHandler(cgImage: cgImage, options: [:])
do {
    try handler.perform([request])
    let lines = (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }
    print(lines.joined(separator: "\n"))
} catch {
    fputs("vision error: \(error)\n", stderr)
    exit(4)
}
"""

_VISION_BIN_PATH = Path(tempfile.gettempdir()) / "deutsch-vision-ocr-v1"
_VISION_BUILD_FAILED = False
_TESSERACT_LANG: str | None = None


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _slugify(value: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", value.lower()).strip("-")
    return slug or "item"


def resolve_books_dir(override: str | Path | None = None) -> Path:
    if override is not None and str(override).strip():
        return Path(override)
    env_dir = os.environ.get("DEUTSCH_BOOKS_DIR", "").strip()
    if env_dir:
        return Path(env_dir)
    return Path(__file__).resolve().parents[3] / "German"


def infer_book_metadata(filename: str) -> tuple[str, str, str]:
    stem = Path(filename).stem.strip()
    lower = stem.lower()
    if "grammatik" in lower:
        book_id = "grammatikaktiv" if "aktiv" in lower else _slugify(stem)
        return (book_id, "A1.1", "grammar_workbook")

    sub_match = _CEFR_SUBSTAGE_RE.search(stem)
    if sub_match:
        stage = sub_match.group(1).upper()
        book_id = stage.lower().replace(".", "-")
        return (book_id, stage, "coursebook")

    coarse_match = _CEFR_COARSE_RE.search(stem)
    if coarse_match:
        coarse = coarse_match.group(1).upper()
        stage = f"{coarse}.1"
        book_id = stage.lower().replace(".", "-")
        return (book_id, stage, "coursebook")

    return (_slugify(stem), "A1.1", "coursebook")


def detect_page_stage(text: str, default_stage_code: str, valid_stages: set[str]) -> str:
    fallback = default_stage_code if default_stage_code in valid_stages else "A1.1"
    if not text:
        return fallback

    sub_match = _CEFR_SUBSTAGE_RE.search(text)
    if sub_match:
        candidate = sub_match.group(1).upper()
        if candidate in valid_stages:
            return candidate

    coarse_match = _CEFR_COARSE_RE.search(text)
    if coarse_match:
        candidate = f"{coarse_match.group(1).upper()}.1"
        if candidate in valid_stages:
            return candidate

    return fallback


def _ensure_vision_binary() -> Path | None:
    global _VISION_BUILD_FAILED
    if sys.platform != "darwin" or _VISION_BUILD_FAILED:
        return None
    if _VISION_BIN_PATH.is_file() and os.access(_VISION_BIN_PATH, os.X_OK):
        return _VISION_BIN_PATH
    swiftc = shutil.which("swiftc")
    if not swiftc:
        _VISION_BUILD_FAILED = True
        return None
    try:
        with tempfile.NamedTemporaryFile("w", suffix=".swift", delete=False) as src_file:
            src_file.write(_MACOS_VISION_SWIFT)
            src_path = Path(src_file.name)
        try:
            proc = subprocess.run(
                [swiftc, "-O", str(src_path), "-o", str(_VISION_BIN_PATH)],
                capture_output=True,
                text=True,
                timeout=45,
                check=False,
            )
            if proc.returncode == 0 and _VISION_BIN_PATH.is_file():
                return _VISION_BIN_PATH
        finally:
            src_path.unlink(missing_ok=True)
    except Exception:
        pass
    _VISION_BUILD_FAILED = True
    return None


def _run_macos_vision_ocr(image_bytes: bytes) -> tuple[str, str] | None:
    bin_path = _ensure_vision_binary()
    if bin_path is None:
        return None
    tmp_img = None
    try:
        with tempfile.NamedTemporaryFile("wb", suffix=".png", delete=False) as f:
            f.write(image_bytes)
            tmp_img = Path(f.name)
        proc = subprocess.run(
            [str(bin_path), str(tmp_img)],
            capture_output=True,
            text=True,
            timeout=30,
            check=False,
        )
        if proc.returncode == 0:
            return (proc.stdout.strip(), "macos_vision")
    except Exception:
        return None
    finally:
        if tmp_img is not None:
            tmp_img.unlink(missing_ok=True)
    return None


def _resolve_tesseract_lang() -> str | None:
    global _TESSERACT_LANG
    if _TESSERACT_LANG is not None:
        return _TESSERACT_LANG or None
    tess = shutil.which("tesseract")
    if not tess:
        _TESSERACT_LANG = ""
        return None
    try:
        proc = subprocess.run(
            [tess, "--list-langs"],
            capture_output=True,
            text=True,
            timeout=10,
            check=False,
        )
        langs = {ln.strip() for ln in (proc.stdout + "\n" + proc.stderr).splitlines()}
        _TESSERACT_LANG = "deu+eng" if "deu" in langs else "eng"
    except Exception:
        _TESSERACT_LANG = "eng"
    return _TESSERACT_LANG


def run_local_ocr(image_bytes: bytes) -> tuple[str, str]:
    if not image_bytes:
        return ("", "none")

    vision_res = _run_macos_vision_ocr(image_bytes)
    if vision_res is not None:
        return vision_res

    tess = shutil.which("tesseract")
    lang = _resolve_tesseract_lang()
    if tess and lang:
        tmp_img = None
        try:
            with tempfile.NamedTemporaryFile("wb", suffix=".png", delete=False) as f:
                f.write(image_bytes)
                tmp_img = Path(f.name)
            proc = subprocess.run(
                [tess, str(tmp_img), "stdout", "-l", lang],
                capture_output=True,
                text=True,
                timeout=30,
                check=False,
            )
            if proc.returncode == 0:
                return (proc.stdout.strip(), "tesseract")
        except Exception:
            pass
        finally:
            if tmp_img is not None:
                tmp_img.unlink(missing_ok=True)

    return ("", "none")


def _extract_sentences(text: str) -> list[str]:
    sentences: list[str] = []
    for raw_line in text.splitlines():
        line = " ".join(raw_line.split())
        if len(line) < 8:
            continue
        for part in re.split(r"(?<=[.!?])\s+", line):
            p = part.strip()
            if len(p) >= 8 and any(ch.isalpha() for ch in p):
                sentences.append(p)
    return sentences


def parse_page_text_offline(
    text: str,
    *,
    book_id: str,
    page_number: int,
    stage_code: str,
    book_kind: str,
) -> dict[str, Any]:
    cleaned = text.strip()
    alpha_count = sum(1 for ch in cleaned if ch.isalpha())
    if alpha_count < 4:
        return {
            "raw_text": cleaned,
            "chapter_label": "",
            "has_learning_content": False,
            "concepts": [],
            "vocab": [],
            "exercises": [],
        }

    lines = [ln.strip() for ln in cleaned.splitlines() if ln.strip()]
    chapter_match = _CHAPTER_RE.search(cleaned)
    chapter_label = chapter_match.group(1).strip()[:120] if chapter_match else ""
    if not chapter_label and lines and len(lines[0]) <= 80:
        chapter_label = lines[0]

    # Build lookup from German tagger (which includes seeded vocab) + offline gloss map.
    annotated = annotate_german_text(cleaned)
    tagger_gloss: dict[str, tuple[str, str, str]] = {}
    for tok in annotated.get("tokens", []):
        if tok.get("is_noun") and tok.get("lemma"):
            tagger_gloss[tok["lemma"].lower()] = (
                str(tok.get("en") or ""),
                str(tok.get("vi") or ""),
                str(tok.get("plural") or ""),
            )

    sentences = _extract_sentences(cleaned)

    # Extract explicit article + noun pairs.
    vocab: list[dict[str, Any]] = []
    seen_vocab: set[tuple[str, str]] = set()
    for match in _ARTICLE_NOUN_RE.finditer(cleaned):
        article = match.group(1).lower()
        lemma = match.group(2).strip()
        plural = (match.group(3) or "").strip()
        if lemma in _NOUN_STOPLIST:
            continue
        key = (lemma.lower(), article)
        if key in seen_vocab:
            continue
        seen_vocab.add(key)

        en_gloss, vi_gloss, tagger_plural = tagger_gloss.get(lemma.lower(), ("", "", ""))
        if not en_gloss or not vi_gloss:
            offline = _OFFLINE_GLOSS_WORDS.get(lemma.lower())
            if offline:
                en_gloss = en_gloss or offline[0]
                vi_gloss = vi_gloss or offline[1]
        if not plural and tagger_plural:
            plural = tagger_plural

        # shortcut: offline heuristic falls back to "[DE] <lemma>" when not in local gloss; upgrade via Gemini Vision enrichment when enabled
        en_val = en_gloss or f"[DE] {lemma}"
        vi_val = vi_gloss or f"[DE] {lemma}"

        example_de = next(
            (s for s in sentences if re.search(rf"\b{re.escape(lemma)}\b", s)),
            f"{article.capitalize()} {lemma}.",
        )
        vocab.append(
            {
                "lemma": lemma,
                "article": article,
                "plural": plural,
                "pos": "noun",
                "en": en_val,
                "vi": vi_val,
                "example_de": example_de,
                "example_en": "",
                "example_vi": "",
            }
        )

    # Extract grammar concepts when grammar markers appear or for grammar workbooks.
    concepts: list[dict[str, Any]] = []
    grammar_lines = [ln for ln in lines if _GRAMMAR_KEYWORD_RE.search(ln)]
    if grammar_lines or (book_kind == "grammar_workbook" and len(lines) >= 2):
        title_de = (grammar_lines[0] if grammar_lines else chapter_label or f"Seite {page_number}")[
            :120
        ]
        formula = next(
            (ln for ln in lines if any(sym in ln for sym in ("+", "=", "->", "→", "/"))),
            "",
        )
        explanation_lines = [ln for ln in lines[:6] if ln != title_de][:3]
        explanation = " ".join(explanation_lines) or title_de
        concepts.append(
            {
                "title_de": title_de,
                "title_en": f"Textbook Grammar ({stage_code} p.{page_number}): {title_de}",
                "title_vi": f"Ngữ pháp giáo trình ({stage_code} tr.{page_number}): {title_de}",
                "explanation_en": explanation,
                "explanation_vi": explanation,
                "formula": formula[:160],
                "examples": sentences[:3],
            }
        )

    # Generate deterministic article-gender exercises from extracted nouns.
    exercises: list[dict[str, Any]] = []
    for item in vocab[:5]:
        lemma = item["lemma"]
        article = item["article"]
        exercises.append(
            {
                "exercise_type": "article_gender",
                "prompt_de": f"___ {lemma}",
                "prompt_en": f"Choose the article for '{lemma}' ({item['en']})",
                "prompt_vi": f"Chọn mạo từ cho '{lemma}' ({item['vi']})",
                "expected_answer": article,
                "expected_hint": f"{article} {lemma}",
                "options": ["der", "die", "das"],
                "_vocab_lemma": lemma,
                "_vocab_article": article,
            }
        )

    return {
        "raw_text": cleaned,
        "chapter_label": chapter_label,
        "has_learning_content": True,
        "concepts": concepts,
        "vocab": vocab,
        "exercises": exercises,
    }


def _file_sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def _get_valid_stages(conn: sqlite3.Connection) -> set[str]:
    return {row["code"] for row in conn.execute("SELECT code FROM stages").fetchall()}


def _build_book_summary(conn: sqlite3.Connection, book_id: str) -> dict[str, Any]:
    book = conn.execute("SELECT * FROM textbook_sources WHERE id = ?", (book_id,)).fetchone()
    if book is None:
        raise KeyError(f"Book {book_id!r} not found")

    counts_rows = conn.execute(
        """
        SELECT status, COUNT(*) AS cnt,
               COALESCE(SUM(concepts_count), 0) AS concepts,
               COALESCE(SUM(vocab_count), 0) AS vocab,
               COALESCE(SUM(exercises_count), 0) AS exercises
        FROM textbook_pages
        WHERE book_id = ?
        GROUP BY status
        """,
        (book_id,),
    ).fetchall()
    status_counts = {"pending": 0, "extracted": 0, "no_content": 0, "failed": 0}
    total_concepts = 0
    total_vocab = 0
    total_exercises = 0
    for r in counts_rows:
        st = r["status"]
        if st in status_counts:
            status_counts[st] = int(r["cnt"])
        total_concepts += int(r["concepts"])
        total_vocab += int(r["vocab"])
        total_exercises += int(r["exercises"])

    total_pages = int(book["total_pages"])
    completed = status_counts["extracted"] + status_counts["no_content"]
    coverage_pct = round((completed / total_pages) * 100.0, 2) if total_pages > 0 else 0.0
    recorded_pages = sum(status_counts.values())
    missing_gaps = max(0, total_pages - recorded_pages)

    return {
        "book_id": book["id"],
        "filename": book["filename"],
        "default_stage_code": book["default_stage_code"],
        "book_kind": book["book_kind"],
        "total_pages": total_pages,
        "pending_pages": status_counts["pending"],
        "extracted_pages": status_counts["extracted"],
        "no_content_pages": status_counts["no_content"],
        "failed_pages": status_counts["failed"],
        "coverage_pct": coverage_pct,
        "missing_gaps": missing_gaps,
        "concepts_count": total_concepts,
        "vocab_count": total_vocab,
        "exercises_count": total_exercises,
        "registered_at": book["registered_at"],
        "updated_at": book["updated_at"],
    }


def discover_and_register_books(
    conn: sqlite3.Connection, books_dir: str | Path | None = None
) -> dict[str, Any]:
    root = resolve_books_dir(books_dir).resolve()
    valid_stages = _get_valid_stages(conn)
    now = _utc_now()

    if root.is_dir():
        for pdf_path in sorted(root.glob("*.pdf")):
            try:
                resolved = pdf_path.resolve(strict=True)
            except OSError:
                continue
            if not resolved.is_file() or not resolved.is_relative_to(root):
                continue

            doc = pymupdf.open(str(resolved))
            try:
                total_pages = len(doc)
            finally:
                doc.close()

            book_id, inferred_stage, book_kind = infer_book_metadata(pdf_path.name)
            stage_code = inferred_stage if inferred_stage in valid_stages else "A1.1"
            sha = _file_sha256(resolved)

            conn.execute(
                """
                INSERT INTO textbook_sources (
                    id, filename, file_path, file_sha256,
                    default_stage_code, book_kind, total_pages,
                    registered_at, updated_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                    filename = excluded.filename,
                    file_path = excluded.file_path,
                    file_sha256 = excluded.file_sha256,
                    default_stage_code = excluded.default_stage_code,
                    book_kind = excluded.book_kind,
                    total_pages = excluded.total_pages,
                    updated_at = excluded.updated_at
                """,
                (
                    book_id,
                    pdf_path.name,
                    str(resolved),
                    sha,
                    stage_code,
                    book_kind,
                    total_pages,
                    now,
                    now,
                ),
            )

            conn.executemany(
                """
                INSERT OR IGNORE INTO textbook_pages (book_id, page_number, status)
                VALUES (?, ?, 'pending')
                """,
                [(book_id, page_num) for page_num in range(1, total_pages + 1)],
            )

        conn.commit()

    return get_ledger_summary(conn, books_dir=root)


def _cleanup_page_extractions(conn: sqlite3.Connection, book_id: str, page_number: int) -> None:
    prefix = f"tb_{book_id}_p{page_number:04d}_"
    ex_rows = conn.execute(
        """
        SELECT item_id FROM textbook_extractions
        WHERE book_id = ? AND page_number = ? AND item_type = 'exercise'
        """,
        (book_id, page_number),
    ).fetchall()
    for r in ex_rows:
        if r["item_id"].startswith(prefix):
            conn.execute("DELETE FROM exercise_templates WHERE id = ?", (r["item_id"],))

    concept_rows = conn.execute(
        """
        SELECT item_id FROM textbook_extractions
        WHERE book_id = ? AND page_number = ? AND item_type = 'concept'
        """,
        (book_id, page_number),
    ).fetchall()
    for r in concept_rows:
        if r["item_id"].startswith(prefix):
            conn.execute("DELETE FROM grammar_concepts WHERE id = ?", (r["item_id"],))

    conn.execute(
        "DELETE FROM textbook_extractions WHERE book_id = ? AND page_number = ?",
        (book_id, page_number),
    )


def _fallback_concept_id(conn: sqlite3.Connection, stage_code: str) -> str | None:
    row = conn.execute(
        "SELECT id FROM grammar_concepts WHERE stage_code = ? ORDER BY order_index LIMIT 1",
        (stage_code,),
    ).fetchone()
    if row is not None:
        return str(row["id"])
    any_row = conn.execute(
        "SELECT id FROM grammar_concepts ORDER BY order_index LIMIT 1"
    ).fetchone()
    return str(any_row["id"]) if any_row is not None else None


def _persist_page_items(
    conn: sqlite3.Connection,
    *,
    book_id: str,
    page_number: int,
    stage_code: str,
    parsed: dict[str, Any],
    now: str,
) -> tuple[int, int, int]:
    concept_ids: list[str] = []
    for idx, c in enumerate(parsed.get("concepts", []), start=1):
        title_de = str(c.get("title_de") or "").strip()
        if not title_de:
            continue
        cid = f"tb_{book_id}_p{page_number:04d}_c{idx}"
        examples = c.get("examples") if isinstance(c.get("examples"), list) else []
        conn.execute(
            """
            INSERT INTO grammar_concepts (
                id, stage_code, title_de, title_en, title_vi,
                explanation_en, explanation_vi, formula, examples_json, order_index
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
                stage_code = excluded.stage_code,
                title_de = excluded.title_de,
                title_en = excluded.title_en,
                title_vi = excluded.title_vi,
                explanation_en = excluded.explanation_en,
                explanation_vi = excluded.explanation_vi,
                formula = excluded.formula,
                examples_json = excluded.examples_json
            """,
            (
                cid,
                stage_code,
                title_de,
                str(c.get("title_en") or title_de).strip(),
                str(c.get("title_vi") or title_de).strip(),
                str(c.get("explanation_en") or title_de).strip(),
                str(c.get("explanation_vi") or title_de).strip(),
                str(c.get("formula") or "").strip(),
                json.dumps([str(e) for e in examples], ensure_ascii=False),
                1000 + page_number * 10 + idx,
            ),
        )
        conn.execute(
            """
            INSERT OR IGNORE INTO textbook_extractions (book_id, page_number, item_type, item_id, created_at)
            VALUES (?, ?, 'concept', ?, ?)
            """,
            (book_id, page_number, cid, now),
        )
        concept_ids.append(cid)

    vocab_ids: list[str] = []
    vocab_lookup: dict[tuple[str, str], str] = {}
    for v in parsed.get("vocab", []):
        lemma = str(v.get("lemma") or "").strip()
        if not lemma:
            continue
        article_raw = v.get("article")
        article = str(article_raw).strip().lower() if article_raw else ""
        article_db = article if article in {"der", "die", "das"} else None

        existing = conn.execute(
            """
            SELECT id FROM vocab_items
            WHERE stage_code = ? AND lower(lemma) = lower(?) AND COALESCE(article, '') = ?
            LIMIT 1
            """,
            (stage_code, lemma, article_db or ""),
        ).fetchone()
        if existing is not None:
            vid = str(existing["id"])
        else:
            vid = f"tb_v_{book_id}_{_slugify(stage_code)}_{_slugify(article_db or 'x')}_{_slugify(lemma)}"
            conn.execute(
                """
                INSERT INTO vocab_items (
                    id, stage_code, lemma, article, plural, pos,
                    en, vi, example_de, example_en, example_vi
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                    plural = excluded.plural,
                    en = excluded.en,
                    vi = excluded.vi,
                    example_de = excluded.example_de,
                    example_en = excluded.example_en,
                    example_vi = excluded.example_vi
                """,
                (
                    vid,
                    stage_code,
                    lemma,
                    article_db,
                    str(v.get("plural") or "").strip(),
                    str(v.get("pos") or "noun").strip(),
                    str(v.get("en") or f"[DE] {lemma}").strip(),
                    str(v.get("vi") or f"[DE] {lemma}").strip(),
                    str(v.get("example_de") or f"{lemma}.").strip(),
                    str(v.get("example_en") or "").strip(),
                    str(v.get("example_vi") or "").strip(),
                ),
            )

        conn.execute(
            """
            INSERT OR IGNORE INTO textbook_extractions (book_id, page_number, item_type, item_id, created_at)
            VALUES (?, ?, 'vocab', ?, ?)
            """,
            (book_id, page_number, vid, now),
        )
        vocab_ids.append(vid)
        vocab_lookup[(lemma.lower(), article_db or "")] = vid

    exercise_ids: list[str] = []
    primary_concept_id = concept_ids[0] if concept_ids else _fallback_concept_id(conn, stage_code)
    if primary_concept_id is not None:
        for idx, ex in enumerate(parsed.get("exercises", []), start=1):
            prompt_de = str(ex.get("prompt_de") or "").strip()
            expected_answer = str(ex.get("expected_answer") or "").strip()
            prompt_en = str(ex.get("prompt_en") or prompt_de).strip()
            prompt_vi = str(ex.get("prompt_vi") or prompt_de).strip()
            if not prompt_de or not expected_answer or "[DE]" in prompt_en or "[DE]" in prompt_vi:
                continue
            eid = f"tb_{book_id}_p{page_number:04d}_e{idx}"
            v_lemma = str(ex.get("_vocab_lemma") or "").lower()
            v_article = str(ex.get("_vocab_article") or "").lower()
            linked_vid = vocab_lookup.get((v_lemma, v_article))
            options = ex.get("options") if isinstance(ex.get("options"), list) else []
            conn.execute(
                """
                INSERT INTO exercise_templates (
                    id, stage_code, concept_id, vocab_id, exercise_type,
                    prompt_de, prompt_en, prompt_vi, expected_answer, expected_hint, options_json
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                    stage_code = excluded.stage_code,
                    concept_id = excluded.concept_id,
                    vocab_id = excluded.vocab_id,
                    exercise_type = excluded.exercise_type,
                    prompt_de = excluded.prompt_de,
                    prompt_en = excluded.prompt_en,
                    prompt_vi = excluded.prompt_vi,
                    expected_answer = excluded.expected_answer,
                    expected_hint = excluded.expected_hint,
                    options_json = excluded.options_json
                """,
                (
                    eid,
                    stage_code,
                    primary_concept_id,
                    linked_vid,
                    str(ex.get("exercise_type") or "grammar_cloze").strip(),
                    prompt_de,
                    prompt_en,
                    prompt_vi,
                    expected_answer,
                    str(ex.get("expected_hint") or "").strip(),
                    json.dumps([str(o) for o in options], ensure_ascii=False),
                ),
            )
            conn.execute(
                """
                INSERT OR IGNORE INTO textbook_extractions (book_id, page_number, item_type, item_id, created_at)
                VALUES (?, ?, 'exercise', ?, ?)
                """,
                (book_id, page_number, eid, now),
            )
            exercise_ids.append(eid)

    return (len(concept_ids), len(vocab_ids), len(exercise_ids))


def ingest_page(
    conn: sqlite3.Connection,
    book_id: str,
    page_number: int,
    *,
    force: bool = False,
    use_gemini: bool = False,
    gemini_client: GeminiClient | None = None,
    ocr_fn: Callable[[bytes], tuple[str, str]] | None = None,
) -> dict[str, Any]:
    book = conn.execute("SELECT * FROM textbook_sources WHERE id = ?", (book_id,)).fetchone()
    if book is None:
        raise KeyError(f"Book {book_id!r} not found")

    total_pages = int(book["total_pages"])
    if page_number < 1 or page_number > total_pages:
        raise LookupError(f"Page {page_number} out of range 1..{total_pages}")

    existing_page = conn.execute(
        "SELECT * FROM textbook_pages WHERE book_id = ? AND page_number = ?",
        (book_id, page_number),
    ).fetchone()
    if (
        not force
        and existing_page is not None
        and existing_page["status"] in {"extracted", "no_content"}
    ):
        return dict(existing_page)

    valid_stages = _get_valid_stages(conn)
    default_stage = str(book["default_stage_code"])
    book_kind = str(book["book_kind"])
    file_path = Path(book["file_path"])
    now = _utc_now()

    try:
        if not file_path.is_file():
            raise FileNotFoundError(f"PDF file not found: {file_path}")

        doc = pymupdf.open(str(file_path))
        try:
            page = doc[page_number - 1]
            parsed: dict[str, Any] | None = None
            extraction_method = ""

            if use_gemini:
                client = gemini_client or GeminiClient()
                if client.is_enabled():
                    pix = page.get_pixmap(dpi=150)
                    jpeg_bytes = pix.tobytes("jpeg")
                    gemini_res = client.extract_textbook_page(
                        jpeg_bytes,
                        book_name=str(book["filename"]),
                        page_number=page_number,
                        default_stage_code=default_stage,
                        book_kind=book_kind,
                        mime_type="image/jpeg",
                    )
                    if gemini_res is not None:
                        parsed = gemini_res
                        extraction_method = "gemini_vision"

            if parsed is None:
                embedded = page.get_text("text").strip()
                alpha_embedded = sum(1 for ch in embedded if ch.isalpha())
                if alpha_embedded >= 10:
                    extraction_method = "pymupdf_text"
                    stage_for_parse = detect_page_stage(embedded, default_stage, valid_stages)
                    parsed = parse_page_text_offline(
                        embedded,
                        book_id=book_id,
                        page_number=page_number,
                        stage_code=stage_for_parse,
                        book_kind=book_kind,
                    )
                else:
                    has_visuals = bool(page.get_images() or page.get_drawings())
                    if ocr_fn is None and not has_visuals:
                        parsed = {
                            "raw_text": embedded,
                            "chapter_label": "",
                            "has_learning_content": False,
                            "concepts": [],
                            "vocab": [],
                            "exercises": [],
                        }
                        extraction_method = "pymupdf_blank"
                    else:
                        pix = page.get_pixmap(dpi=200)
                        png_bytes = pix.tobytes("png")
                        ocr_runner = ocr_fn or run_local_ocr
                        ocr_text, ocr_method = ocr_runner(png_bytes)
                        extraction_method = ocr_method or "ocr"
                        stage_for_parse = detect_page_stage(ocr_text, default_stage, valid_stages)
                        parsed = parse_page_text_offline(
                            ocr_text,
                            book_id=book_id,
                            page_number=page_number,
                            stage_code=stage_for_parse,
                            book_kind=book_kind,
                        )
        finally:
            doc.close()

        raw_text = str(parsed.get("raw_text") or "").strip()
        stage_hint = str(parsed.get("detected_stage_code") or "").strip()
        detected_stage = detect_page_stage(f"{stage_hint}\n{raw_text}", default_stage, valid_stages)
        chapter_label = str(parsed.get("chapter_label") or "").strip()[:120]
        page_hash = hashlib.sha256(raw_text.encode("utf-8")).hexdigest()[:16] if raw_text else ""

        if force:
            _cleanup_page_extractions(conn, book_id, page_number)

        has_content = bool(parsed.get("has_learning_content")) and bool(
            raw_text or parsed.get("concepts") or parsed.get("vocab") or parsed.get("exercises")
        )
        if has_content:
            c_cnt, v_cnt, e_cnt = _persist_page_items(
                conn,
                book_id=book_id,
                page_number=page_number,
                stage_code=detected_stage,
                parsed=parsed,
                now=now,
            )
            status = "extracted"
        else:
            c_cnt, v_cnt, e_cnt = (0, 0, 0)
            status = "no_content"

        conn.execute(
            """
            INSERT INTO textbook_pages (
                book_id, page_number, status, extraction_method,
                detected_stage_code, chapter_label, raw_text, page_hash,
                concepts_count, vocab_count, exercises_count, error_message, processed_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?)
            ON CONFLICT(book_id, page_number) DO UPDATE SET
                status = excluded.status,
                extraction_method = excluded.extraction_method,
                detected_stage_code = excluded.detected_stage_code,
                chapter_label = excluded.chapter_label,
                raw_text = excluded.raw_text,
                page_hash = excluded.page_hash,
                concepts_count = excluded.concepts_count,
                vocab_count = excluded.vocab_count,
                exercises_count = excluded.exercises_count,
                error_message = '',
                processed_at = excluded.processed_at
            """,
            (
                book_id,
                page_number,
                status,
                extraction_method,
                detected_stage,
                chapter_label,
                raw_text,
                page_hash,
                c_cnt,
                v_cnt,
                e_cnt,
                now,
            ),
        )
        conn.commit()
    except Exception as exc:
        conn.rollback()
        err_msg = str(exc)[:500]
        conn.execute(
            """
            INSERT INTO textbook_pages (
                book_id, page_number, status, error_message, processed_at
            )
            VALUES (?, ?, 'failed', ?, ?)
            ON CONFLICT(book_id, page_number) DO UPDATE SET
                status = 'failed',
                error_message = excluded.error_message,
                processed_at = excluded.processed_at
            """,
            (book_id, page_number, err_msg, now),
        )
        conn.commit()

    row = conn.execute(
        "SELECT * FROM textbook_pages WHERE book_id = ? AND page_number = ?",
        (book_id, page_number),
    ).fetchone()
    return dict(row)


def ingest_book_batch(
    conn: sqlite3.Connection,
    book_id: str,
    *,
    start_page: int | None = None,
    end_page: int | None = None,
    max_pages: int = 10,
    retry_failed: bool = False,
    force: bool = False,
    use_gemini: bool = False,
    gemini_client: GeminiClient | None = None,
    ocr_fn: Callable[[bytes], tuple[str, str]] | None = None,
) -> dict[str, Any]:
    book = conn.execute("SELECT * FROM textbook_sources WHERE id = ?", (book_id,)).fetchone()
    if book is None:
        raise KeyError(f"Book {book_id!r} not found")

    total_pages = int(book["total_pages"])
    lo = max(1, start_page) if start_page is not None else 1
    hi = min(total_pages, end_page) if end_page is not None else total_pages
    limit = max(1, int(max_pages))

    if force:
        rows = conn.execute(
            """
            SELECT page_number FROM textbook_pages
            WHERE book_id = ? AND page_number BETWEEN ? AND ?
            ORDER BY page_number ASC
            LIMIT ?
            """,
            (book_id, lo, hi, limit),
        ).fetchall()
    elif retry_failed:
        rows = conn.execute(
            """
            SELECT page_number FROM textbook_pages
            WHERE book_id = ? AND status = 'failed' AND page_number BETWEEN ? AND ?
            ORDER BY page_number ASC
            LIMIT ?
            """,
            (book_id, lo, hi, limit),
        ).fetchall()
    else:
        rows = conn.execute(
            """
            SELECT page_number FROM textbook_pages
            WHERE book_id = ? AND status = 'pending' AND page_number BETWEEN ? AND ?
            ORDER BY page_number ASC
            LIMIT ?
            """,
            (book_id, lo, hi, limit),
        ).fetchall()

    results: list[dict[str, Any]] = []
    for r in rows:
        page_res = ingest_page(
            conn,
            book_id,
            int(r["page_number"]),
            force=force or retry_failed,
            use_gemini=use_gemini,
            gemini_client=gemini_client,
            ocr_fn=ocr_fn,
        )
        results.append(page_res)

    return {
        "book_id": book_id,
        "processed": len(results),
        "results": results,
        "book_summary": _build_book_summary(conn, book_id),
    }


def get_ledger_summary(
    conn: sqlite3.Connection, books_dir: str | Path | None = None
) -> dict[str, Any]:
    rows = conn.execute("SELECT id FROM textbook_sources ORDER BY id ASC").fetchall()
    books = [_build_book_summary(conn, r["id"]) for r in rows]
    total_pages = sum(b["total_pages"] for b in books)
    completed = sum(b["extracted_pages"] + b["no_content_pages"] for b in books)
    overall_pct = round((completed / total_pages) * 100.0, 2) if total_pages > 0 else 0.0
    return {
        "books_dir": str(resolve_books_dir(books_dir)),
        "total_books": len(books),
        "total_pages": total_pages,
        "completed_pages": completed,
        "coverage_pct": overall_pct,
        "books": books,
    }


def get_book_ledger(
    conn: sqlite3.Connection,
    book_id: str,
    *,
    status: str | None = None,
    offset: int = 0,
    limit: int = 100,
) -> dict[str, Any]:
    summary = _build_book_summary(conn, book_id)
    safe_offset = max(0, int(offset))
    safe_limit = max(1, min(500, int(limit)))

    if status:
        if status not in VALID_PAGE_STATUSES:
            raise ValueError(f"Invalid status filter: {status!r}")
        total_matching = conn.execute(
            "SELECT COUNT(*) FROM textbook_pages WHERE book_id = ? AND status = ?",
            (book_id, status),
        ).fetchone()[0]
        page_rows = conn.execute(
            """
            SELECT page_number, status, extraction_method, detected_stage_code,
                   chapter_label, concepts_count, vocab_count, exercises_count,
                   error_message, processed_at
            FROM textbook_pages
            WHERE book_id = ? AND status = ?
            ORDER BY page_number ASC
            LIMIT ? OFFSET ?
            """,
            (book_id, status, safe_limit, safe_offset),
        ).fetchall()
    else:
        total_matching = conn.execute(
            "SELECT COUNT(*) FROM textbook_pages WHERE book_id = ?",
            (book_id,),
        ).fetchone()[0]
        page_rows = conn.execute(
            """
            SELECT page_number, status, extraction_method, detected_stage_code,
                   chapter_label, concepts_count, vocab_count, exercises_count,
                   error_message, processed_at
            FROM textbook_pages
            WHERE book_id = ?
            ORDER BY page_number ASC
            LIMIT ? OFFSET ?
            """,
            (book_id, safe_limit, safe_offset),
        ).fetchall()

    return {
        "book": summary,
        "status_filter": status or None,
        "offset": safe_offset,
        "limit": safe_limit,
        "total_matching": int(total_matching),
        "pages": [dict(r) for r in page_rows],
    }


def get_page_detail(conn: sqlite3.Connection, book_id: str, page_number: int) -> dict[str, Any]:
    book = conn.execute("SELECT * FROM textbook_sources WHERE id = ?", (book_id,)).fetchone()
    if book is None:
        raise KeyError(f"Book {book_id!r} not found")

    total_pages = int(book["total_pages"])
    if page_number < 1 or page_number > total_pages:
        raise LookupError(f"Page {page_number} out of range 1..{total_pages}")

    page = conn.execute(
        "SELECT * FROM textbook_pages WHERE book_id = ? AND page_number = ?",
        (book_id, page_number),
    ).fetchone()
    if page is None:
        raise LookupError(f"Ledger row missing for {book_id} page {page_number}")

    concepts = []
    for row in conn.execute(
        """
        SELECT gc.* FROM grammar_concepts gc
        JOIN textbook_extractions te
          ON te.item_id = gc.id AND te.item_type = 'concept'
        WHERE te.book_id = ? AND te.page_number = ?
        ORDER BY gc.order_index ASC
        """,
        (book_id, page_number),
    ).fetchall():
        d = dict(row)
        d["examples"] = json.loads(d.pop("examples_json", "[]") or "[]")
        concepts.append(d)

    vocab = [
        dict(r)
        for r in conn.execute(
            """
            SELECT vi.* FROM vocab_items vi
            JOIN textbook_extractions te
              ON te.item_id = vi.id AND te.item_type = 'vocab'
            WHERE te.book_id = ? AND te.page_number = ?
            ORDER BY vi.lemma ASC
            """,
            (book_id, page_number),
        ).fetchall()
    ]

    exercises = []
    for row in conn.execute(
        """
        SELECT et.* FROM exercise_templates et
        JOIN textbook_extractions te
          ON te.item_id = et.id AND te.item_type = 'exercise'
        WHERE te.book_id = ? AND te.page_number = ?
        ORDER BY et.id ASC
        """,
        (book_id, page_number),
    ).fetchall():
        d = dict(row)
        d["options"] = json.loads(d.pop("options_json", "[]") or "[]")
        exercises.append(d)

    result = dict(page)
    result["concepts"] = concepts
    result["vocab"] = vocab
    result["exercises"] = exercises
    return result


def verify_ledger_integrity(conn: sqlite3.Connection, book_id: str | None = None) -> dict[str, Any]:
    if book_id is not None:
        books = conn.execute(
            "SELECT id, total_pages FROM textbook_sources WHERE id = ?",
            (book_id,),
        ).fetchall()
        if not books:
            raise KeyError(f"Book {book_id!r} not found")
    else:
        books = conn.execute(
            "SELECT id, total_pages FROM textbook_sources ORDER BY id ASC"
        ).fetchall()

    report_books: list[dict[str, Any]] = []
    all_valid = True
    for b in books:
        bid = b["id"]
        total_pages = int(b["total_pages"])
        actual = {
            int(r["page_number"])
            for r in conn.execute(
                "SELECT page_number FROM textbook_pages WHERE book_id = ?",
                (bid,),
            ).fetchall()
        }
        expected = set(range(1, total_pages + 1))
        missing = sorted(expected - actual)
        extra = sorted(actual - expected)
        book_valid = not missing and not extra
        if not book_valid:
            all_valid = False
        report_books.append(
            {
                "book_id": bid,
                "total_pages": total_pages,
                "recorded_pages": len(actual),
                "missing_page_numbers": missing,
                "extra_page_numbers": extra,
                "valid": book_valid,
            }
        )

    return {
        "valid": all_valid,
        "books": report_books,
    }
