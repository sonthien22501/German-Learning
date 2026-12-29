import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { GermanAnnotatedText } from "./GermanAnnotatedText";
import { UmlautBar } from "./UmlautBar";
import * as client from "../api/client";
import type { AnnotatedToken } from "../types";

vi.mock("../api/client", async () => {
  const actual = await vi.importActual<typeof client>("../api/client");
  return {
    ...actual,
    lookupWord: vi.fn(),
    saveVocabWord: vi.fn(),
  };
});

describe("GermanAnnotatedText", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });
  it("renders [die] prefix badge for omitted_article noun and reveals plural, EN, and VI on click", () => {
    const tokens: AnnotatedToken[] = [
      {
        text: "Tür",
        is_noun: true,
        lemma: "Tür",
        article: "die",
        plural: "die Türen",
        omitted_article: true,
        grammar_role: "noun",
        en: "door",
        vi: "cửa",
      },
      {
        text: "offen",
        is_noun: false,
        lemma: "offen",
        article: null,
        plural: "",
        omitted_article: false,
        grammar_role: null,
        en: "",
        vi: "",
      },
    ];

    render(<GermanAnnotatedText tokens={tokens} showAllArticles={false} />);

    const badge = screen.getByText("[die]");
    expect(badge).toBeInTheDocument();
    expect(badge.closest("button")).toHaveClass("gender-die");
    expect(screen.getByText("Tür")).toBeInTheDocument();

    fireEvent.click(badge.closest("button")!);

    expect(screen.getByText("die Türen")).toBeInTheDocument();
    expect(screen.getByText("door")).toBeInTheDocument();
    expect(screen.getByText("cửa")).toBeInTheDocument();
  });

  it("applies grammar highlight classes for case_article, connector, and separable_prefix", () => {
    const tokens: AnnotatedToken[] = [
      {
        text: "weil",
        is_noun: false,
        lemma: "weil",
        article: null,
        plural: "",
        omitted_article: false,
        grammar_role: "connector",
        en: "",
        vi: "",
      },
      {
        text: "der",
        is_noun: false,
        lemma: "der",
        article: null,
        plural: "",
        omitted_article: false,
        grammar_role: "case_article",
        en: "",
        vi: "",
      },
      {
        text: "Zug",
        is_noun: true,
        lemma: "Zug",
        article: "der",
        plural: "die Züge",
        omitted_article: false,
        grammar_role: "noun",
        en: "train",
        vi: "tàu hỏa",
      },
      {
        text: "an",
        is_noun: false,
        lemma: "an",
        article: null,
        plural: "",
        omitted_article: false,
        grammar_role: "separable_prefix",
        en: "",
        vi: "",
      },
    ];

    render(<GermanAnnotatedText tokens={tokens} showAllArticles={true} />);

    expect(screen.getByText("weil")).toHaveClass("role-connector");
    expect(screen.getByText("der")).toHaveClass("gender-der");
    expect(screen.getByText("an")).toHaveClass("role-separable-prefix");
    expect(screen.getByText("[der]")).toBeInTheDocument();
  });

  it("hides explicit [article] prefix for non-omitted nouns when showAllArticles is false", () => {
    const tokens: AnnotatedToken[] = [
      {
        text: "Das",
        is_noun: false,
        lemma: "das",
        article: null,
        plural: "",
        omitted_article: false,
        grammar_role: "case_article",
        en: "",
        vi: "",
      },
      {
        text: "Buch",
        is_noun: true,
        lemma: "Buch",
        article: "das",
        plural: "die Bücher",
        omitted_article: false,
        grammar_role: "noun",
        en: "book",
        vi: "quyển sách",
      },
    ];

    render(<GermanAnnotatedText tokens={tokens} showAllArticles={false} />);
    expect(screen.queryByText("[das]")).not.toBeInTheDocument();
    expect(screen.getByText("Buch").closest("button")).toHaveClass(
      "gender-das",
    );
  });

  it("triggers onInsert for German umlauts and sharp s while preserving input focus", () => {
    const onInsert = vi.fn();
    render(<UmlautBar onInsert={onInsert} />);

    for (const ch of ["ä", "ö", "ü", "Ä", "Ö", "Ü", "ß"]) {
      const btn = screen.getByRole("button", { name: ch });
      const mouseDownEvent = new MouseEvent("mousedown", {
        bubbles: true,
        cancelable: true,
      });
      btn.dispatchEvent(mouseDownEvent);
      expect(mouseDownEvent.defaultPrevented).toBe(true);
      fireEvent.click(btn);
      expect(onInsert).toHaveBeenCalledWith(ch);
    }
  });

  it("renders blank placeholder token and hides article badges, gender colors, and noun popover when hideArticles is true", () => {
    const tokens: AnnotatedToken[] = [
      {
        text: "Ich",
        is_noun: false,
        lemma: "ich",
        article: null,
        plural: "",
        omitted_article: false,
        grammar_role: null,
        en: "",
        vi: "",
      },
      {
        text: "___",
        is_noun: false,
        lemma: "___",
        article: null,
        plural: "",
        omitted_article: false,
        grammar_role: null,
        en: "",
        vi: "",
      },
      {
        text: "Kaffee",
        is_noun: true,
        lemma: "Kaffee",
        article: "der",
        plural: "die Kaffees",
        omitted_article: true,
        grammar_role: "noun",
        en: "coffee",
        vi: "cà phê",
      },
    ];

    render(
      <GermanAnnotatedText
        tokens={tokens}
        showAllArticles={true}
        hideArticles={true}
      />,
    );

    const blank = screen.getByLabelText("blank");
    expect(blank).toHaveTextContent("___");

    expect(screen.queryByText("[der]")).not.toBeInTheDocument();
    const kaffee = screen.getByText("Kaffee");
    expect(kaffee.closest("button")).toBeNull();
    expect(kaffee).not.toHaveClass("gender-der");
  });

  it("opens dictionary dialog for non-noun words, fetches lookupWord, and shows Listen/Slow/Save buttons", async () => {
    vi.mocked(client.lookupWord).mockResolvedValueOnce({
      word: "müde",
      lemma: "müde",
      pos: "adjective",
      article: "",
      plural: "",
      en: "tired",
      vi: "mệt mỏi",
      note_en: "Common after sein.",
      note_vi: "Phổ biến sau sein.",
      source: "gemini",
    });
    vi.mocked(client.saveVocabWord).mockResolvedValueOnce({
      vocab_id: "yt_123",
      already_saved: false,
      stage_code: "A1.1",
      lemma: "müde",
      article: "",
      plural: "",
      en: "tired",
      vi: "mệt mỏi",
      example_de: "Ich bin müde.",
      example_en: "",
      example_vi: "",
    });

    const tokens: AnnotatedToken[] = [
      {
        text: "Ich",
        is_noun: false,
        lemma: "ich",
        article: null,
        plural: "",
        omitted_article: false,
        grammar_role: null,
        en: "I",
        vi: "tôi",
      },
      {
        text: "müde",
        is_noun: false,
        lemma: "müde",
        article: null,
        plural: "",
        omitted_article: false,
        grammar_role: null,
        en: "",
        vi: "",
      },
      {
        text: ".",
        is_noun: false,
        lemma: ".",
        article: null,
        plural: "",
        omitted_article: false,
        grammar_role: null,
        en: "",
        vi: "",
      },
    ];

    render(<GermanAnnotatedText tokens={tokens} sentenceDe="Ich bin müde." />);

    expect(screen.getByText(".").closest("button")).toBeNull();
    const wordBtn = screen.getByRole("button", { name: "müde" });
    fireEvent.click(wordBtn);

    expect(screen.getByRole("dialog")).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByText("tired")).toBeInTheDocument();
    });
    expect(screen.getByText("mệt mỏi")).toBeInTheDocument();
    expect(screen.getByText("adjective")).toBeInTheDocument();
    expect(client.lookupWord).toHaveBeenCalledWith({
      word: "müde",
      sentence_de: "Ich bin müde.",
    });

    expect(screen.getByRole("button", { name: "Listen" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Slow" })).toBeInTheDocument();

    const saveBtn = screen.getByRole("button", { name: "Save word" });
    fireEvent.click(saveBtn);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Saved" })).toBeInTheDocument();
    });
    expect(client.saveVocabWord).toHaveBeenCalledWith(
      expect.objectContaining({
        lemma: "müde",
        en: "tired",
        vi: "mệt mỏi",
        example_de: "Ich bin müde.",
      }),
    );
  });

  it("keeps lookup cache case-sensitive so Essen and essen do not collide", async () => {
    vi.mocked(client.lookupWord)
      .mockResolvedValueOnce({
        word: "Essen",
        lemma: "Essen",
        pos: "noun",
        article: "das",
        plural: "",
        en: "food",
        vi: "đồ ăn",
        note_en: "",
        note_vi: "",
        source: "dict",
      })
      .mockResolvedValueOnce({
        word: "essen",
        lemma: "essen",
        pos: "verb",
        article: "",
        plural: "",
        en: "to eat",
        vi: "ăn",
        note_en: "",
        note_vi: "",
        source: "dict",
      });

    const tokens: AnnotatedToken[] = [
      {
        text: "Essen",
        is_noun: false,
        lemma: "Essen",
        article: null,
        plural: "",
        omitted_article: false,
        grammar_role: null,
        en: "",
        vi: "",
      },
      {
        text: "essen",
        is_noun: false,
        lemma: "essen",
        article: null,
        plural: "",
        omitted_article: false,
        grammar_role: null,
        en: "",
        vi: "",
      },
    ];

    render(
      <GermanAnnotatedText tokens={tokens} sentenceDe="Wir Essen essen." />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Essen" }));
    expect(await screen.findByText("food")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "essen" }));
    expect(await screen.findByText("to eat")).toBeInTheDocument();
    expect(client.lookupWord).toHaveBeenCalledTimes(2);
  });

  it("closes active popover when tokens change and scopes lookup cache by sentence context", async () => {
    vi.mocked(client.lookupWord)
      .mockResolvedValueOnce({
        word: "Bank",
        lemma: "Bank",
        pos: "noun",
        article: "die",
        plural: "die Bänke",
        en: "bench",
        vi: "ghế dài",
        note_en: "",
        note_vi: "",
        source: "dict",
      })
      .mockResolvedValueOnce({
        word: "Bank",
        lemma: "Bank",
        pos: "noun",
        article: "die",
        plural: "die Banken",
        en: "bank",
        vi: "ngân hàng",
        note_en: "",
        note_vi: "",
        source: "dict",
      });

    const firstTokens: AnnotatedToken[] = [
      {
        text: "Bank",
        is_noun: false,
        lemma: "Bank",
        article: null,
        plural: "",
        omitted_article: false,
        grammar_role: null,
        en: "",
        vi: "",
      },
    ];
    const secondTokens: AnnotatedToken[] = [
      {
        text: "Bank",
        is_noun: false,
        lemma: "Bank",
        article: null,
        plural: "",
        omitted_article: false,
        grammar_role: null,
        en: "",
        vi: "",
      },
    ];

    const { rerender } = render(
      <GermanAnnotatedText
        tokens={firstTokens}
        sentenceDe="Ich sitze auf der Bank."
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Bank" }));
    expect(await screen.findByText("bench")).toBeInTheDocument();

    rerender(
      <GermanAnnotatedText
        tokens={secondTokens}
        sentenceDe="Ich gehe zur Bank."
      />,
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Bank" }));
    expect(await screen.findByText("bank")).toBeInTheDocument();
    expect(client.lookupWord).toHaveBeenCalledTimes(2);
  });
});
