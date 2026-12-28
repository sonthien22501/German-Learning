import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { PopupMode } from "./PopupMode";
import { ExamCenter } from "./ExamCenter";
import { Roadmap } from "./Roadmap";
import * as client from "../api/client";
import type {
  ExamStartResponse,
  ExamSubmitResponse,
  ExerciseResponse,
  ExerciseSubmitResponse,
  StageSummary,
  TickerItem,
} from "../types";

vi.mock("../api/client", async () => {
  const actual = await vi.importActual<typeof client>("../api/client");
  return {
    ...actual,
    getNextExercise: vi.fn(),
    submitExercise: vi.fn(),
    getTicker: vi.fn(),
    requestSnooze: vi.fn(),
    startExam: vi.fn(),
    submitExam: vi.fn(),
    getStages: vi.fn(),
    getCurriculum: vi.fn(),
  };
});

const SAMPLE_EXERCISE = (id: string): ExerciseResponse => ({
  exercise_id: id,
  question_hash: `hash_${id}`,
  stage: "A1.1",
  concept_id: "a11_articles",
  vocab_id: "v_tuer",
  exercise_type: "article_gender",
  prompt_de: "___ Tür",
  prompt_en: "Choose the article for Tür (door).",
  prompt_vi: "Chọn mạo từ cho Tür (cửa).",
  annotated_tokens: [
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
  ],
  options: ["der", "die", "das"],
  expected_hint: "die Türen",
  grammar_rule: {
    title_de: "Bestimmter Artikel",
    title_en: "Definite Articles",
    title_vi: "Mạo từ xác định",
    explanation_en: "Memorize noun gender.",
    explanation_vi: "Học thuộc giống danh từ.",
  },
});

const SUBMIT_OK: ExerciseSubmitResponse = {
  correct: true,
  expected_answer: "die",
  user_answer: "die",
  explanation_en: "Tür is feminine.",
  explanation_vi: "Tür là giống cái.",
  annotated_solution: [],
  next_review_days: 1,
  variant_queued: false,
};

const TICKER_ITEM: TickerItem = {
  vocab_id: "v_tuer",
  article: "die",
  lemma: "Tür",
  plural: "die Türen",
  en: "door",
  vi: "cửa",
  stage: "A1.1",
  example_de: "Die Tür ist offen.",
  example_en: "The door is open.",
  example_vi: "Cửa đang mở.",
};

const STAGES_LIST: StageSummary[] = [
  "A1.1",
  "A1.2",
  "A2.1",
  "A2.2",
  "B1.1",
  "B1.2",
  "B2.1",
  "B2.2",
].map((code, idx) => ({
  code,
  title_de: `Stufe ${code}`,
  title_en: `Stage ${code} English`,
  title_vi: `Cấp độ ${code} Tiếng Việt`,
  order_index: idx + 1,
  unlocked: idx === 0,
  mastered: false,
  concept_count: 4,
  mastered_concepts: idx === 0 ? 1 : 0,
  vocab_count: 20,
}));

describe("PopupMode, ExamCenter, and Roadmap", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("keeps Snooze 30m disabled until 3 exercises are completed, then calls requestSnooze(30, 3)", async () => {
    vi.mocked(client.getTicker).mockResolvedValueOnce(TICKER_ITEM);
    vi.mocked(client.getNextExercise)
      .mockResolvedValueOnce(SAMPLE_EXERCISE("ex_1"))
      .mockResolvedValueOnce(SAMPLE_EXERCISE("ex_2"))
      .mockResolvedValueOnce(SAMPLE_EXERCISE("ex_3"));
    vi.mocked(client.submitExercise).mockResolvedValue(SUBMIT_OK);
    vi.mocked(client.requestSnooze).mockResolvedValueOnce({
      snoozed_until: "2026-12-28T22:30:00+00:00",
      accepted: true,
      required_words: 3,
    });

    render(<PopupMode activeStage="A1.1" />);

    const snoozeBtn = await screen.findByRole("button", {
      name: /Snooze 30m/i,
    });
    expect(snoozeBtn).toBeDisabled();

    for (let i = 0; i < 3; i++) {
      await screen.findByRole("button", { name: "die" });
      fireEvent.click(screen.getByRole("button", { name: "die" }));
      fireEvent.click(screen.getByRole("button", { name: "Check answer" }));
      await screen.findByText("Tür is feminine.");
      if (i < 2) {
        fireEvent.click(screen.getByRole("button", { name: "Next" }));
      }
    }

    await waitFor(() => {
      expect(snoozeBtn).toBeEnabled();
    });
    fireEvent.click(snoozeBtn);

    await waitFor(() => {
      expect(client.requestSnooze).toHaveBeenCalledWith(30, 3);
    });
    expect(
      await screen.findByText(/Snoozed for 30 minutes/i),
    ).toBeInTheDocument();
  });

  it("starts a limit_test, submits answers, and shows unlocked next stage state", async () => {
    const startRes: ExamStartResponse = {
      exam_id: "exam_42",
      stage: "A1.1",
      mode: "limit_test",
      pass_threshold: 80,
      questions: [
        {
          question_id: "q_1",
          question_hash: "h_1",
          stage: "A1.1",
          concept_id: "a11_articles",
          exercise_type: "article_gender",
          prompt_de: "___ Tür",
          prompt_en: "Door article",
          prompt_vi: "Mạo từ cửa",
          annotated_tokens: [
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
          ],
          options: ["der", "die", "das"],
          expected_hint: "",
        },
      ],
    };
    const submitRes: ExamSubmitResponse = {
      exam_id: "exam_42",
      score_pct: 100,
      passed: true,
      unlocked_next_stage: "A1.2",
      results: [
        {
          question_id: "q_1",
          concept_id: "a11_articles",
          correct: true,
          user_answer: "die",
          expected_answer: "die",
          explanation_en: "Feminine noun.",
          explanation_vi: "Danh từ giống cái.",
        },
      ],
    };

    vi.mocked(client.startExam).mockResolvedValueOnce(startRes);
    vi.mocked(client.submitExam).mockResolvedValueOnce(submitRes);

    render(
      <ExamCenter
        activeStage="A1.1"
        onStageChange={vi.fn()}
        initialMode="limit_test"
        onStageUnlocked={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Start limit test" }));
    await screen.findByText("Door article");
    expect(screen.queryByText("[die]")).not.toBeInTheDocument();
    expect(screen.getByText("Tür").closest("button")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "die" }));
    fireEvent.click(screen.getByRole("button", { name: "Submit exam" }));

    expect(await screen.findByText("100%")).toBeInTheDocument();
    expect(screen.getByText(/Stage A1.2 unlocked/i)).toBeInTheDocument();
  });

  it("hides German answer before submission on trilingual_translate and sentence_order exam questions", async () => {
    const startRes: ExamStartResponse = {
      exam_id: "exam_nospoiler",
      stage: "A1.1",
      mode: "mock_exam",
      pass_threshold: 70,
      questions: [
        {
          question_id: "q_tr",
          question_hash: "h_tr",
          stage: "A1.1",
          concept_id: "a11_articles",
          exercise_type: "trilingual_translate",
          prompt_de: "Ich habe keinen Schlüssel.",
          prompt_en: "Translate: I have no key.",
          prompt_vi: "Dịch: Tôi không có chìa khóa.",
          annotated_tokens: [
            {
              text: "Schlüssel",
              is_noun: true,
              lemma: "Schlüssel",
              article: "der",
              plural: "die Schlüssel",
              omitted_article: true,
              grammar_role: "noun",
              en: "key",
              vi: "chìa khóa",
            },
          ],
          options: [],
          expected_hint: "Ich habe keinen Schlüssel.",
        },
        {
          question_id: "q_ord",
          question_hash: "h_ord",
          stage: "A1.1",
          concept_id: "a11_order",
          exercise_type: "sentence_order",
          prompt_de: "Heute trinke ich Kaffee.",
          prompt_en: "Order: Today I drink coffee.",
          prompt_vi: "Sắp xếp: Hôm nay tôi uống cà phê.",
          annotated_tokens: [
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
          ],
          options: ["Kaffee.", "ich", "Heute", "trinke"],
          expected_hint: "Heute trinke ich Kaffee.",
        },
      ],
    };
    vi.mocked(client.startExam).mockResolvedValueOnce(startRes);

    render(
      <ExamCenter
        activeStage="A1.1"
        onStageChange={vi.fn()}
        initialMode="mock_exam"
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Start mock exam" }));
    expect(
      await screen.findByText("Translate: I have no key."),
    ).toBeInTheDocument();
    expect(screen.queryByText("Schlüssel")).not.toBeInTheDocument();
    expect(screen.queryByText("Kaffee")).not.toBeInTheDocument();
    expect(screen.queryByText("[der]")).not.toBeInTheDocument();
  });

  it("lists all 8 stages A1.1 through B2.2 with EN/VI titles and triggers Learn, Practice, and Limit Test", async () => {
    vi.mocked(client.getStages).mockResolvedValueOnce(STAGES_LIST);
    const onLearn = vi.fn();
    const onPractice = vi.fn();
    const onLimitTest = vi.fn();

    render(
      <Roadmap
        activeStage="A1.1"
        onLearnStage={onLearn}
        onPracticeStage={onPractice}
        onLimitTestStage={onLimitTest}
      />,
    );

    for (const code of [
      "A1.1",
      "A1.2",
      "A2.1",
      "A2.2",
      "B1.1",
      "B1.2",
      "B2.1",
      "B2.2",
    ]) {
      expect(await screen.findByText(code)).toBeInTheDocument();
      expect(screen.getByText(`Stage ${code} English`)).toBeInTheDocument();
      expect(screen.getByText(`Cấp độ ${code} Tiếng Việt`)).toBeInTheDocument();
    }

    fireEvent.click(screen.getByRole("button", { name: "Learn A1.1" }));
    expect(onLearn).toHaveBeenCalledWith("A1.1");

    fireEvent.click(screen.getByRole("button", { name: "Practice A1.1" }));
    expect(onPractice).toHaveBeenCalledWith("A1.1");

    fireEvent.click(screen.getByRole("button", { name: "Limit test A1.1" }));
    expect(onLimitTest).toHaveBeenCalledWith("A1.1");
  });
});
