import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  FileSearch,
  RefreshCw,
} from "lucide-react";
import {
  getHealth,
  getTextbookLedger,
  getTextbookPageDetail,
  getTextbooks,
  ingestTextbookPages,
  scanTextbooks,
} from "../api/client";
import { ResourcesPanel } from "../components/ResourcesPanel";
import type {
  GermanArticle,
  TextbookLedgerPage,
  TextbookLedgerResponse,
  TextbookPageDetail,
  TextbookPageStatus,
  TextbooksSummaryResponse,
  TextbookSummary,
} from "../types";

export interface TextbooksProps {
  initialView?: "pdfs" | "resources";
  onPracticeStage: (stageCode: string) => void;
  onCurriculumUpdated?: () => void;
}

const PAGE_LIMIT = 25;

const STATUS_LABELS: Record<TextbookPageStatus, string> = {
  pending: "Pending",
  extracted: "Extracted",
  no_content: "No content",
  failed: "Failed",
};

const ARTICLE_CLASSES: Record<GermanArticle, string> = {
  der: "gender-der",
  die: "gender-die",
  das: "gender-das",
};

function formatGapCount(gaps: number): string {
  return gaps === 1 ? "1 gap" : `${gaps} gaps`;
}

function formatCoverage(value: number): string {
  if (!Number.isFinite(value)) return "0%";
  const rounded = Math.round(value * 10) / 10;
  return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)}%`;
}

function formatProcessedAt(iso: string | null): string {
  if (!iso) return "Not processed";
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function getStatusCellStyle(status: TextbookPageStatus): {
  className: string;
  style?: { backgroundColor: string; color: string; borderColor: string };
} {
  if (status === "extracted") {
    return { className: "status-ok border" };
  }
  if (status === "failed") {
    return { className: "status-err border" };
  }
  if (status === "no_content") {
    return { className: "status-warn border" };
  }
  return {
    className: "border",
    style: {
      backgroundColor: "var(--surface-subtle)",
      color: "var(--muted)",
      borderColor: "var(--border)",
    },
  };
}

export function Textbooks({
  initialView = "pdfs",
  onPracticeStage,
  onCurriculumUpdated,
}: TextbooksProps) {
  const [viewMode, setViewMode] = useState<"pdfs" | "resources">(initialView);

  useEffect(() => {
    setViewMode(initialView);
  }, [initialView]);
  const [summary, setSummary] = useState<TextbooksSummaryResponse | null>(null);
  const [selectedBookId, setSelectedBookId] = useState<string>("");
  const [ledger, setLedger] = useState<TextbookLedgerResponse | null>(null);
  const [statusFilter, setStatusFilter] = useState<TextbookPageStatus | "">("");
  const [offset, setOffset] = useState(0);
  const [batchSize, setBatchSize] = useState(5);
  const [useGemini, setUseGemini] = useState(false);
  const [geminiEnabled, setGeminiEnabled] = useState(false);

  const [selectedPageNumber, setSelectedPageNumber] = useState<number | null>(
    null,
  );
  const [pageDetail, setPageDetail] = useState<TextbookPageDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const [loading, setLoading] = useState(true);
  const [ledgerLoading, setLedgerLoading] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [ingestingMode, setIngestingMode] = useState<"batch" | "retry" | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const ledgerSeqRef = useRef(0);
  const detailSeqRef = useRef(0);

  const loadSummary = useCallback(async () => {
    const [summaryData, healthData] = await Promise.all([
      getTextbooks(),
      getHealth().catch(() => null),
    ]);
    setSummary(summaryData);
    if (healthData) {
      setGeminiEnabled(Boolean(healthData.gemini_enabled));
      if (!healthData.gemini_enabled) {
        setUseGemini(false);
      }
    }
    setSelectedBookId((prev) => {
      if (prev && summaryData.books.some((b) => b.book_id === prev)) {
        return prev;
      }
      return summaryData.books[0]?.book_id ?? "";
    });
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    void loadSummary()
      .catch((err) => {
        if (!cancelled) {
          setError(
            err instanceof Error ? err.message : "Could not load textbooks.",
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [loadSummary]);

  const loadLedger = useCallback(
    async (
      bookId: string,
      status: TextbookPageStatus | "",
      nextOffset: number,
    ) => {
      const seq = ++ledgerSeqRef.current;
      setLedgerLoading(true);
      try {
        const data = await getTextbookLedger(bookId, {
          status,
          offset: nextOffset,
          limit: PAGE_LIMIT,
        });
        if (seq !== ledgerSeqRef.current) return;
        if (nextOffset > 0 && data.pages.length === 0) {
          const clamped =
            data.total_matching > 0
              ? Math.max(
                  0,
                  Math.floor((data.total_matching - 1) / PAGE_LIMIT) *
                    PAGE_LIMIT,
                )
              : 0;
          if (clamped !== nextOffset) {
            setOffset(clamped);
            return;
          }
        }
        setLedger(data);
      } finally {
        if (seq === ledgerSeqRef.current) {
          setLedgerLoading(false);
        }
      }
    },
    [],
  );

  useEffect(() => {
    if (!selectedBookId) {
      setLedger(null);
      return;
    }
    const seq = ++ledgerSeqRef.current;
    setLedgerLoading(true);
    setError(null);
    void getTextbookLedger(selectedBookId, {
      status: statusFilter,
      offset,
      limit: PAGE_LIMIT,
    })
      .then((data) => {
        if (seq !== ledgerSeqRef.current) return;
        if (offset > 0 && data.pages.length === 0) {
          const clamped =
            data.total_matching > 0
              ? Math.max(
                  0,
                  Math.floor((data.total_matching - 1) / PAGE_LIMIT) *
                    PAGE_LIMIT,
                )
              : 0;
          if (clamped !== offset) {
            setOffset(clamped);
            return;
          }
        }
        setLedger(data);
      })
      .catch((err) => {
        if (seq !== ledgerSeqRef.current) return;
        setError(
          err instanceof Error
            ? err.message
            : "Could not load textbook ledger.",
        );
      })
      .finally(() => {
        if (seq === ledgerSeqRef.current) setLedgerLoading(false);
      });
  }, [selectedBookId, statusFilter, offset]);

  async function inspectPage(bookId: string, pageNumber: number) {
    const seq = ++detailSeqRef.current;
    setSelectedPageNumber(pageNumber);
    setDetailLoading(true);
    setError(null);
    try {
      const detail = await getTextbookPageDetail(bookId, pageNumber);
      if (seq !== detailSeqRef.current) return;
      setPageDetail(detail);
    } catch (err) {
      if (seq !== detailSeqRef.current) return;
      setPageDetail(null);
      setError(
        err instanceof Error ? err.message : "Could not load page details.",
      );
    } finally {
      if (seq === detailSeqRef.current) setDetailLoading(false);
    }
  }

  function handleSelectBook(bookId: string) {
    if (ingestingMode !== null || bookId === selectedBookId) return;
    detailSeqRef.current += 1;
    setSelectedBookId(bookId);
    setStatusFilter("");
    setOffset(0);
    setSelectedPageNumber(null);
    setPageDetail(null);
    setNotice(null);
  }

  async function handleScan() {
    setScanning(true);
    setError(null);
    setNotice(null);
    try {
      const data = await scanTextbooks();
      setSummary(data);
      const nextBookId =
        selectedBookId && data.books.some((b) => b.book_id === selectedBookId)
          ? selectedBookId
          : (data.books[0]?.book_id ?? "");
      setSelectedBookId(nextBookId);
      setNotice(
        data.total_books === 1
          ? `Scanned 1 textbook (${data.total_pages} pages).`
          : `Scanned ${data.total_books} textbooks (${data.total_pages} pages).`,
      );
      if (nextBookId) {
        await loadLedger(nextBookId, statusFilter, offset);
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not scan textbook folder.",
      );
    } finally {
      setScanning(false);
    }
  }

  async function handleIngest(retryFailed: boolean) {
    if (!selectedBookId) return;
    setIngestingMode(retryFailed ? "retry" : "batch");
    setError(null);
    setNotice(null);
    try {
      const payload = retryFailed
        ? {
            max_pages: batchSize,
            retry_failed: true,
            use_gemini: geminiEnabled && useGemini,
          }
        : {
            max_pages: batchSize,
            use_gemini: geminiEnabled && useGemini,
          };
      const result = await ingestTextbookPages(selectedBookId, payload);
      onCurriculumUpdated?.();
      setNotice(
        result.processed === 1
          ? "Processed 1 page."
          : `Processed ${result.processed} pages.`,
      );
      const updatedSummary = await getTextbooks();
      setSummary(updatedSummary);
      await loadLedger(selectedBookId, statusFilter, offset);
      if (
        selectedPageNumber !== null &&
        result.results.some((r) => r.page_number === selectedPageNumber)
      ) {
        const refreshedDetail = await getTextbookPageDetail(
          selectedBookId,
          selectedPageNumber,
        );
        setPageDetail(refreshedDetail);
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Textbook ingestion failed.",
      );
    } finally {
      setIngestingMode(null);
    }
  }

  const books = summary?.books ?? [];
  const selectedBook: TextbookSummary | undefined = books.find(
    (b) => b.book_id === selectedBookId,
  );
  const totalGaps = books.reduce((acc, b) => acc + b.missing_gaps, 0);
  const isBusy = scanning || ingestingMode !== null;
  const pages: TextbookLedgerPage[] = ledger?.pages ?? [];
  const totalMatching = ledger?.total_matching ?? 0;
  const hasPrevPage = offset > 0;
  const hasNextPage = offset + PAGE_LIMIT < totalMatching;

  const inspectorStage =
    pageDetail?.detected_stage_code ||
    selectedBook?.default_stage_code ||
    "A1.1";

  return (
    <div className="space-y-6">
      <div
        role="tablist"
        aria-label="Library view"
        className="flex flex-wrap items-center gap-2 border-b pb-3"
        style={{ borderColor: "var(--border)" }}
      >
        <button
          className={`ui-transition min-h-11 shrink-0 cursor-pointer whitespace-nowrap rounded-md border px-4 text-type-sm font-medium ${viewMode === "pdfs" ? "bauhaus-btn-primary" : "bauhaus-btn-secondary"}`}
          type="button"
          role="tab"
          aria-selected={viewMode === "pdfs"}
          onClick={() => setViewMode("pdfs")}
        >
          PDF Textbooks
        </button>
        <button
          className={`ui-transition min-h-11 shrink-0 cursor-pointer whitespace-nowrap rounded-md border px-4 text-type-sm font-medium ${viewMode === "resources" ? "bauhaus-btn-primary" : "bauhaus-btn-secondary"}`}
          type="button"
          role="tab"
          aria-selected={viewMode === "resources"}
          onClick={() => setViewMode("resources")}
        >
          Grammar &amp; Vocab Resources
        </button>
      </div>

      {viewMode === "resources" ? (
        <ResourcesPanel />
      ) : (
        <>
          <div className="flex flex-wrap items-start justify-between gap-4 lg:flex-nowrap">
            <div className="min-w-0 flex-1 space-y-1">
              <h1 className="text-type-heading font-semibold">
                Textbook library
              </h1>
              <p
                className="text-type-body m-0 max-w-xl"
                style={{ color: "var(--muted)" }}
              >
                Track every PDF page, run offline or Gemini batch extraction,
                and inspect generated concepts and vocabulary.
              </p>
            </div>

            {books.length > 0 && (
              <div className="flex flex-wrap items-center gap-3 lg:shrink-0">
                <div
                  className="flex flex-wrap items-center gap-x-4 gap-y-1 text-type-sm tabular-nums"
                  style={{ color: "var(--muted)" }}
                >
                  <span>
                    <strong style={{ color: "var(--text)" }}>
                      {summary?.completed_pages ?? 0}/
                      {summary?.total_pages ?? 0}
                    </strong>{" "}
                    pages
                  </span>
                  <span>
                    <strong style={{ color: "var(--text)" }}>
                      {formatCoverage(summary?.coverage_pct ?? 0)}
                    </strong>{" "}
                    covered
                  </span>
                  <span
                    style={{
                      color: totalGaps > 0 ? "var(--err-ink)" : "var(--ok-ink)",
                    }}
                  >
                    <strong>{formatGapCount(totalGaps)}</strong>
                  </span>
                </div>

                <button
                  className="bauhaus-btn-secondary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-md px-3.5 text-type-sm font-medium disabled:cursor-not-allowed disabled:opacity-60"
                  type="button"
                  onClick={() => void handleScan()}
                  disabled={isBusy}
                >
                  <RefreshCw
                    className={`h-4 w-4 ${scanning ? "animate-spin" : ""}`}
                    aria-hidden="true"
                  />
                  <span>{scanning ? "Scanning..." : "Scan textbooks"}</span>
                </button>
              </div>
            )}
          </div>

          {error && (
            <div
              role="alert"
              className="status-err flex items-start gap-2 rounded-md border px-4 py-3 text-type-sm"
            >
              <AlertTriangle
                className="mt-0.5 h-4 w-4 shrink-0"
                aria-hidden="true"
              />
              <span>{error}</span>
            </div>
          )}

          {notice && !error && (
            <p
              role="status"
              className="status-ok m-0 rounded-md border px-4 py-2.5 text-type-sm"
            >
              {notice}
            </p>
          )}

          {loading ? (
            <p className="text-type-body m-0" style={{ color: "var(--muted)" }}>
              Loading textbook library...
            </p>
          ) : books.length === 0 ? (
            <section
              className="space-y-4 rounded-xl border p-6 sm:p-8"
              style={{
                backgroundColor: "var(--surface)",
                borderColor: "var(--border)",
              }}
            >
              <div className="space-y-1.5">
                <h2 className="text-type-heading font-semibold">
                  No textbooks registered yet
                </h2>
                <p
                  className="text-type-body m-0 max-w-prose"
                  style={{ color: "var(--muted)" }}
                >
                  Scan the German PDF folder to register every coursebook and
                  build the zero-skip page ledger starting at 0% coverage.
                </p>
              </div>
              <button
                className="bauhaus-btn-primary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-md px-4 text-type-sm font-medium disabled:cursor-not-allowed disabled:opacity-60"
                type="button"
                onClick={() => void handleScan()}
                disabled={scanning}
              >
                <RefreshCw
                  className={`h-4 w-4 ${scanning ? "animate-spin" : ""}`}
                  aria-hidden="true"
                />
                <span>{scanning ? "Scanning..." : "Scan textbooks"}</span>
              </button>
            </section>
          ) : (
            <>
              <section
                aria-label="Registered textbooks"
                className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3"
              >
                {books.map((book) => {
                  const isSelected = book.book_id === selectedBookId;
                  const hasGaps = book.missing_gaps > 0;
                  return (
                    <button
                      key={book.book_id}
                      className="ui-transition flex w-full shrink-0 cursor-pointer flex-col gap-3 whitespace-nowrap rounded-xl border p-4 text-left disabled:cursor-not-allowed disabled:opacity-60"
                      type="button"
                      disabled={ingestingMode !== null}
                      onClick={() => handleSelectBook(book.book_id)}
                      aria-pressed={isSelected}
                      style={{
                        backgroundColor: isSelected
                          ? "var(--surface-subtle)"
                          : "var(--surface)",
                        borderColor: isSelected
                          ? "var(--accent)"
                          : "var(--border)",
                      }}
                    >
                      <div className="flex w-full items-start justify-between gap-2 whitespace-normal">
                        <span
                          className="font-display text-type-body font-semibold"
                          style={{ color: "var(--text)" }}
                        >
                          {book.filename}
                        </span>
                        <span
                          className="shrink-0 text-type-sm font-medium tabular-nums"
                          style={{ color: "var(--muted)" }}
                        >
                          {book.default_stage_code}
                        </span>
                      </div>

                      <div
                        className="h-2 w-full overflow-hidden rounded-full"
                        style={{ backgroundColor: "var(--border)" }}
                      >
                        <div
                          className="h-full rounded-full"
                          style={{
                            width: `${Math.min(100, Math.max(0, book.coverage_pct))}%`,
                            backgroundColor: "var(--accent)",
                          }}
                        />
                      </div>

                      <div
                        className="flex flex-wrap items-center justify-between gap-2 text-type-sm tabular-nums"
                        style={{ color: "var(--muted)" }}
                      >
                        <span>
                          {formatCoverage(book.coverage_pct)} (
                          {book.extracted_pages + book.no_content_pages}/
                          {book.total_pages})
                        </span>
                        <span
                          style={{
                            color: hasGaps ? "var(--err-ink)" : "var(--ok-ink)",
                          }}
                        >
                          {formatGapCount(book.missing_gaps)}
                        </span>
                      </div>

                      <div
                        className="flex flex-wrap items-center gap-x-3 gap-y-1 text-type-sm tabular-nums"
                        style={{ color: "var(--muted)" }}
                      >
                        <span>{book.concepts_count} concepts</span>
                        <span>{book.vocab_count} vocab</span>
                        {book.failed_pages > 0 && (
                          <span style={{ color: "var(--err-ink)" }}>
                            {book.failed_pages} failed
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </section>

              {selectedBook && (
                <section
                  className="space-y-4 rounded-xl border p-4 sm:p-5"
                  style={{
                    backgroundColor: "var(--surface)",
                    borderColor: "var(--border)",
                  }}
                >
                  <div
                    className="flex flex-wrap items-end justify-between gap-3 border-b pb-4"
                    style={{ borderColor: "var(--border)" }}
                  >
                    <div className="flex flex-wrap items-end gap-3">
                      <div className="flex flex-col gap-1">
                        <label
                          htmlFor="textbook-status-filter"
                          className="text-type-sm font-medium"
                          style={{ color: "var(--muted)" }}
                        >
                          Filter by status
                        </label>
                        <select
                          id="textbook-status-filter"
                          value={statusFilter}
                          onChange={(e) => {
                            setStatusFilter(
                              e.target.value as TextbookPageStatus | "",
                            );
                            setOffset(0);
                          }}
                          className="min-h-11 rounded-md border px-3 text-type-sm"
                          style={{
                            backgroundColor: "var(--surface)",
                            borderColor: "var(--border-strong)",
                            color: "var(--text)",
                          }}
                        >
                          <option value="">All statuses</option>
                          <option value="pending">Pending</option>
                          <option value="extracted">Extracted</option>
                          <option value="no_content">No content</option>
                          <option value="failed">Failed</option>
                        </select>
                      </div>

                      <div className="flex flex-col gap-1">
                        <label
                          htmlFor="textbook-batch-size"
                          className="text-type-sm font-medium"
                          style={{ color: "var(--muted)" }}
                        >
                          Batch size
                        </label>
                        <select
                          id="textbook-batch-size"
                          value={batchSize}
                          onChange={(e) => setBatchSize(Number(e.target.value))}
                          className="min-h-11 rounded-md border px-3 text-type-sm tabular-nums"
                          style={{
                            backgroundColor: "var(--surface)",
                            borderColor: "var(--border-strong)",
                            color: "var(--text)",
                          }}
                        >
                          <option value={3}>3 pages</option>
                          <option value={5}>5 pages</option>
                          <option value={10}>10 pages</option>
                        </select>
                      </div>

                      <label
                        className={`inline-flex min-h-11 items-center gap-2 rounded-md px-2 text-type-sm ${geminiEnabled ? "cursor-pointer" : "cursor-not-allowed opacity-70"}`}
                        style={{ color: "var(--text)" }}
                        title={
                          geminiEnabled
                            ? "Use Gemini Vision for richer extraction"
                            : "Set GEMINI_API_KEY in backend environment to enable Gemini Vision"
                        }
                      >
                        <input
                          type="checkbox"
                          checked={geminiEnabled && useGemini}
                          disabled={!geminiEnabled || isBusy}
                          onChange={(e) => setUseGemini(e.target.checked)}
                          className="h-4 w-4 accent-current"
                        />
                        <span className="whitespace-nowrap">
                          Use Gemini Vision
                        </span>
                      </label>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {selectedBook.failed_pages > 0 && (
                        <button
                          className="bauhaus-btn-secondary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-md px-3.5 text-type-sm font-medium disabled:cursor-not-allowed disabled:opacity-60"
                          type="button"
                          onClick={() => void handleIngest(true)}
                          disabled={isBusy}
                        >
                          <span>
                            {ingestingMode === "retry"
                              ? "Retrying..."
                              : "Retry failed"}
                          </span>
                        </button>
                      )}

                      <button
                        className="bauhaus-btn-primary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-md px-4 text-type-sm font-medium disabled:cursor-not-allowed disabled:opacity-60"
                        type="button"
                        onClick={() => void handleIngest(false)}
                        disabled={isBusy || selectedBook.pending_pages === 0}
                      >
                        <span>
                          {ingestingMode === "batch"
                            ? "Ingesting..."
                            : "Ingest next batch"}
                        </span>
                      </button>
                    </div>
                  </div>

                  {!geminiEnabled && (
                    <p
                      className="text-type-sm m-0"
                      style={{ color: "var(--muted)" }}
                    >
                      Gemini Vision is unavailable (offline extraction active).
                      Set GEMINI_API_KEY on the backend to enable Vision
                      parsing.
                    </p>
                  )}

                  {selectedBook.missing_gaps > 0 && (
                    <div className="status-warn flex items-center gap-2 rounded-md border px-3.5 py-2.5 text-type-sm">
                      <AlertTriangle
                        className="h-4 w-4 shrink-0"
                        aria-hidden="true"
                      />
                      <span>
                        Zero-skip integrity warning:{" "}
                        {formatGapCount(selectedBook.missing_gaps)} missing from
                        the ledger. Run Scan textbooks to register missing
                        pages.
                      </span>
                    </div>
                  )}

                  <div className="grid gap-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
                    <div className="min-w-0 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h2 className="text-type-body font-semibold">
                          {selectedBook.filename} page ledger
                        </h2>
                        <span
                          className="text-type-sm tabular-nums"
                          style={{ color: "var(--muted)" }}
                        >
                          {totalMatching} matching
                        </span>
                      </div>

                      <div
                        className="overflow-x-auto border-y"
                        style={{ borderColor: "var(--border)" }}
                      >
                        <table className="w-full border-collapse text-left text-type-sm">
                          <thead>
                            <tr
                              className="border-b"
                              style={{
                                borderColor: "var(--border)",
                                color: "var(--muted)",
                              }}
                            >
                              <th className="py-2.5 pr-3 pl-2 font-medium">
                                Page
                              </th>
                              <th className="py-2.5 pr-3 font-medium">
                                Status
                              </th>
                              <th className="py-2.5 pr-3 font-medium">Stage</th>
                              <th className="hidden py-2.5 pr-3 font-medium sm:table-cell">
                                Chapter
                              </th>
                              <th className="py-2.5 pr-2 text-right font-medium">
                                Extracted
                              </th>
                            </tr>
                          </thead>
                          <tbody>
                            {ledgerLoading && pages.length === 0 ? (
                              <tr>
                                <td
                                  colSpan={5}
                                  className="py-6 text-center"
                                  style={{ color: "var(--muted)" }}
                                >
                                  Loading ledger pages...
                                </td>
                              </tr>
                            ) : pages.length === 0 ? (
                              <tr>
                                <td
                                  colSpan={5}
                                  className="py-6 text-center"
                                  style={{ color: "var(--muted)" }}
                                >
                                  No pages match the selected status.
                                </td>
                              </tr>
                            ) : (
                              pages.map((page) => {
                                const isActiveRow =
                                  selectedPageNumber === page.page_number;
                                const badge = getStatusCellStyle(page.status);
                                const extractedSummary =
                                  page.concepts_count +
                                  page.vocab_count +
                                  page.exercises_count;
                                return (
                                  <tr
                                    key={page.page_number}
                                    className="border-b"
                                    style={{
                                      borderColor: "var(--border)",
                                      backgroundColor: isActiveRow
                                        ? "var(--surface-subtle)"
                                        : undefined,
                                    }}
                                  >
                                    <td className="py-2 pr-3 pl-2 tabular-nums">
                                      <button
                                        className="ui-transition inline-flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center whitespace-nowrap rounded-md px-2 font-medium underline-offset-2 hover:underline"
                                        type="button"
                                        aria-label={`Inspect page ${page.page_number}`}
                                        aria-pressed={isActiveRow}
                                        onClick={() =>
                                          void inspectPage(
                                            selectedBook.book_id,
                                            page.page_number,
                                          )
                                        }
                                        style={{ color: "var(--accent)" }}
                                      >
                                        {page.page_number}
                                      </button>
                                    </td>
                                    <td className="py-2 pr-3 whitespace-nowrap">
                                      <span
                                        className={`inline-block rounded-md px-2 py-0.5 text-type-sm font-medium ${badge.className}`}
                                        style={badge.style}
                                      >
                                        {STATUS_LABELS[page.status]}
                                      </span>
                                    </td>
                                    <td
                                      className="py-2 pr-3 whitespace-nowrap tabular-nums"
                                      style={{ color: "var(--text)" }}
                                    >
                                      {page.detected_stage_code ||
                                        selectedBook.default_stage_code}
                                    </td>
                                    <td
                                      className="hidden max-w-[160px] truncate py-2 pr-3 sm:table-cell"
                                      style={{ color: "var(--muted)" }}
                                      title={
                                        page.error_message ||
                                        page.chapter_label ||
                                        ""
                                      }
                                    >
                                      {page.status === "failed" &&
                                      page.error_message ? (
                                        <span
                                          style={{ color: "var(--err-ink)" }}
                                        >
                                          {page.error_message}
                                        </span>
                                      ) : (
                                        page.chapter_label || "-"
                                      )}
                                    </td>
                                    <td
                                      className="py-2 pr-2 text-right whitespace-nowrap tabular-nums"
                                      style={{ color: "var(--muted)" }}
                                    >
                                      {extractedSummary > 0
                                        ? `${page.concepts_count}C / ${page.vocab_count}V / ${page.exercises_count}E`
                                        : "0"}
                                    </td>
                                  </tr>
                                );
                              })
                            )}
                          </tbody>
                        </table>
                      </div>

                      {(offset > 0 || totalMatching > PAGE_LIMIT) && (
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                          <span
                            className="text-type-sm tabular-nums"
                            style={{ color: "var(--muted)" }}
                          >
                            {totalMatching > 0
                              ? `Showing ${offset + 1}-${Math.min(offset + PAGE_LIMIT, totalMatching)} of ${totalMatching}`
                              : "Showing 0 of 0"}
                          </span>
                          <div className="flex items-center gap-2">
                            <button
                              className="bauhaus-btn-secondary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-md px-3 text-type-sm font-medium disabled:cursor-not-allowed disabled:opacity-50"
                              type="button"
                              disabled={!hasPrevPage || ledgerLoading}
                              onClick={() =>
                                setOffset((prev) =>
                                  Math.max(0, prev - PAGE_LIMIT),
                                )
                              }
                            >
                              <ChevronLeft
                                className="h-4 w-4"
                                aria-hidden="true"
                              />
                              <span>Prev</span>
                            </button>
                            <button
                              className="bauhaus-btn-secondary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-md px-3 text-type-sm font-medium disabled:cursor-not-allowed disabled:opacity-50"
                              type="button"
                              disabled={!hasNextPage || ledgerLoading}
                              onClick={() =>
                                setOffset((prev) => prev + PAGE_LIMIT)
                              }
                            >
                              <span>Next</span>
                              <ChevronRight
                                className="h-4 w-4"
                                aria-hidden="true"
                              />
                            </button>
                          </div>
                        </div>
                      )}
                    </div>

                    <aside
                      aria-label="Page detail inspector"
                      className="min-w-0 space-y-4 border-t pt-4 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-6"
                      style={{ borderColor: "var(--border)" }}
                    >
                      {detailLoading ? (
                        <p
                          className="text-type-body m-0"
                          style={{ color: "var(--muted)" }}
                        >
                          Loading page details...
                        </p>
                      ) : !pageDetail ? (
                        <div className="flex flex-col items-start gap-2 py-4">
                          <FileSearch
                            className="h-5 w-5"
                            style={{ color: "var(--muted)" }}
                            aria-hidden="true"
                          />
                          <h3 className="text-type-body font-semibold">
                            Select a page to inspect
                          </h3>
                          <p
                            className="text-type-sm m-0"
                            style={{ color: "var(--muted)" }}
                          >
                            Choose any page number in the ledger to view
                            extracted text, grammar concepts, vocabulary items,
                            and errors.
                          </p>
                        </div>
                      ) : (
                        <div className="space-y-4">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="space-y-0.5">
                              <h3 className="text-type-body font-semibold tabular-nums">
                                Page {pageDetail.page_number}
                              </h3>
                              <p
                                className="text-type-sm m-0"
                                style={{ color: "var(--muted)" }}
                              >
                                {pageDetail.chapter_label ||
                                  "No chapter heading"}
                              </p>
                            </div>
                            <button
                              className="bauhaus-btn-secondary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md px-3 text-type-sm font-medium"
                              type="button"
                              onClick={() => onPracticeStage(inspectorStage)}
                            >
                              <span>Practice {inspectorStage}</span>
                              <ArrowRight
                                className="h-4 w-4"
                                aria-hidden="true"
                              />
                            </button>
                          </div>

                          <dl
                            className="grid grid-cols-2 gap-x-4 gap-y-2 border-y py-3 text-type-sm"
                            style={{ borderColor: "var(--border)" }}
                          >
                            <div>
                              <dt style={{ color: "var(--muted)" }}>Status</dt>
                              <dd className="m-0 font-medium">
                                {STATUS_LABELS[pageDetail.status]}
                              </dd>
                            </div>
                            <div>
                              <dt style={{ color: "var(--muted)" }}>Method</dt>
                              <dd className="m-0 font-medium">
                                {pageDetail.extraction_method || "None"}
                              </dd>
                            </div>
                            <div>
                              <dt style={{ color: "var(--muted)" }}>Stage</dt>
                              <dd className="m-0 font-medium tabular-nums">
                                {inspectorStage}
                              </dd>
                            </div>
                            <div>
                              <dt style={{ color: "var(--muted)" }}>
                                Processed
                              </dt>
                              <dd className="m-0 font-medium tabular-nums">
                                {formatProcessedAt(pageDetail.processed_at)}
                              </dd>
                            </div>
                          </dl>

                          {pageDetail.error_message && (
                            <div className="status-err rounded-md border px-3 py-2 text-type-sm">
                              {pageDetail.error_message}
                            </div>
                          )}

                          <div className="space-y-1.5">
                            <h4 className="text-type-sm m-0 font-semibold">
                              Extracted text preview
                            </h4>
                            <p
                              className="text-type-sm m-0 max-h-40 overflow-y-auto whitespace-pre-wrap border-l-2 pl-3"
                              style={{
                                borderColor: "var(--border-strong)",
                                color: pageDetail.raw_text
                                  ? "var(--text)"
                                  : "var(--muted)",
                              }}
                            >
                              {pageDetail.raw_text ||
                                "No text extracted for this page."}
                            </p>
                          </div>

                          <div className="space-y-2">
                            <h4 className="text-type-sm m-0 font-semibold tabular-nums">
                              Grammar concepts ({pageDetail.concepts.length})
                            </h4>
                            {pageDetail.concepts.length === 0 ? (
                              <p
                                className="text-type-sm m-0"
                                style={{ color: "var(--muted)" }}
                              >
                                No grammar concepts linked to this page.
                              </p>
                            ) : (
                              <ul className="m-0 list-none space-y-2 p-0">
                                {pageDetail.concepts.map((concept) => (
                                  <li
                                    key={concept.id}
                                    className="space-y-0.5 border-b pb-2 last:border-b-0 last:pb-0"
                                    style={{ borderColor: "var(--border)" }}
                                  >
                                    <p className="text-type-body m-0 font-medium">
                                      {concept.title_de}
                                    </p>
                                    <p
                                      className="text-type-sm m-0"
                                      style={{ color: "var(--muted)" }}
                                    >
                                      {concept.explanation_en}
                                    </p>
                                  </li>
                                ))}
                              </ul>
                            )}
                          </div>

                          <div className="space-y-2">
                            <h4 className="text-type-sm m-0 font-semibold tabular-nums">
                              Vocabulary ({pageDetail.vocab.length})
                            </h4>
                            {pageDetail.vocab.length === 0 ? (
                              <p
                                className="text-type-sm m-0"
                                style={{ color: "var(--muted)" }}
                              >
                                No vocabulary linked to this page.
                              </p>
                            ) : (
                              <ul className="m-0 list-none space-y-2 p-0">
                                {pageDetail.vocab.map((item) => (
                                  <li
                                    key={item.id}
                                    className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 border-b pb-2 last:border-b-0 last:pb-0"
                                    style={{ borderColor: "var(--border)" }}
                                  >
                                    {item.article ? (
                                      <span
                                        className={`rounded-sm border px-1.5 py-0.5 text-type-sm font-medium ${ARTICLE_CLASSES[item.article]}`}
                                      >
                                        {item.article}
                                      </span>
                                    ) : null}
                                    <span className="text-type-body font-medium">
                                      {item.lemma}
                                    </span>
                                    <span
                                      className="text-type-sm"
                                      style={{ color: "var(--muted)" }}
                                    >
                                      {item.en} / {item.vi}
                                    </span>
                                  </li>
                                ))}
                              </ul>
                            )}
                          </div>
                        </div>
                      )}
                    </aside>
                  </div>
                </section>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
