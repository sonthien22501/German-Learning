import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { RandomTipSpotlight } from "../components/RandomTipSpotlight";
import { KnowledgeHub } from "./KnowledgeHub";
import { Textbooks } from "./Textbooks";
import * as client from "../api/client";
import type {
  KnowledgeItem,
  KnowledgeListResponse,
  LearningResource,
  ResourceListResponse,
} from "../types";

vi.mock("../api/client", async () => {
  const actual = await vi.importActual<typeof client>("../api/client");
  return {
    ...actual,
    getHealth: vi.fn(),
    getTextbooks: vi.fn(),
    getTextbookLedger: vi.fn(),
    listKnowledge: vi.fn(),
    getRandomKnowledge: vi.fn(),
    createKnowledge: vi.fn(),
    updateKnowledge: vi.fn(),
    deleteKnowledge: vi.fn(),
    listResources: vi.fn(),
    createResource: vi.fn(),
    updateResource: vi.fn(),
    deleteResource: vi.fn(),
  };
});

const BUILTIN_TIP: KnowledgeItem = {
  id: "tip_gender_suffix_8020",
  category: "efficiency_tip",
  stage_code: "A1.1",
  title_en: "Use the 80/20 gender suffix shortcut",
  title_vi: "Áp dụng quy tắc hậu tố giống 80/20",
  body_en: "Endings -ung/-heit/-keit are always die.",
  body_vi: "Đuôi -ung/-heit/-keit luôn là die.",
  example_de: "die Zeitung",
  example_en: "the newspaper",
  example_vi: "tờ báo",
  tags: ["gender", "suffix"],
  is_builtin: true,
  is_pinned: false,
  created_at: "2026-12-28T10:00:00+00:00",
  updated_at: "2026-12-28T10:00:00+00:00",
  annotated_example: [
    {
      text: "die",
      is_noun: false,
      lemma: "die",
      article: null,
      plural: "",
      omitted_article: false,
      grammar_role: "case_article",
      en: "",
      vi: "",
    },
    {
      text: "Zeitung",
      is_noun: true,
      lemma: "Zeitung",
      article: "die",
      plural: "die Zeitungen",
      omitted_article: false,
      grammar_role: "noun",
      en: "newspaper",
      vi: "tờ báo",
    },
  ],
};

const SECOND_TIP: KnowledgeItem = {
  ...BUILTIN_TIP,
  id: "ff_bekommen",
  category: "false_friend",
  title_en: "bekommen means to get, not to become",
  title_vi: "bekommen nghĩa là nhận được, không phải trở thành",
  body_en: "Use werden to say to become.",
  body_vi: "Dùng werden khi muốn nói trở thành.",
  example_de: "Ich bekomme einen Kaffee.",
  annotated_example: [],
};

const CUSTOM_NOTE: KnowledgeItem = {
  id: "note_custom_1",
  category: "personal_note",
  stage_code: "A2.1",
  title_en: "Remember Dativ plural",
  title_vi: "Nhớ số nhiều Dativ",
  body_en: "Add -n in Dativ plural.",
  body_vi: "Thêm -n ở số nhiều Dativ.",
  example_de: "mit den Kindern",
  example_en: "with the children",
  example_vi: "với bọn trẻ",
  tags: ["dativ"],
  is_builtin: false,
  is_pinned: false,
  created_at: "2026-12-28T11:00:00+00:00",
  updated_at: "2026-12-28T11:00:00+00:00",
};

const RESOURCE_BUILTIN: LearningResource = {
  id: "res_lingolia",
  category: "grammar",
  level_range: "A1-B2",
  title: "Lingolia Deutsch Grammar",
  url: "https://deutsch.lingolia.com/en/grammar",
  description_en: "Clear reference explanations with declension tables.",
  description_vi: "Giải thích ngữ pháp rõ ràng kèm bảng biến cách.",
  how_to_use_en: "Look up rules when stuck.",
  how_to_use_vi: "Tra cứu quy tắc khi gặp câu khó.",
  is_free: true,
  is_builtin: true,
  is_bookmarked: false,
  created_at: "2026-12-28T10:00:00+00:00",
};

const RESOURCE_CUSTOM: LearningResource = {
  id: "res_custom_1",
  category: "vocab",
  level_range: "A2-B1",
  title: "My Vocab Sheet",
  url: "https://example.org/german-vocab",
  description_en: "Custom vocabulary notes.",
  description_vi: "Ghi chú từ vựng riêng.",
  how_to_use_en: "",
  how_to_use_vi: "",
  is_free: true,
  is_builtin: false,
  is_bookmarked: false,
  created_at: "2026-12-28T11:00:00+00:00",
};

const KNOWLEDGE_LIST: KnowledgeListResponse = {
  total: 2,
  counts_by_category: {
    efficiency_tip: 1,
    grammar_hack: 0,
    false_friend: 0,
    fun_fact: 0,
    culture_note: 0,
    personal_note: 1,
  },
  items: [CUSTOM_NOTE, BUILTIN_TIP],
};

const RESOURCE_LIST: ResourceListResponse = {
  total: 2,
  counts_by_category: {
    grammar: 1,
    vocab: 1,
    dictionary: 0,
    listening: 0,
    reading: 0,
    exam: 0,
  },
  resources: [RESOURCE_BUILTIN, RESOURCE_CUSTOM],
};

describe("RandomTipSpotlight, KnowledgeHub, and ResourcesPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(client.getRandomKnowledge).mockResolvedValue(BUILTIN_TIP);
    vi.mocked(client.listKnowledge).mockResolvedValue(KNOWLEDGE_LIST);
    vi.mocked(client.listResources).mockResolvedValue(RESOURCE_LIST);
    vi.mocked(client.getHealth).mockResolvedValue({
      status: "ok",
      stages: 8,
      gemini_enabled: false,
      whisper_enabled: false,
    });
    vi.mocked(client.getTextbooks).mockResolvedValue({
      books_dir: "/tmp/German",
      total_books: 0,
      total_pages: 0,
      completed_pages: 0,
      coverage_pct: 0,
      books: [],
    });
  });

  it("RandomTipSpotlight displays EN/VI text, [die] annotated example, shuffles with exclude_id, and pins", async () => {
    vi.mocked(client.getRandomKnowledge)
      .mockResolvedValueOnce(BUILTIN_TIP)
      .mockResolvedValueOnce(SECOND_TIP);
    vi.mocked(client.updateKnowledge).mockResolvedValueOnce({
      ...BUILTIN_TIP,
      is_pinned: true,
    });

    render(<RandomTipSpotlight stage="A1.1" />);

    expect(
      await screen.findByText("Use the 80/20 gender suffix shortcut"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Áp dụng quy tắc hậu tố giống 80/20"),
    ).toBeInTheDocument();
    expect(screen.getByText("[die]")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Pin tip/i }));
    await waitFor(() => {
      expect(client.updateKnowledge).toHaveBeenCalledWith(
        "tip_gender_suffix_8020",
        { is_pinned: true },
      );
    });

    fireEvent.click(screen.getByRole("button", { name: /Shuffle tip/i }));
    await waitFor(() => {
      expect(client.getRandomKnowledge).toHaveBeenLastCalledWith({
        stage: "A1.1",
        exclude_id: "tip_gender_suffix_8020",
      });
    });
    expect(
      await screen.findByText("bekommen means to get, not to become"),
    ).toBeInTheDocument();
  });

  it("KnowledgeHub filters, creates a personal note with umlaut insertion, and hides delete on built-in tips", async () => {
    vi.mocked(client.createKnowledge).mockResolvedValueOnce({
      ...CUSTOM_NOTE,
      id: "note_new_1",
      title_en: "Umlaut test note",
      example_de: "die Tür",
    });
    vi.mocked(client.deleteKnowledge).mockResolvedValueOnce({
      deleted: true,
      id: "note_custom_1",
    });

    render(<KnowledgeHub activeStage="A1.1" onOpenResources={vi.fn()} />);

    expect(
      await screen.findByText("Remember Dativ plural"),
    ).toBeInTheDocument();
    expect(
      screen.getAllByText("Use the 80/20 gender suffix shortcut").length,
    ).toBeGreaterThanOrEqual(1);

    // Built-in item must NOT have a Delete button; custom note must have one
    const deleteButtons = screen.getAllByRole("button", { name: /Delete/i });
    expect(deleteButtons).toHaveLength(1);

    // Create new note with umlaut button insertion
    fireEvent.click(screen.getByRole("button", { name: /New note/i }));
    fireEvent.change(screen.getByLabelText("Title (EN)"), {
      target: { value: "Umlaut test note" },
    });
    fireEvent.change(screen.getByLabelText("Note (EN)"), {
      target: { value: "Practice rounded vowels." },
    });
    const exampleInput = screen.getByLabelText("German example");
    fireEvent.focus(exampleInput);
    fireEvent.change(exampleInput, { target: { value: "die T" } });
    fireEvent.click(screen.getByRole("button", { name: "ü" }));
    expect((exampleInput as HTMLInputElement).value).toBe("die Tü");

    fireEvent.click(screen.getByRole("button", { name: /Save note/i }));
    await waitFor(() => {
      expect(client.createKnowledge).toHaveBeenCalledWith(
        expect.objectContaining({
          category: "personal_note",
          title_en: "Umlaut test note",
          body_en: "Practice rounded vowels.",
          example_de: "die Tü",
        }),
      );
    });

    // Delete custom note
    fireEvent.click(
      screen.getByRole("button", { name: /Delete Remember Dativ plural/i }),
    );
    await waitFor(() => {
      expect(client.deleteKnowledge).toHaveBeenCalledWith("note_custom_1");
    });
  });

  it("Textbooks tab switches to Grammar & Vocab Resources, bookmarks, validates URL, and adds custom HTTPS resource", async () => {
    vi.mocked(client.updateResource).mockResolvedValueOnce({
      ...RESOURCE_BUILTIN,
      is_bookmarked: true,
    });
    vi.mocked(client.createResource).mockResolvedValueOnce({
      ...RESOURCE_CUSTOM,
      id: "res_custom_2",
      title: "DW Grammar Lab",
      url: "https://example.org/dw-lab",
    });

    render(<Textbooks onPracticeStage={vi.fn()} />);

    const resourcesTab = await screen.findByRole("tab", {
      name: /Grammar & Vocab Resources/i,
    });
    fireEvent.click(resourcesTab);

    expect(
      await screen.findByText("Lingolia Deutsch Grammar"),
    ).toBeInTheDocument();

    // Filter by category
    fireEvent.change(screen.getByLabelText(/Resource category/i), {
      target: { value: "grammar" },
    });
    await waitFor(() => {
      expect(client.listResources).toHaveBeenLastCalledWith(
        expect.objectContaining({ category: "grammar" }),
      );
    });

    // Bookmark built-in resource
    fireEvent.click(
      screen.getByRole("button", {
        name: /Bookmark Lingolia Deutsch Grammar/i,
      }),
    );
    await waitFor(() => {
      expect(client.updateResource).toHaveBeenCalledWith("res_lingolia", {
        is_bookmarked: true,
      });
    });

    // Reject javascript: URL client-side
    fireEvent.click(screen.getByRole("button", { name: /Add resource/i }));
    fireEvent.change(screen.getByLabelText("Resource title"), {
      target: { value: "Unsafe Link" },
    });
    fireEvent.change(screen.getByLabelText("URL"), {
      target: { value: "javascript:alert(1)" },
    });
    fireEvent.change(screen.getByLabelText("Description (EN)"), {
      target: { value: "Should be blocked." },
    });
    fireEvent.click(screen.getByRole("button", { name: /Save resource/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/http/i);
    expect(client.createResource).not.toHaveBeenCalled();

    // Accept valid HTTPS URL
    fireEvent.change(screen.getByLabelText("Resource title"), {
      target: { value: "DW Grammar Lab" },
    });
    fireEvent.change(screen.getByLabelText("URL"), {
      target: { value: "https://example.org/dw-lab" },
    });
    fireEvent.change(screen.getByLabelText("Description (EN)"), {
      target: { value: "Helpful reference." },
    });
    fireEvent.click(screen.getByRole("button", { name: /Save resource/i }));
    await waitFor(() => {
      expect(client.createResource).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "DW Grammar Lab",
          url: "https://example.org/dw-lab",
        }),
      );
    });
  });

  it("Textbooks honors initialView='resources' prop", async () => {
    render(<Textbooks initialView="resources" onPracticeStage={vi.fn()} />);
    expect(
      await screen.findByRole("tab", {
        name: /Grammar & Vocab Resources/i,
      }),
    ).toHaveAttribute("aria-selected", "true");
    expect(
      await screen.findByText("Lingolia Deutsch Grammar"),
    ).toBeInTheDocument();
  });
});
