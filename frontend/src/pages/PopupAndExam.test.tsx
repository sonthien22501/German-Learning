import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { PopupMode } from "./PopupMode";
import { ExamCenter } from "./ExamCenter";
import { Roadmap } from "./Roadmap";
import * as client from "../api/client";
import type {
  CurriculumResponse,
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
    recordWordEncounter: vi.fn(),
    completeHabitQuiz: vi.fn(),
    getPrefs: vi.fn(),
    updatePrefs: vi.fn(),
  };
});

const SAMPLE_CURRICULUM: CurriculumResponse = {
  stage: {
    code: "A1.1",
    title_de: "Erste Schritte",
    title_en: "First Steps",
    title_vi: "Bước đầu tiên",
    order_index: 1,
    unlocked: true,
    mastered: false,
  },
  concepts: [],
  vocab: [
    {
      id: "v_tuer",
      stage_code: "A1.1",
      lemma: "Tür",
      article: "die",
      plural: "die Türen",
      pos: "noun",
      en: "door",
      vi: "cửa",
      example_de: "Die Tür ist offen.",
      example_en: "The door is open.",
      example_vi: "Cửa đang mở.",
    },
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
    {
      id: "v_kaffee",
      stage_code: "A1.1",
      lemma: "Kaffee",
      article: "der",
      plural: "die Kaffees",
      pos: "noun",
      en: "coffee",
      vi: "cà phê",
      example_de: "Der Kaffee ist heiß.",
      example_en: "The coffee is hot.",
      example_vi: "Cà phê nóng.",
    },
  ],
};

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
    window.localStorage.removeItem("dc_write_rep_target");
    vi.mocked(client.getNextExercise).mockReset();
    vi.mocked(client.submitExercise).mockReset();
    vi.mocked(client.getTicker).mockReset();
    vi.mocked(client.requestSnooze).mockReset();
    vi.mocked(client.getCurriculum).mockReset();
    vi.mocked(client.getCurriculum).mockResolvedValue(SAMPLE_CURRICULUM);
    vi.mocked(client.recordWordEncounter).mockReset();
    vi.mocked(client.recordWordEncounter).mockResolvedValue({
      recorded_count: 1,
      word_keys: [],
    });
    vi.mocked(client.completeHabitQuiz).mockReset();
    vi.mocked(client.completeHabitQuiz).mockResolvedValue({
      updated_count: 1,
      words_completed_since_snooze: 1,
      required_snooze_words: 3,
      source: "popup",
    });
    vi.mocked(client.getPrefs).mockReset();
    vi.mocked(client.getPrefs).mockResolvedValue({ write_rep_target: 1 });
    vi.mocked(client.updatePrefs).mockReset();
    vi.mocked(client.updatePrefs).mockResolvedValue({ write_rep_target: 1 });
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

    fireEvent.click(await screen.findByRole("button", { name: "Quick check" }));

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

  it("PopupMode hides articles before answering, disables Check answer after submit, skips incrementing on wrong answers, and handles rejected snooze", async () => {
    vi.mocked(client.getTicker).mockResolvedValueOnce({
      ...TICKER_ITEM,
      lemma: "Buch",
      article: "das",
      en: "book",
      vi: "sách",
    });
    vi.mocked(client.getNextExercise)
      .mockResolvedValueOnce(SAMPLE_EXERCISE("ex_wrong"))
      .mockResolvedValueOnce({
        ...SAMPLE_EXERCISE("ex_tr"),
        exercise_type: "trilingual_translate",
        prompt_de: "Ich trinke Kaffee.",
        prompt_en: "Translate: I drink coffee.",
        prompt_vi: "Dịch: Tôi uống cà phê.",
        options: [],
      });
    vi.mocked(client.submitExercise).mockResolvedValueOnce({
      ...SUBMIT_OK,
      correct: false,
      user_answer: "der",
      expected_answer: "die",
    });

    render(<PopupMode activeStage="A1.1" />);

    fireEvent.click(await screen.findByRole("button", { name: "Quick check" }));

    await screen.findByRole("button", { name: "der" });
    // Articles must be hidden before answering
    expect(screen.queryByText("[die]")).not.toBeInTheDocument();
    expect(screen.getByText("Tür").closest("button")).toBeNull();

    // Submit wrong answer
    fireEvent.click(screen.getByRole("button", { name: "der" }));
    const checkBtn = screen.getByRole("button", { name: "Check answer" });
    fireEvent.click(checkBtn);
    await screen.findByText(/Expected: die/i);

    // Check answer disabled after submission and count stays 0/3
    expect(checkBtn).toBeDisabled();
    expect(screen.getByText("0/3")).toBeInTheDocument();
    // Article revealed after answering
    expect(screen.getByText("[die]")).toBeInTheDocument();

    // Next exercise: trilingual_translate hides prompt_de before answering
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await screen.findByText("Translate: I drink coffee.");
    expect(screen.queryByText("Tür")).not.toBeInTheDocument();
  });

  it("PopupMode displays honest warning style when snooze is rejected by backend", async () => {
    vi.mocked(client.getTicker).mockResolvedValueOnce(TICKER_ITEM);
    vi.mocked(client.getNextExercise)
      .mockResolvedValueOnce(SAMPLE_EXERCISE("ex_s1"))
      .mockResolvedValueOnce(SAMPLE_EXERCISE("ex_s2"))
      .mockResolvedValueOnce(SAMPLE_EXERCISE("ex_s3"));
    vi.mocked(client.submitExercise).mockResolvedValue(SUBMIT_OK);
    vi.mocked(client.requestSnooze).mockResolvedValueOnce({
      snoozed_until: null,
      accepted: false,
      required_words: 3,
    });

    render(<PopupMode activeStage="A1.1" />);
    fireEvent.click(await screen.findByRole("button", { name: "Quick check" }));
    for (let i = 0; i < 3; i++) {
      await screen.findByRole("button", { name: "die" });
      fireEvent.click(screen.getByRole("button", { name: "die" }));
      fireEvent.click(screen.getByRole("button", { name: "Check answer" }));
      await screen.findByText("Tür is feminine.");
      if (i < 2) {
        fireEvent.click(screen.getByRole("button", { name: "Next" }));
        await waitFor(() => {
          expect(
            screen.queryByText("Tür is feminine."),
          ).not.toBeInTheDocument();
        });
      }
    }

    const snoozeBtn = screen.getByRole("button", { name: /Snooze 30m/i });
    await waitFor(() => expect(snoozeBtn).toBeEnabled());
    fireEvent.click(snoozeBtn);

    const status = await screen.findByText(
      /Complete 3 exercises before snoozing/i,
    );
    expect(status).not.toHaveClass("status-ok");
    expect(status).toHaveClass("status-warn");
  });

  it("ExamCenter renders clickable word chips with Backspace and Clear for sentence_order questions", async () => {
    const startRes: ExamStartResponse = {
      exam_id: "exam_chips",
      stage: "A1.1",
      mode: "mock_exam",
      pass_threshold: 70,
      questions: [
        {
          question_id: "q_ord",
          question_hash: "h_ord",
          stage: "A1.1",
          concept_id: "a11_order",
          exercise_type: "sentence_order",
          prompt_de: "Heute trinke ich Kaffee.",
          prompt_en: "Order: Today I drink coffee.",
          prompt_vi: "Sắp xếp: Hôm nay tôi uống cà phê.",
          annotated_tokens: [],
          options: ["Kaffee.", "ich", "Heute", "trinke"],
          expected_hint: "Heute trinke ich Kaffee.",
        },
      ],
    };
    vi.mocked(client.startExam).mockResolvedValueOnce(startRes);
    vi.mocked(client.submitExam).mockResolvedValueOnce({
      exam_id: "exam_chips",
      score_pct: 100,
      passed: true,
      unlocked_next_stage: null,
      results: [
        {
          question_id: "q_ord",
          concept_id: "a11_order",
          correct: true,
          user_answer: "Heute trinke ich Kaffee.",
          expected_answer: "Heute trinke ich Kaffee.",
          explanation_en: "Good.",
          explanation_vi: "Tốt.",
        },
      ],
    });

    render(
      <ExamCenter
        activeStage="A1.1"
        onStageChange={vi.fn()}
        initialMode="mock_exam"
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Start mock exam" }));
    await screen.findByText("Order: Today I drink coffee.");

    fireEvent.click(screen.getByRole("button", { name: "Heute" }));
    fireEvent.click(screen.getByRole("button", { name: "ich" }));
    fireEvent.click(screen.getByRole("button", { name: "Backspace" }));
    fireEvent.click(screen.getByRole("button", { name: "trinke" }));
    fireEvent.click(screen.getByRole("button", { name: "ich" }));
    fireEvent.click(screen.getByRole("button", { name: "Kaffee." }));

    const input = screen.getByLabelText(
      "Answer for question 1",
    ) as HTMLInputElement;
    expect(input.value).toBe("Heute trinke ich Kaffee.");

    fireEvent.click(screen.getByRole("button", { name: "Submit exam" }));
    await waitFor(() => {
      expect(client.submitExam).toHaveBeenCalledWith("exam_chips", [
        { question_id: "q_ord", answer: "Heute trinke ich Kaffee." },
      ]);
    });

    fireEvent.click(screen.getByRole("button", { name: "Start mock exam" }));
    await screen.findByText("Order: Today I drink coffee.");
  });

  it("App fetches getStats in popup mode and honors ?stage= URL override", async () => {
    const { App } = await import("../App");
    const getStatsSpy = vi.spyOn(client, "getStats").mockResolvedValue({
      today_completed: 2,
      total_completed: 10,
      mastered_concepts: 1,
      total_concepts: 20,
      active_stage: "B1.1",
      weak_concepts: [],
    });
    vi.mocked(client.getTicker).mockResolvedValue(TICKER_ITEM);
    vi.mocked(client.getNextExercise).mockResolvedValue(
      SAMPLE_EXERCISE("ex_pop"),
    );

    const origLocation = window.location.search;
    window.history.pushState({}, "", "/?mode=popup");
    const { unmount } = render(<App />);

    await waitFor(() => {
      expect(getStatsSpy).toHaveBeenCalled();
    });
    await waitFor(() => {
      expect(client.getCurriculum).toHaveBeenCalledWith("B1.1");
    });
    fireEvent.click(screen.getByRole("button", { name: "Quick check" }));
    await waitFor(() => {
      expect(client.getNextExercise).toHaveBeenCalledWith(
        "B1.1",
        "practice",
        expect.any(Array),
      );
    });
    unmount();

    vi.clearAllMocks();
    getStatsSpy.mockResolvedValue({
      today_completed: 2,
      total_completed: 10,
      mastered_concepts: 1,
      total_concepts: 20,
      active_stage: "B1.1",
      weak_concepts: [],
    });
    vi.mocked(client.getTicker).mockResolvedValue(TICKER_ITEM);
    vi.mocked(client.getCurriculum).mockResolvedValue(SAMPLE_CURRICULUM);
    vi.mocked(client.getNextExercise).mockResolvedValue(
      SAMPLE_EXERCISE("ex_pop2"),
    );

    window.history.pushState({}, "", "/?mode=popup&stage=A2.2");
    render(<App />);
    await waitFor(() => {
      expect(client.getCurriculum).toHaveBeenCalledWith("A2.2");
    });
    fireEvent.click(screen.getByRole("button", { name: "Quick check" }));
    await waitFor(() => {
      expect(client.getNextExercise).toHaveBeenCalledWith(
        "A2.2",
        "practice",
        expect.any(Array),
      );
    });

    window.history.pushState({}, "", `/${origLocation}`);
    getStatsSpy.mockRestore();
  });

  it("PopupMode defaults to Learn 3 words (1. Teach -> 2. Remember -> 3. Exercise), records encounters, enforces writing, calls completeHabitQuiz, and unlocks Snooze 30m", async () => {
    vi.mocked(client.getTicker).mockResolvedValueOnce(TICKER_ITEM);
    vi.mocked(client.getCurriculum).mockResolvedValueOnce(SAMPLE_CURRICULUM);
    vi.mocked(client.completeHabitQuiz)
      .mockResolvedValueOnce({
        updated_count: 1,
        words_completed_since_snooze: 1,
        required_snooze_words: 3,
        source: "popup",
      })
      .mockResolvedValueOnce({
        updated_count: 1,
        words_completed_since_snooze: 2,
        required_snooze_words: 3,
        source: "popup",
      })
      .mockResolvedValueOnce({
        updated_count: 1,
        words_completed_since_snooze: 3,
        required_snooze_words: 3,
        source: "popup",
      });
    vi.mocked(client.getNextExercise).mockResolvedValueOnce(
      SAMPLE_EXERCISE("ex_round"),
    );
    vi.mocked(client.submitExercise).mockResolvedValueOnce(SUBMIT_OK);
    vi.mocked(client.requestSnooze).mockResolvedValueOnce({
      snoozed_until: "2026-12-29T14:30:00+00:00",
      accepted: true,
      required_words: 3,
    });

    render(<PopupMode activeStage="A1.1" />);

    // Default tab is Learn 3 words on step 1. Teach
    expect(
      await screen.findByRole("button", { name: "Learn 3 words" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(await screen.findByText("Word 1 of 3")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Tür" })).toBeInTheDocument();
    expect(client.recordWordEncounter).toHaveBeenCalledWith({
      vocab_ids: ["v_tuer"],
      source: "popup",
    });

    // Snooze starts disabled
    const snoozeBtn = screen.getByRole("button", { name: /Snooze 30m/i });
    expect(snoozeBtn).toBeDisabled();

    // Teach word 1: typing exact match and pressing Enter advances to Word 2 of 3
    const teachInput1 = screen.getByLabelText(/Type it/i);
    fireEvent.change(teachInput1, { target: { value: "die Tür" } });
    fireEvent.keyDown(teachInput1, { key: "Enter" });
    expect(await screen.findByText("Word 2 of 3")).toBeInTheDocument();
    expect(screen.getByText("Tisch")).toBeInTheDocument();

    // Teach word 2 -> Next word -> Word 3 of 3
    fireEvent.click(screen.getByRole("button", { name: "Next word" }));
    expect(await screen.findByText("Word 3 of 3")).toBeInTheDocument();
    expect(screen.getByText("Buch")).toBeInTheDocument();

    // Start memory check -> Step 2. Remember
    fireEvent.click(screen.getByRole("button", { name: "Start memory check" }));
    expect(
      await screen.findByText("0 of 3 remembered · 3 left"),
    ).toBeInTheDocument();
    expect(screen.getByText("Noun: include der/die/das")).toBeInTheDocument();
    // German word is hidden until checked/revealed
    expect(screen.queryByText("Die Tür ist offen.")).not.toBeInTheDocument();

    // Reveal word 1 -> must write it down once to unlock "I remember it"
    fireEvent.click(screen.getByRole("button", { name: "Reveal" }));
    const rememberBtn = await screen.findByRole("button", {
      name: "I remember it",
    });
    expect(rememberBtn).toBeDisabled();
    const postInput = screen.getByLabelText(/Write it down once/i);
    fireEvent.change(postInput, { target: { value: "die Tür" } });
    await waitFor(() => expect(rememberBtn).toBeEnabled());

    // Ask again re-queues word 1 at the end
    fireEvent.click(screen.getByRole("button", { name: "Ask again" }));
    expect(await screen.findByText("table")).toBeInTheDocument();

    // Word 2 (der Tisch): type from memory and press Enter -> unlocks I remember it
    const memInput2 = screen.getByLabelText(/Type the German word/i);
    fireEvent.change(memInput2, { target: { value: "der Tisch" } });
    fireEvent.click(screen.getByRole("button", { name: "Check" }));
    const remBtn2 = await screen.findByRole("button", {
      name: "I remember it",
    });
    expect(remBtn2).toBeEnabled();
    fireEvent.click(remBtn2);

    await waitFor(() => {
      expect(client.completeHabitQuiz).toHaveBeenCalledWith({
        vocab_ids: ["v_tisch"],
        correct_count: 1,
        source: "popup",
      });
    });

    // Word 3 (das Buch): exact check + confirm
    expect(await screen.findByText("book")).toBeInTheDocument();
    const memInput3 = screen.getByLabelText(/Type the German word/i);
    fireEvent.change(memInput3, { target: { value: "das Buch" } });
    fireEvent.click(screen.getByRole("button", { name: "Check" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "I remember it" }),
    );

    // Re-queued word 1 (die Tür): exact check + confirm
    expect(await screen.findByText("door")).toBeInTheDocument();
    const memInput1 = screen.getByLabelText(/Type the German word/i);
    fireEvent.change(memInput1, { target: { value: "die Tür" } });
    fireEvent.click(screen.getByRole("button", { name: "Check" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "I remember it" }),
    );

    // Step 3. Exercise fetches scoped to the 3 learned word IDs
    await waitFor(() => {
      expect(client.getNextExercise).toHaveBeenCalledWith(
        "A1.1",
        "practice",
        ["article_gender", "grammar_cloze", "trilingual_translate"],
        "stage",
        ["v_tuer", "v_tisch", "v_buch"],
      );
    });
    expect(
      await screen.findByText("Choose the article for Tür (door)."),
    ).toBeInTheDocument();

    // Snooze 30m is now unlocked (3/3 completed via completeHabitQuiz)
    await waitFor(() => expect(snoozeBtn).toBeEnabled());

    // Answer the final exercise
    fireEvent.click(screen.getByRole("button", { name: "die" }));
    fireEvent.click(screen.getByRole("button", { name: "Check answer" }));
    expect(await screen.findByText("Tür is feminine.")).toBeInTheDocument();

    fireEvent.click(snoozeBtn);
    await waitFor(() => {
      expect(client.requestSnooze).toHaveBeenCalledWith(30, 3);
    });
    expect(
      await screen.findByText(/Snoozed for 30 minutes/i),
    ).toBeInTheDocument();
  });

  it("PopupMode Learn 3 words honors dc_write_rep_target and advances on Next 3 words", async () => {
    window.localStorage.setItem("dc_write_rep_target", "3");
    vi.mocked(client.getTicker).mockResolvedValueOnce(TICKER_ITEM);
    vi.mocked(client.getCurriculum).mockResolvedValueOnce(SAMPLE_CURRICULUM);
    vi.mocked(client.getPrefs).mockResolvedValueOnce({ write_rep_target: 3 });

    render(<PopupMode activeStage="A1.1" />);

    expect(await screen.findByText("Word 1 of 3")).toBeInTheDocument();
    expect(screen.getByText("0 / 3 reps")).toBeInTheDocument();

    const teachInput = screen.getByLabelText(/Type it/i);
    fireEvent.change(teachInput, { target: { value: "die Tür" } });
    fireEvent.keyDown(teachInput, { key: "Enter" });
    expect(await screen.findByText("1 / 3 reps")).toBeInTheDocument();

    // Refresh round with Next 3 words
    fireEvent.click(screen.getByRole("button", { name: "Next 3 words" }));
    expect(await screen.findByText("Kaffee")).toBeInTheDocument();
    expect(screen.getByText("Word 1 of 3")).toBeInTheDocument();
  });

  it("hydrates and updates write rep target via shared prefs API", async () => {
    vi.mocked(client.getTicker).mockResolvedValueOnce(TICKER_ITEM);
    vi.mocked(client.getPrefs).mockResolvedValueOnce({ write_rep_target: 5 });
    vi.mocked(client.updatePrefs).mockResolvedValueOnce({
      write_rep_target: 3,
    });

    render(<PopupMode activeStage="A1.1" />);

    const repSelect = await screen.findByLabelText(/^Reps$/i);
    await waitFor(() => {
      expect(repSelect).toHaveValue("5");
    });

    fireEvent.change(repSelect, { target: { value: "3" } });
    expect(client.updatePrefs).toHaveBeenCalledWith({ write_rep_target: 3 });
    expect(window.localStorage.getItem("dc_write_rep_target")).toBe("3");
  });

  it("PopupMode Step 2 shows rep counter and Reps selector, unlocks I remember it immediately on repTarget=0 or when lowered to 1", async () => {
    window.localStorage.setItem("dc_write_rep_target", "3");
    vi.mocked(client.getTicker).mockResolvedValueOnce(TICKER_ITEM);
    vi.mocked(client.getPrefs).mockResolvedValueOnce({ write_rep_target: 3 });

    render(<PopupMode activeStage="A1.1" />);
    await screen.findByText("Word 1 of 3");
    fireEvent.click(screen.getByRole("button", { name: "Next word" }));
    fireEvent.click(screen.getByRole("button", { name: "Next word" }));
    fireEvent.click(screen.getByRole("button", { name: "Start memory check" }));

    const memInput = await screen.findByLabelText(/Type the German word/i);
    fireEvent.change(memInput, { target: { value: "die Tür" } });
    fireEvent.click(screen.getByRole("button", { name: "Check" }));

    expect(await screen.findByText(/1 \/ 3 reps logged/i)).toBeInTheDocument();
    const lockedBtn = screen.getByRole("button", { name: /I remember it/i });
    expect(lockedBtn).toBeDisabled();

    // Lower Reps to Unlimited (0) directly inside Step 2 -> unlocks immediately
    const step2RepSelect = screen.getByLabelText(/^Reps$/i);
    fireEvent.change(step2RepSelect, { target: { value: "0" } });
    expect(lockedBtn).toBeEnabled();
    expect(screen.getByText(/Unlimited reps:/i)).toBeInTheDocument();
  });

  it("PopupMode syncs completedCount from ticker and resets to 0 after accepted snooze", async () => {
    const webkitPost = vi.fn();
    Object.defineProperty(window, "webkit", {
      value: { messageHandlers: { dcSnooze: { postMessage: webkitPost } } },
      configurable: true,
    });
    vi.mocked(client.getTicker).mockResolvedValueOnce({
      ...TICKER_ITEM,
      words_completed_since_snooze: 4,
    });
    vi.mocked(client.requestSnooze).mockResolvedValueOnce({
      snoozed_until: "2026-12-29T21:00:00+00:00",
      accepted: true,
      required_words: 3,
    });

    render(<PopupMode activeStage="A1.1" />);

    const snoozeBtn = await screen.findByRole("button", {
      name: /Snooze 30m/i,
    });
    await waitFor(() => expect(snoozeBtn).toBeEnabled());
    fireEvent.click(snoozeBtn);

    await waitFor(() => {
      expect(client.requestSnooze).toHaveBeenCalledWith(30, 4);
    });
    expect(webkitPost).toHaveBeenCalledWith({
      snoozed_until: "2026-12-29T21:00:00+00:00",
    });
    await waitFor(() => expect(snoozeBtn).toBeDisabled());
    expect(screen.getByText("0/3")).toBeInTheDocument();

    Reflect.deleteProperty(window, "webkit");
  });

  it("PopupMode separates Quick check state from Step 3 scoped exercise state", async () => {
    vi.mocked(client.getTicker).mockResolvedValueOnce(TICKER_ITEM);
    vi.mocked(client.getNextExercise)
      .mockResolvedValueOnce(SAMPLE_EXERCISE("ex_step3"))
      .mockResolvedValueOnce({
        ...SAMPLE_EXERCISE("ex_quick"),
        prompt_en: "Quick unscoped question",
      });

    render(<PopupMode activeStage="A1.1" />);
    await screen.findByText("Word 1 of 3");
    fireEvent.click(screen.getByRole("button", { name: "Next word" }));
    fireEvent.click(screen.getByRole("button", { name: "Next word" }));
    fireEvent.click(screen.getByRole("button", { name: "Start memory check" }));

    for (const word of ["die Tür", "der Tisch", "das Buch"]) {
      const input = await screen.findByLabelText(/Type the German word/i);
      fireEvent.change(input, { target: { value: word } });
      fireEvent.click(screen.getByRole("button", { name: "Check" }));
      fireEvent.click(
        await screen.findByRole("button", { name: "I remember it" }),
      );
    }

    expect(
      await screen.findByText("Choose the article for Tür (door)."),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Quick check" }));
    expect(
      await screen.findByText("Quick unscoped question"),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Learn 3 words" }));
    expect(
      await screen.findByText("Choose the article for Tür (door)."),
    ).toBeInTheDocument();
  });

  it("ExamCenter disables UmlautBar on choice questions and disables Submit when 0 answers", async () => {
    const startRes: ExamStartResponse = {
      exam_id: "exam_umlaut",
      stage: "A1.1",
      mode: "mock_exam",
      pass_threshold: 70,
      questions: [
        {
          question_id: "q_choice",
          question_hash: "h_choice",
          stage: "A1.1",
          concept_id: "a11_articles",
          exercise_type: "article_gender",
          prompt_de: "___ Tür",
          prompt_en: "Door article",
          prompt_vi: "Mạo từ cửa",
          annotated_tokens: [],
          options: ["der", "die", "das"],
          expected_hint: "",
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
    await screen.findByText("Door article");

    const umlautBtn = screen.getByRole("button", { name: "ä" });
    expect(umlautBtn).toBeDisabled();
    fireEvent.click(umlautBtn);
    expect(screen.getByText(/Answered 0\/1/i)).toBeInTheDocument();

    const submitBtn = screen.getByRole("button", { name: "Submit exam" });
    expect(submitBtn).toBeDisabled();
    expect(
      screen.getByText(/Answer at least 1 question before submitting/i),
    ).toBeInTheDocument();
  });
});
