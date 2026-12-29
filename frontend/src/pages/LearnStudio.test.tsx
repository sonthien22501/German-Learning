import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { LearnStudio } from "./LearnStudio";
import * as client from "../api/client";
import type { CurriculumResponse, StageSummary } from "../types";

vi.mock("../api/client", async () => {
  const actual = await vi.importActual<typeof client>("../api/client");
  return {
    ...actual,
    getCurriculum: vi.fn(),
    getStages: vi.fn(),
    getImmersionDigest: vi.fn(),
    promoteImmersionWords: vi.fn(),
    expandStageVocab: vi.fn(),
    annotateText: vi.fn(),
  };
});

const MOCK_STAGES: StageSummary[] = [
  {
    code: "A1.1",
    title_de: "Erste Schritte",
    title_en: "First Steps",
    title_vi: "Bước đầu tiên",
    order_index: 1,
    unlocked: true,
    mastered: false,
    concept_count: 2,
    mastered_concepts: 1,
    vocab_count: 1,
  },
  {
    code: "A1.2",
    title_de: "Alltag",
    title_en: "Daily Life",
    title_vi: "Đời sống hàng ngày",
    order_index: 2,
    unlocked: false,
    mastered: false,
    concept_count: 2,
    mastered_concepts: 0,
    vocab_count: 1,
  },
];

const MOCK_CURRICULUM: CurriculumResponse = {
  stage: {
    code: "A1.1",
    title_de: "Erste Schritte",
    title_en: "First Steps",
    title_vi: "Bước đầu tiên",
    order_index: 1,
    unlocked: true,
    mastered: false,
  },
  concepts: [
    {
      id: "c_1",
      stage_code: "A1.1",
      title_de: "Bestimmter Artikel: der / die / das",
      title_en: "Definite Articles",
      title_vi: "Mạo từ xác định",
      explanation_en: "Every German noun has a grammatical gender.",
      explanation_vi: "Mọi danh từ tiếng Đức đều có giống ngữ pháp.",
      formula: "der (m.) / die (f.) / das (n.)",
      examples: ["Der Kaffee ist heiß.", "Die Tür ist offen."],
      order_index: 1,
    },
    {
      id: "c_2",
      stage_code: "A1.1",
      title_de: "Verbposition im Aussagesatz",
      title_en: "Verb in Second Position",
      title_vi: "Vị trí động từ ở câu trần thuật",
      explanation_en: "The conjugated verb always stands in position 2.",
      explanation_vi: "Động từ đã chia luôn đứng ở vị trí số 2.",
      formula: "Subjekt + Verb (Pos. 2) + Rest",
      examples: ["Ich trinke Kaffee."],
      order_index: 2,
    },
  ],
  vocab: [
    {
      id: "v_1",
      stage_code: "A1.1",
      lemma: "Kaffee",
      article: "der",
      plural: "die Kaffees",
      pos: "noun",
      en: "coffee",
      vi: "cà phê",
      example_de: "Ich trinke einen Kaffee.",
      example_en: "I drink a coffee.",
      example_vi: "Tôi uống một ly cà phê.",
    },
    {
      id: "v_2",
      stage_code: "A1.1",
      lemma: "essen",
      article: null,
      plural: "",
      pos: "verb",
      en: "to eat",
      vi: "ăn",
      example_de: "Wir essen zusammen.",
      example_en: "We eat together.",
      example_vi: "Chúng tôi ăn cùng nhau.",
    },
  ],
};

describe("LearnStudio", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(client.getStages).mockResolvedValue(MOCK_STAGES);
    vi.mocked(client.getCurriculum).mockResolvedValue(MOCK_CURRICULUM);
  });

  it("opens on Guided session (Teach -> Remember -> Exercise) with no spoilers and re-queueing", async () => {
    const onStartPractice = vi.fn();
    render(
      <LearnStudio
        activeStage="A1.1"
        onStageChange={vi.fn()}
        onStartPractice={onStartPractice}
      />,
    );

    // Step 1: Teach — shows first word with Listen & Slow TTS buttons
    expect(await screen.findByText("Kaffee")).toBeInTheDocument();
    expect(screen.getByText(/Word 1 of 2/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Listen" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Slow" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Next word" }));
    expect(screen.getByText("essen")).toBeInTheDocument();
    expect(screen.getByText(/Word 2 of 2/i)).toBeInTheDocument();

    // Transition to Step 2: Remember
    fireEvent.click(screen.getByRole("button", { name: "Start memory check" }));
    expect(screen.getByText("coffee")).toBeInTheDocument();
    expect(screen.getByText("cà phê")).toBeInTheDocument();
    // Spoiler check: German lemma, article, example NOT rendered before reveal
    expect(screen.queryByText("Kaffee")).not.toBeInTheDocument();
    expect(
      screen.queryByText("Ich trinke einen Kaffee."),
    ).not.toBeInTheDocument();

    // Reveal answer and re-queue card via Still learning (ask again)
    fireEvent.click(screen.getByRole("button", { name: "Reveal answer" }));
    expect(screen.getByText("Kaffee")).toBeInTheDocument();
    expect(screen.getByText("Ich trinke einen Kaffee.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Still learning/i }));

    // Next card is "essen" (hidden again)
    expect(screen.getByText("to eat")).toBeInTheDocument();
    expect(screen.queryByText("essen")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Reveal answer" }));
    expect(screen.getByText("essen")).toBeInTheDocument();
    // After revealing without typing first, must write it down once to unlock "I remember it"
    expect(
      screen.getByRole("button", { name: "I remember it" }),
    ).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Write it down once/i), {
      target: { value: "essen" },
    });
    expect(
      screen.getByRole("button", { name: "I remember it" }),
    ).not.toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "I remember it" }));

    // Re-queued "Kaffee" comes back with answer hidden
    expect(screen.getByText("coffee")).toBeInTheDocument();
    expect(screen.queryByText("Kaffee")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Reveal answer" }));
    fireEvent.change(screen.getByLabelText(/Write it down once/i), {
      target: { value: "der Kaffee" },
    });
    fireEvent.click(screen.getByRole("button", { name: "I remember it" }));

    // Recall complete -> Exercise these 2 words
    const exerciseBtn = await screen.findByRole("button", {
      name: /Exercise these 2 words/i,
    });
    fireEvent.click(exerciseBtn);
    expect(onStartPractice).toHaveBeenCalledWith("A1.1", "stage", [
      "v_1",
      "v_2",
    ]);
  });

  it("calls expandStageVocab when clicking Load +15 new words and refreshes curriculum", async () => {
    vi.mocked(client.expandStageVocab).mockResolvedValue({
      stage_code: "A1.1",
      topic: "Everyday life",
      gemini_enabled: true,
      added_count: 15,
      skipped_duplicates: 0,
      total_stage_vocab: 17,
      items: [
        {
          id: "gen_new1",
          stage_code: "A1.1",
          lemma: "Brot",
          article: "das",
          plural: "die Brote",
          pos: "noun",
          en: "bread",
          vi: "bánh mì",
          example_de: "Das Brot ist frisch.",
          example_en: "The bread is fresh.",
          example_vi: "Bánh mì tươi.",
        },
      ],
    });

    render(
      <LearnStudio
        activeStage="A1.1"
        onStageChange={vi.fn()}
        onStartPractice={vi.fn()}
      />,
    );

    await screen.findByText("Kaffee");
    fireEvent.click(
      screen.getByRole("button", { name: /Load \+15 new words/i }),
    );

    await waitFor(() => {
      expect(client.expandStageVocab).toHaveBeenCalledWith({
        stage_code: "A1.1",
        topic: "Everyday life",
        count: 15,
      });
    });
    expect(await screen.findByText(/Added 15 new words/i)).toBeInTheDocument();
    expect(client.getCurriculum).toHaveBeenCalledTimes(2);
  });

  it("renders grammar lessons with formula, EN/VI explanations, step navigation, and Practice CTA", async () => {
    const onStartPractice = vi.fn();
    const onStageChange = vi.fn();

    render(
      <LearnStudio
        activeStage="A1.1"
        onStageChange={onStageChange}
        onStartPractice={onStartPractice}
      />,
    );

    await screen.findByText("Kaffee");
    fireEvent.click(screen.getByRole("button", { name: "Grammar lessons" }));

    expect(
      await screen.findByRole("heading", {
        name: "Bestimmter Artikel: der / die / das",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("der (m.) / die (f.) / das (n.)"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Every German noun has a grammatical gender."),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Mọi danh từ tiếng Đức đều có giống ngữ pháp."),
    ).toBeInTheDocument();
    expect(screen.getByText("Der Kaffee ist heiß.")).toBeInTheDocument();
    expect(screen.getByText(/1\/2 mastered/i)).toBeInTheDocument();

    // Navigate to next lesson
    fireEvent.click(screen.getByRole("button", { name: "Next lesson" }));
    expect(
      screen.getByRole("heading", { name: "Verbposition im Aussagesatz" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Subjekt + Verb (Pos. 2) + Rest"),
    ).toBeInTheDocument();

    // Navigate back
    fireEvent.click(screen.getByRole("button", { name: "Previous lesson" }));
    expect(
      screen.getByRole("heading", {
        name: "Bestimmter Artikel: der / die / das",
      }),
    ).toBeInTheDocument();

    // Change stage selector
    fireEvent.change(screen.getByLabelText("Stage"), {
      target: { value: "A1.2" },
    });
    expect(onStageChange).toHaveBeenCalledWith("A1.2");

    // Practice CTA
    fireEvent.click(screen.getByRole("button", { name: "Practice A1.1" }));
    expect(onStartPractice).toHaveBeenCalledWith("A1.1");
  });

  it("switches to Vocabulary deck showing color-coded article, plural, EN/VI meanings, and TTS button", async () => {
    render(
      <LearnStudio
        activeStage="A1.1"
        onStageChange={vi.fn()}
        onStartPractice={vi.fn()}
      />,
    );

    await screen.findByText("Kaffee");
    fireEvent.click(screen.getByRole("button", { name: "Vocabulary" }));

    expect(screen.getByText("Kaffee")).toBeInTheDocument();
    const articleBadge = screen.getByText("der");
    expect(articleBadge).toHaveClass("gender-der");
    expect(screen.getByText(/die Kaffees/)).toBeInTheDocument();
    expect(screen.getByText("coffee")).toBeInTheDocument();
    expect(screen.getByText("cà phê")).toBeInTheDocument();
    expect(screen.getByText("Ich trinke einen Kaffee.")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Listen to Kaffee/i }),
    ).toBeInTheDocument();
  });

  it("renders From your videos digest, saves individual word, and promotes top 10 into YouTube practice", async () => {
    const onStartPractice = vi.fn();
    vi.mocked(client.getImmersionDigest).mockResolvedValue({
      total_videos: 2,
      total_mined_words: 1,
      saved_count: 0,
      videos: [
        {
          video_id: "vid_1",
          title: "Morning in Berlin",
          cue_count: 12,
          first_watched_at: "2026-12-28T10:00:00Z",
          last_watched_at: "2026-12-28T12:00:00Z",
        },
      ],
      words: [
        {
          id: 1,
          lemma: "Bahnhof",
          article: "der",
          plural: "Bahnhöfe",
          en: "train station",
          vi: "nhà ga",
          example_de: "Der Bahnhof ist groß.",
          example_en: "The train station is big.",
          example_vi: "Nhà ga lớn.",
          video_id: "vid_1",
          video_title: "Morning in Berlin",
          hit_count: 4,
          distinct_videos: 2,
          last_seen_at: "2026-12-28T12:00:00Z",
          already_saved: false,
          vocab_id: null,
        },
      ],
    });
    vi.mocked(client.promoteImmersionWords).mockResolvedValue({
      promoted_count: 1,
      already_saved_count: 0,
      vocab_ids: ["yt_abc"],
      items: [],
    });

    render(
      <LearnStudio
        activeStage="A1.1"
        onStageChange={vi.fn()}
        onStartPractice={onStartPractice}
      />,
    );

    await screen.findByText("Kaffee");

    fireEvent.click(screen.getByRole("button", { name: "From your videos" }));

    expect(await screen.findByText("Bahnhof")).toBeInTheDocument();
    expect(
      screen.getByText(/2 videos watched · 1 words mined/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/Seen 4× · 2 videos/i)).toBeInTheDocument();
    expect(screen.getByText("Der Bahnhof ist groß.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Save word Bahnhof/i }));
    await screen.findByRole("button", { name: /Saved Bahnhof/i });
    expect(client.promoteImmersionWords).toHaveBeenCalledWith({
      words: [{ lemma: "Bahnhof", article: "der" }],
      stage_code: "A1.1",
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Add top 10 & practice" }),
    );
    expect(client.promoteImmersionWords).toHaveBeenCalledWith({
      top_n: 10,
      stage_code: "A1.1",
    });
    await waitFor(() => {
      expect(onStartPractice).toHaveBeenCalledWith("A1.1", "youtube");
    });
  });

  it("opens Survival & Email Reader, annotates pasted German emails via /api/annotate, and plays audio", async () => {
    vi.mocked(client.annotateText).mockResolvedValueOnce({
      text: "Die Frist endet morgen.",
      tokens: [
        {
          text: "Die",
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
          text: "Frist",
          is_noun: true,
          lemma: "Frist",
          article: "die",
          plural: "die Fristen",
          omitted_article: false,
          grammar_role: "noun",
          en: "deadline",
          vi: "hạn chót",
        },
        {
          text: "endet",
          is_noun: false,
          lemma: "enden",
          article: null,
          plural: "",
          omitted_article: false,
          grammar_role: null,
          en: "ends",
          vi: "kết thúc",
        },
      ],
    });

    render(
      <LearnStudio
        activeStage="A1.1"
        onStageChange={vi.fn()}
        onStartPractice={vi.fn()}
      />,
    );

    await screen.findByText("Kaffee");
    fireEvent.click(
      screen.getByRole("button", { name: "Survival & Email Reader" }),
    );

    const textarea = await screen.findByLabelText(
      /Paste any German email, message, or text/i,
    );
    fireEvent.change(textarea, {
      target: { value: "Die Frist endet morgen." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Analyze & Read" }));

    await waitFor(() => {
      expect(client.annotateText).toHaveBeenCalledWith(
        "Die Frist endet morgen.",
      );
    });
    expect(await screen.findByText("Frist")).toBeInTheDocument();
    expect(screen.getByText("[die]")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Listen 1.0x" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Slow 0.8x" }),
    ).toBeInTheDocument();
  });

  it("shows matched feedback in 1. Teach when typing exact article + noun and advances on Enter", async () => {
    vi.mocked(client.getCurriculum).mockResolvedValueOnce({
      ...MOCK_CURRICULUM,
      vocab: [
        {
          id: "v_bett",
          stage_code: "A1.1",
          lemma: "Bett",
          article: "das",
          plural: "die Betten",
          pos: "noun",
          en: "bed",
          vi: "cái giường",
          example_de: "Das Bett ist groß.",
          example_en: "The bed is big.",
          example_vi: "Cái giường lớn.",
        },
        MOCK_CURRICULUM.vocab[1],
      ],
    });

    render(
      <LearnStudio
        activeStage="A1.1"
        onStageChange={vi.fn()}
        onStartPractice={vi.fn()}
      />,
    );

    await screen.findByText("Bett");
    const input = screen.getByLabelText(/Type it once to lock it into memory/i);
    fireEvent.change(input, { target: { value: "das Bett" } });
    expect(
      screen.getByText(/Matched: das Bett — press Enter for next word/i),
    ).toBeInTheDocument();

    fireEvent.keyDown(input, { key: "Enter" });
    expect(await screen.findByText("essen")).toBeInTheDocument();
  });

  it("nudges about missing article and noun capitalization in 1. Teach", async () => {
    vi.mocked(client.getCurriculum).mockResolvedValueOnce({
      ...MOCK_CURRICULUM,
      vocab: [
        {
          id: "v_bett",
          stage_code: "A1.1",
          lemma: "Bett",
          article: "das",
          plural: "die Betten",
          pos: "noun",
          en: "bed",
          vi: "cái giường",
          example_de: "Das Bett ist groß.",
          example_en: "The bed is big.",
          example_vi: "Cái giường lớn.",
        },
        MOCK_CURRICULUM.vocab[1],
      ],
    });

    render(
      <LearnStudio
        activeStage="A1.1"
        onStageChange={vi.fn()}
        onStartPractice={vi.fn()}
      />,
    );

    await screen.findByText("Bett");
    const input = screen.getByLabelText(/Type it once to lock it into memory/i);

    fireEvent.change(input, { target: { value: "Bett" } });
    expect(
      screen.getByText(/Good — now include the article too: das Bett/i),
    ).toBeInTheDocument();

    fireEvent.change(input, { target: { value: "das bett" } });
    expect(
      screen.getByText(/Almost! Capitalize German nouns: das Bett/i),
    ).toBeInTheDocument();
  });

  it("checks typed answer in 2. Remember, inserts umlauts via UmlautBar, and reveals confirmation", async () => {
    render(
      <LearnStudio
        activeStage="A1.1"
        onStageChange={vi.fn()}
        onStartPractice={vi.fn()}
      />,
    );

    await screen.findByText("Kaffee");
    fireEvent.click(screen.getByRole("button", { name: "Next word" }));
    fireEvent.click(screen.getByRole("button", { name: "Start memory check" }));

    const input = screen.getByLabelText(/Type the German word from memory/i);
    fireEvent.click(screen.getByRole("button", { name: "ä" }));
    expect(input).toHaveValue("ä");

    fireEvent.change(input, { target: { value: "der Kaffee" } });
    fireEvent.click(
      screen.getByRole("button", { name: "Check written answer" }),
    );

    expect(
      await screen.findByText(/Typed from memory: der Kaffee!/i),
    ).toBeInTheDocument();
    expect(screen.getByText("Kaffee")).toBeInTheDocument();
  });
});
