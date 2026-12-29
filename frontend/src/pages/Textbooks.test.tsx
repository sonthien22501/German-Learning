import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Textbooks } from "./Textbooks";
import * as client from "../api/client";
import type {
  HealthResponse,
  TextbookIngestResponse,
  TextbookLedgerResponse,
  TextbookPageDetail,
  TextbooksSummaryResponse,
  TextbookSummary,
} from "../types";

vi.mock("../api/client", async () => {
  const actual = await vi.importActual<typeof client>("../api/client");
  return {
    ...actual,
    getHealth: vi.fn(),
    getTextbooks: vi.fn(),
    scanTextbooks: vi.fn(),
    getTextbookLedger: vi.fn(),
    getTextbookPageDetail: vi.fn(),
    ingestTextbookPages: vi.fn(),
  };
});

const BOOK_A11: TextbookSummary = {
  book_id: "a1-1",
  filename: "A1.1.pdf",
  default_stage_code: "A1.1",
  book_kind: "coursebook",
  total_pages: 4,
  pending_pages: 1,
  extracted_pages: 1,
  no_content_pages: 1,
  failed_pages: 1,
  coverage_pct: 50,
  missing_gaps: 0,
  concepts_count: 1,
  vocab_count: 2,
  exercises_count: 2,
  registered_at: "2026-12-28T10:00:00+00:00",
  updated_at: "2026-12-28T10:05:00+00:00",
};

const BOOK_GRAMMATIK: TextbookSummary = {
  book_id: "grammatikaktiv",
  filename: "Grammatikaktiv.pdf",
  default_stage_code: "A1.1",
  book_kind: "grammar_workbook",
  total_pages: 10,
  pending_pages: 10,
  extracted_pages: 0,
  no_content_pages: 0,
  failed_pages: 0,
  coverage_pct: 0,
  missing_gaps: 1,
  concepts_count: 0,
  vocab_count: 0,
  exercises_count: 0,
  registered_at: "2026-12-28T10:00:00+00:00",
  updated_at: "2026-12-28T10:00:00+00:00",
};

const SUMMARY_EMPTY: TextbooksSummaryResponse = {
  books_dir: "/tmp/German",
  total_books: 0,
  total_pages: 0,
  completed_pages: 0,
  coverage_pct: 0,
  books: [],
};

const SUMMARY_TWO_BOOKS: TextbooksSummaryResponse = {
  books_dir: "/tmp/German",
  total_books: 2,
  total_pages: 14,
  completed_pages: 2,
  coverage_pct: 14.29,
  books: [BOOK_A11, BOOK_GRAMMATIK],
};

const LEDGER_A11: TextbookLedgerResponse = {
  book: BOOK_A11,
  status_filter: null,
  offset: 0,
  limit: 25,
  total_matching: 4,
  pages: [
    {
      page_number: 1,
      status: "extracted",
      extraction_method: "pymupdf_text",
      detected_stage_code: "A1.1",
      chapter_label: "Kapitel 1: Guten Tag",
      concepts_count: 1,
      vocab_count: 2,
      exercises_count: 2,
      error_message: "",
      processed_at: "2026-12-28T10:05:00+00:00",
    },
    {
      page_number: 2,
      status: "no_content",
      extraction_method: "pymupdf_blank",
      detected_stage_code: "A1.1",
      chapter_label: "",
      concepts_count: 0,
      vocab_count: 0,
      exercises_count: 0,
      error_message: "",
      processed_at: "2026-12-28T10:05:01+00:00",
    },
    {
      page_number: 3,
      status: "failed",
      extraction_method: "",
      detected_stage_code: "A1.1",
      chapter_label: "",
      concepts_count: 0,
      vocab_count: 0,
      exercises_count: 0,
      error_message: "OCR timed out",
      processed_at: null,
    },
    {
      page_number: 4,
      status: "pending",
      extraction_method: "",
      detected_stage_code: "",
      chapter_label: "",
      concepts_count: 0,
      vocab_count: 0,
      exercises_count: 0,
      error_message: "",
      processed_at: null,
    },
  ],
};

const PAGE_1_DETAIL: TextbookPageDetail = {
  book_id: "a1-1",
  page_number: 1,
  status: "extracted",
  extraction_method: "pymupdf_text",
  detected_stage_code: "A1.1",
  chapter_label: "Kapitel 1: Guten Tag",
  raw_text: "Kapitel 1: Guten Tag. Der Tisch ist groß. Das Buch ist neu.",
  page_hash: "abc123def456",
  concepts_count: 1,
  vocab_count: 2,
  exercises_count: 2,
  error_message: "",
  processed_at: "2026-12-28T10:05:00+00:00",
  concepts: [
    {
      id: "tb_a1-1_p0001_c1",
      stage_code: "A1.1",
      title_de: "Bestimmter Artikel im Nominativ",
      title_en: "Definite article in nominative",
      title_vi: "Mạo từ xác định ở cách 1",
      explanation_en: "Use der, die, or das with each German noun.",
      explanation_vi: "Dùng der, die, hoặc das với mỗi danh từ tiếng Đức.",
      formula: "der / die / das + Nomen",
      examples: ["Der Tisch ist groß."],
      order_index: 1011,
    },
  ],
  vocab: [
    {
      id: "v_tisch",
      stage_code: "A1.1",
      lemma: "Tisch",
      article: "der",
      plural: "die Tische",
      pos: "noun",
      en: "table",
      vi: "cái bàn",
      example_de: "Der Tisch ist groß.",
      example_en: "The table is big.",
      example_vi: "Cái bàn lớn.",
    },
    {
      id: "v_buch",
      stage_code: "A1.1",
      lemma: "Buch",
      article: "das",
      plural: "die Bücher",
      pos: "noun",
      en: "book",
      vi: "quyển sách",
      example_de: "Das Buch ist neu.",
      example_en: "The book is new.",
      example_vi: "Quyển sách mới.",
    },
  ],
  exercises: [],
};

const HEALTH_NO_GEMINI: HealthResponse = {
  status: "ok",
  stages: 8,
  gemini_enabled: false,
  whisper_enabled: false,
};

describe("Textbooks workspace", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(client.getHealth).mockResolvedValue(HEALTH_NO_GEMINI);
    vi.mocked(client.getTextbooks).mockResolvedValue(SUMMARY_TWO_BOOKS);
    vi.mocked(client.getTextbookLedger).mockResolvedValue(LEDGER_A11);
    vi.mocked(client.getTextbookPageDetail).mockResolvedValue(PAGE_1_DETAIL);
  });

  it("renders empty state and triggers scan", async () => {
    vi.mocked(client.getTextbooks).mockResolvedValueOnce(SUMMARY_EMPTY);
    vi.mocked(client.scanTextbooks).mockResolvedValueOnce(SUMMARY_TWO_BOOKS);

    render(<Textbooks onPracticeStage={vi.fn()} />);

    expect(
      await screen.findByText(/No textbooks registered yet/i),
    ).toBeInTheDocument();
    expect(screen.queryByText(/NaN/)).not.toBeInTheDocument();

    const scanButtons = screen.getAllByRole("button", {
      name: /Scan textbooks/i,
    });
    fireEvent.click(scanButtons[0]);

    await waitFor(() => {
      expect(client.scanTextbooks).toHaveBeenCalledTimes(1);
    });
    expect(await screen.findByText("A1.1.pdf")).toBeInTheDocument();
    expect(screen.getByText("Grammatikaktiv.pdf")).toBeInTheDocument();
  });

  it("displays book shelf, zero-skip ledger rows, and status filtering", async () => {
    render(<Textbooks onPracticeStage={vi.fn()} />);

    expect(await screen.findByText("A1.1.pdf")).toBeInTheDocument();
    expect(screen.getByText("Grammatikaktiv.pdf")).toBeInTheDocument();
    expect(screen.getByText(/0 gaps/i)).toBeInTheDocument();
    expect(screen.getAllByText(/1 gap/i).length).toBeGreaterThanOrEqual(1);
    expect(await screen.findByText("Kapitel 1: Guten Tag")).toBeInTheDocument();
    expect(screen.getByText(/50%/)).toBeInTheDocument();

    const statusSelect = screen.getByLabelText(/Filter by status/i);
    vi.mocked(client.getTextbookLedger).mockResolvedValueOnce({
      ...LEDGER_A11,
      status_filter: "failed",
      total_matching: 1,
      pages: [LEDGER_A11.pages[2]],
    });
    fireEvent.change(statusSelect, { target: { value: "failed" } });

    await waitFor(() => {
      expect(client.getTextbookLedger).toHaveBeenLastCalledWith("a1-1", {
        status: "failed",
        offset: 0,
        limit: 25,
      });
    });
    expect(await screen.findByText("OCR timed out")).toBeInTheDocument();
  });

  it("triggers batch ingestion and retry failed with disabled Gemini option when unavailable", async () => {
    const ingestResp: TextbookIngestResponse = {
      book_id: "a1-1",
      processed: 1,
      results: [],
      book_summary: {
        ...BOOK_A11,
        pending_pages: 0,
        extracted_pages: 2,
        coverage_pct: 75,
      },
    };
    vi.mocked(client.ingestTextbookPages).mockResolvedValue(ingestResp);
    const onCurriculumUpdated = vi.fn();

    render(
      <Textbooks
        onPracticeStage={vi.fn()}
        onCurriculumUpdated={onCurriculumUpdated}
      />,
    );

    await screen.findByText("A1.1.pdf");

    const geminiCheckbox = screen.getByRole("checkbox", {
      name: /Use Gemini Vision/i,
    });
    expect(geminiCheckbox).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: /Ingest next batch/i }));
    await waitFor(() => {
      expect(client.ingestTextbookPages).toHaveBeenCalledWith("a1-1", {
        max_pages: 5,
        use_gemini: false,
      });
    });
    expect(onCurriculumUpdated).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: /Retry failed/i }));
    await waitFor(() => {
      expect(client.ingestTextbookPages).toHaveBeenCalledWith("a1-1", {
        max_pages: 5,
        retry_failed: true,
        use_gemini: false,
      });
    });
  });

  it("opens page detail inspector and hands off to Practice", async () => {
    const onPracticeStage = vi.fn();
    render(<Textbooks onPracticeStage={onPracticeStage} />);

    await screen.findByText("Kapitel 1: Guten Tag");
    fireEvent.click(screen.getByRole("button", { name: /Inspect page 1/i }));

    await waitFor(() => {
      expect(client.getTextbookPageDetail).toHaveBeenCalledWith("a1-1", 1);
    });
    expect(
      await screen.findByText(/Bestimmter Artikel im Nominativ/i),
    ).toBeInTheDocument();
    expect(screen.getByText("Tisch")).toBeInTheDocument();
    expect(screen.getByText(/table/i)).toBeInTheDocument();
    expect(screen.getByText(/cái bàn/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Practice A1\.1/i }));
    expect(onPracticeStage).toHaveBeenCalledWith("A1.1");
  });

  it("handles ingestion error cleanly and re-enables trigger button", async () => {
    vi.mocked(client.ingestTextbookPages).mockRejectedValueOnce(
      new client.ApiError(500, "PDF extraction failed on disk"),
    );

    render(<Textbooks onPracticeStage={vi.fn()} />);
    await screen.findByText("A1.1.pdf");

    const ingestBtn = screen.getByRole("button", {
      name: /Ingest next batch/i,
    });
    fireEvent.click(ingestBtn);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "PDF extraction failed on disk",
    );
    expect(ingestBtn).not.toBeDisabled();
  });

  it("clamps offset back when ledger returns empty page after filtering/ingesting and disables ingest when pending_pages is 0", async () => {
    const doneBook: TextbookSummary = {
      ...BOOK_A11,
      pending_pages: 0,
      extracted_pages: 4,
      no_content_pages: 0,
      failed_pages: 0,
      coverage_pct: 100,
    };
    const pages26 = Array.from({ length: 26 }, (_, i) => ({
      page_number: i + 1,
      status: "pending" as const,
      extraction_method: "",
      detected_stage_code: "A1.1",
      chapter_label: "",
      concepts_count: 0,
      vocab_count: 0,
      exercises_count: 0,
      error_message: "",
      processed_at: null,
    }));

    vi.mocked(client.getTextbooks).mockResolvedValue({
      ...SUMMARY_TWO_BOOKS,
      books: [doneBook],
    });
    vi.mocked(client.getTextbookLedger)
      .mockResolvedValueOnce({
        book: doneBook,
        status_filter: null,
        offset: 0,
        limit: 25,
        total_matching: 26,
        pages: pages26.slice(0, 25),
      })
      .mockResolvedValueOnce({
        book: doneBook,
        status_filter: null,
        offset: 25,
        limit: 25,
        total_matching: 2,
        pages: [],
      })
      .mockResolvedValueOnce({
        book: doneBook,
        status_filter: null,
        offset: 0,
        limit: 25,
        total_matching: 2,
        pages: pages26.slice(0, 2),
      });

    render(<Textbooks onPracticeStage={vi.fn()} />);

    await screen.findByText("A1.1.pdf");
    expect(
      screen.getByRole("button", { name: /Ingest next batch/i }),
    ).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Next" }));

    await waitFor(() => {
      expect(client.getTextbookLedger).toHaveBeenCalledWith("a1-1", {
        status: "",
        offset: 0,
        limit: 25,
      });
    });
    expect(
      await screen.findByRole("button", { name: /Inspect page 1/i }),
    ).toBeInTheDocument();
  });
});
