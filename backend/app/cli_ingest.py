from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

from app.db import get_connection, init_db, seed_database
from app.services.gemini_client import GeminiClient
from app.services.pdf_ingestor import (
    discover_and_register_books,
    get_ledger_summary,
    ingest_book_batch,
    verify_ledger_integrity,
)

DEFAULT_DB_PATH = Path.home() / ".local" / "share" / "deutsch-companion" / "deutsch_companion.db"


def _parse_pages_range(raw: str | None) -> tuple[int | None, int | None]:
    if not raw:
        return (None, None)
    text = raw.strip()
    if "-" in text:
        left, right = text.split("-", 1)
        start, end = int(left.strip()), int(right.strip())
    else:
        start = end = int(text)
    if start < 1 or end < start:
        raise ValueError(f"Invalid --pages range: {raw!r}")
    return (start, end)


def _print_summary_table(summary: dict, integrity_by_book: dict[str, int]) -> None:
    header = (
        f"{'BOOK':<16} {'STAGE':<6} {'TOTAL':>5} {'EXTR':>5} "
        f"{'BLANK':>5} {'FAIL':>5} {'PEND':>5} {'GAPS':>4} {'COV%':>6}"
    )
    print(header)
    print("-" * len(header))
    for b in summary["books"]:
        gaps = integrity_by_book.get(b["book_id"], b["missing_gaps"])
        print(
            f"{b['book_id']:<16} {b['default_stage_code']:<6} {b['total_pages']:>5} "
            f"{b['extracted_pages']:>5} {b['no_content_pages']:>5} "
            f"{b['failed_pages']:>5} {b['pending_pages']:>5} "
            f"{gaps:>4} {b['coverage_pct']:>5.1f}%"
        )


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="python -m app.cli_ingest",
        description="Zero-skip PDF textbook scanner, batch ingestor, and ledger verifier.",
    )
    parser.add_argument(
        "--db",
        default=os.environ.get("DEUTSCH_DB_PATH", str(DEFAULT_DB_PATH)),
        help="Path to SQLite database.",
    )
    parser.add_argument(
        "--books-dir",
        default=None,
        help="Directory containing textbook PDFs (defaults to DEUTSCH_BOOKS_DIR or <repo>/German).",
    )
    parser.add_argument("--scan", action="store_true", help="Discover and register PDFs.")
    parser.add_argument(
        "--book",
        default=None,
        help="Book ID to ingest (e.g. a1-1, grammatikaktiv) or 'all'.",
    )
    parser.add_argument(
        "--pages",
        default=None,
        help="Page number or inclusive range (e.g. 1-10 or 5).",
    )
    parser.add_argument(
        "--max-pages",
        type=int,
        default=10,
        help="Maximum pages to ingest per book in this run (ignored when --all is set).",
    )
    parser.add_argument(
        "--all",
        action="store_true",
        dest="ingest_all",
        help="Ingest all matching pages in the target book(s) without max-pages cap.",
    )
    parser.add_argument(
        "--use-gemini",
        action="store_true",
        help="Use Gemini Vision extractor when GEMINI_API_KEY is configured.",
    )
    parser.add_argument(
        "--retry-failed",
        action="store_true",
        help="Retry only pages currently marked failed.",
    )
    parser.add_argument(
        "--force",
        action="store_true",
        help="Re-ingest pages even if already extracted or no_content.",
    )
    parser.add_argument(
        "--verify",
        action="store_true",
        help="Verify contiguous 1..N ledger integrity (exit 2 on gaps).",
    )
    parser.add_argument(
        "--strict-complete",
        action="store_true",
        help="Exit 2 if any targeted book still has pending or failed pages.",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = _build_parser()
    try:
        args = parser.parse_args(argv)
        start_page, end_page = _parse_pages_range(args.pages)
        if args.max_pages < 1:
            raise ValueError("--max-pages must be >= 1")
    except (SystemExit, ValueError) as exc:
        if isinstance(exc, SystemExit):
            return int(exc.code) if isinstance(exc.code, int) else 1
        print(f"Error: {exc}", file=sys.stderr)
        return 1

    db_path = Path(args.db)
    init_db(db_path)
    conn = get_connection(db_path)
    try:
        seed_database(conn)

        if args.scan:
            discover_and_register_books(conn, books_dir=args.books_dir)

        summary = get_ledger_summary(conn, books_dir=args.books_dir)
        book_ids = [b["book_id"] for b in summary["books"]]

        target_books: list[str] = []
        if args.book:
            if args.book == "all":
                target_books = book_ids
            else:
                if args.book not in book_ids:
                    print(f"Error: unknown book_id {args.book!r}", file=sys.stderr)
                    return 1
                target_books = [args.book]
        elif args.ingest_all:
            target_books = book_ids

        gemini = GeminiClient() if args.use_gemini else None
        for bid in target_books:
            book_info = next(b for b in summary["books"] if b["book_id"] == bid)
            batch_limit = (
                max(1, int(book_info["total_pages"])) if args.ingest_all else args.max_pages
            )
            ingest_book_batch(
                conn,
                bid,
                start_page=start_page,
                end_page=end_page,
                max_pages=batch_limit,
                retry_failed=args.retry_failed,
                force=args.force,
                use_gemini=args.use_gemini,
                gemini_client=gemini,
            )

        final_summary = get_ledger_summary(conn, books_dir=args.books_dir)
        verify_target = args.book if (args.book and args.book != "all") else None
        integrity = verify_ledger_integrity(conn, book_id=verify_target)
        integrity_by_book = {
            b["book_id"]: len(b["missing_page_numbers"]) + len(b["extra_page_numbers"])
            for b in integrity["books"]
        }
        _print_summary_table(final_summary, integrity_by_book)

        if args.verify and not integrity["valid"]:
            return 2

        if args.strict_complete:
            checked_books = (
                [b for b in final_summary["books"] if b["book_id"] == verify_target]
                if verify_target
                else final_summary["books"]
            )
            if not checked_books or any(
                b["pending_pages"] > 0 or b["failed_pages"] > 0 for b in checked_books
            ):
                return 2

        return 0
    finally:
        conn.close()


if __name__ == "__main__":
    raise SystemExit(main())
