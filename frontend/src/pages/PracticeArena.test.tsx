import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { PracticeArena } from "./PracticeArena";
import { SpeakingLab } from "../components/SpeakingLab";
import * as client from "../api/client";
import type {
  ExerciseResponse,
  ExerciseSubmitResponse,
  SpeakingResult,
} from "../types";

vi.mock("../api/client", async () => {
  const actual = await vi.importActual<typeof client>("../api/client");
  return {
    ...actual,
    getNextExercise: vi.fn(),
    submitExercise: vi.fn(),
    evaluateSpeaking: vi.fn(),
  };
});

const FIRST_EXERCISE: ExerciseResponse = {
  exercise_id: "ex_1",
  question_hash: "hash_1",
  stage: "A1.1",
  concept_id: "a11_articles",
  vocab_id: "v_tuer",
  exercise_type: "article_gender",
  prompt_de: "___ Tür ist offen.",
  prompt_en: "Choose the definite article for 'Tür' (door).",
  prompt_vi: "Chọn mạo từ xác định cho 'Tür' (cửa).",
  annotated_tokens: [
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
      text: "ist",
      is_noun: false,
      lemma: "ist",
      article: null,
      plural: "",
      omitted_article: false,
      grammar_role: null,
      en: "",
      vi: "",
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
  ],
  options: ["der", "die", "das"],
  expected_hint: "der / die / das (die Türen)",
  grammar_rule: {
    title_de: "Bestimmter Artikel: der / die / das",
    title_en: "Definite Articles: der / die / das",
    title_vi: "Mạo từ xác định: der / die / das",
    explanation_en: "Every German noun has a grammatical gender.",
    explanation_vi: "Mọi danh từ tiếng Đức đều có giống ngữ pháp.",
  },
};

const SECOND_EXERCISE: ExerciseResponse = {
  ...FIRST_EXERCISE,
  exercise_id: "ex_2",
  question_hash: "hash_2",
  exercise_type: "trilingual_translate",
  prompt_de: "das Buch — (book)",
  prompt_en: "Translate into German: 'The book is new.'",
  prompt_vi: "Dịch sang tiếng Đức: 'Quyển sách mới.'",
  options: [],
  annotated_tokens: [
    {
      text: "Buch",
      is_noun: true,
      lemma: "Buch",
      article: "das",
      plural: "die Bücher",
      omitted_article: true,
      grammar_role: "noun",
      en: "book",
      vi: "sách",
    },
  ],
};

const SUBMIT_OK: ExerciseSubmitResponse = {
  correct: true,
  expected_answer: "die",
  user_answer: "die",
  explanation_en: "Tür is feminine, so use 'die'.",
  explanation_vi: "Tür là danh từ giống cái, dùng 'die'.",
  annotated_solution: [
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
      text: "Tür",
      is_noun: true,
      lemma: "Tür",
      article: "die",
      plural: "die Türen",
      omitted_article: false,
      grammar_role: "noun",
      en: "door",
      vi: "cửa",
    },
  ],
  next_review_days: 4,
  variant_queued: false,
};

describe("PracticeArena and SpeakingLab", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("masks articles and hides hint behind Show hint before submission, toggles Study this rule first, reveals solution after submission, and loads Next Exercise", async () => {
    vi.mocked(client.getNextExercise)
      .mockResolvedValueOnce(FIRST_EXERCISE)
      .mockResolvedValueOnce(SECOND_EXERCISE);
    vi.mocked(client.submitExercise).mockResolvedValueOnce(SUBMIT_OK);

    render(<PracticeArena activeStage="A1.1" onStageChange={vi.fn()} />);

    expect(await screen.findByLabelText("blank")).toHaveTextContent("___");
    expect(screen.queryByText("[die]")).not.toBeInTheDocument();
    expect(screen.getByText("Tür").closest("button")).toBeNull();
    expect(screen.getByText(/Choose the definite article/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Articles:/i })).toBeDisabled();

    // Hint is hidden until requested
    expect(
      screen.queryByText(/der \/ die \/ das \(die Türen\)/),
    ).not.toBeInTheDocument();
    const hintBtn = screen.getByRole("button", { name: "Show hint" });
    expect(hintBtn).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(hintBtn);
    expect(
      screen.getByText(/der \/ die \/ das \(die Türen\)/),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Hide hint" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );

    // Collapsible grammar rule drawer
    expect(
      screen.queryByText("Every German noun has a grammatical gender."),
    ).not.toBeInTheDocument();
    const ruleBtn = screen.getByRole("button", {
      name: "Study this rule first",
    });
    fireEvent.click(ruleBtn);
    expect(ruleBtn).toHaveAttribute("aria-expanded", "true");
    expect(
      screen.getByText("Every German noun has a grammatical gender."),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Mọi danh từ tiếng Đức đều có giống ngữ pháp."),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "die" }));
    fireEvent.click(screen.getByRole("button", { name: "Check answer" }));

    expect(
      await screen.findByText("Tür is feminine, so use 'die'."),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Tür là danh từ giống cái, dùng 'die'."),
    ).toBeInTheDocument();
    // Revealed after submission
    expect(screen.getAllByText("[die]").length).toBeGreaterThan(0);

    const nextBtn = screen.getByRole("button", { name: "Next exercise" });
    expect(nextBtn).toBeEnabled();
    fireEvent.click(nextBtn);

    expect(
      await screen.findByText(/Translate into German/),
    ).toBeInTheDocument();
    expect(client.getNextExercise).toHaveBeenCalledTimes(2);
    // Toggles reset on next exercise
    expect(screen.getByRole("button", { name: "Show hint" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(
      screen.getByRole("button", { name: "Study this rule first" }),
    ).toHaveAttribute("aria-expanded", "false");

    // Zero spoiler: German prompt_de / annotated_tokens hidden before submission on trilingual_translate
    expect(screen.queryByText("Buch")).not.toBeInTheDocument();

    // Input placeholder does not spoil expected_hint
    const input = screen.getByLabelText("Your German answer");
    expect(input).toHaveAttribute("placeholder", "Type in German...");
    fireEvent.change(input, { target: { value: "Die T" } });
    fireEvent.click(screen.getByRole("button", { name: "ü" }));
    expect((input as HTMLInputElement).value).toBe("Die Tü");
  });

  it("hides German prompt before submission on sentence_order and trilingual_translate exercises", async () => {
    vi.mocked(client.getNextExercise).mockResolvedValueOnce({
      ...FIRST_EXERCISE,
      exercise_id: "ex_order",
      question_hash: "hash_order",
      exercise_type: "sentence_order",
      prompt_de: "Ich habe keinen Schlüssel.",
      prompt_en: "Put the words in order: I have no key.",
      prompt_vi: "Sắp xếp các từ: Tôi không có chìa khóa.",
      options: ["Schlüssel.", "habe", "Ich", "keinen"],
      expected_hint: "Ich habe keinen Schlüssel.",
      annotated_tokens: [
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
    });

    render(<PracticeArena activeStage="A1.1" onStageChange={vi.fn()} />);

    expect(
      await screen.findByText(/Put the words in order/),
    ).toBeInTheDocument();
    // Scrambled options are visible as buttons, NOT the full German answer box
    expect(
      screen.getByRole("button", { name: "Schlüssel." }),
    ).toBeInTheDocument();
    expect(screen.queryByText("Schlüssel")).not.toBeInTheDocument();
    expect(screen.queryByText("[der]")).not.toBeInTheDocument();
    const input = screen.getByLabelText("Your German answer");
    expect(input).toHaveAttribute("placeholder", "Type in German...");
  });

  it("evaluates pronunciation in SpeakingLab and shows score, highlighted word, and EN/VI tips", async () => {
    const speakingRes: SpeakingResult = {
      overall_score: 78,
      transcript: "Die Tur ist offen",
      words: [
        {
          target: "Die",
          spoken: "Die",
          status: "exact",
          tip_en: "",
          tip_vi: "",
        },
        {
          target: "Tür",
          spoken: "Tur",
          status: "close",
          tip_en: "Say 'ü' with rounded lips.",
          tip_vi: "Chu tròn môi khi đọc âm 'ü'.",
        },
      ],
      summary_en: "Needs precision on German umlauts.",
      summary_vi: "Cần đọc chính xác hơn âm umlaut.",
    };
    vi.mocked(client.evaluateSpeaking).mockResolvedValueOnce(speakingRes);

    render(<SpeakingLab targetText="Die Tür ist offen." />);

    const spokenInput = screen.getByLabelText("What you spoke (fallback)");
    fireEvent.change(spokenInput, { target: { value: "Die Tur ist offen" } });
    fireEvent.click(screen.getByRole("button", { name: "Evaluate speech" }));

    await waitFor(() => {
      expect(screen.getByText("78%")).toBeInTheDocument();
    });
    expect(screen.getByText("Tür")).toBeInTheDocument();
    expect(screen.getByText("Say 'ü' with rounded lips.")).toBeInTheDocument();
    expect(
      screen.getByText("Chu tròn môi khi đọc âm 'ü'."),
    ).toBeInTheDocument();
  });

  it("passes source='youtube' to getNextExercise when YouTube focus is active", async () => {
    vi.mocked(client.getNextExercise).mockResolvedValue(FIRST_EXERCISE);
    const onPracticeSourceChange = vi.fn();

    render(
      <PracticeArena
        activeStage="A1.1"
        onStageChange={vi.fn()}
        practiceSource="stage"
        onPracticeSourceChange={onPracticeSourceChange}
      />,
    );

    await screen.findByLabelText("blank");
    expect(client.getNextExercise).toHaveBeenCalledWith(
      "A1.1",
      "practice",
      undefined,
      "stage",
    );

    const focusSelect = screen.getByLabelText("Focus");
    fireEvent.change(focusSelect, { target: { value: "youtube" } });
    expect(onPracticeSourceChange).toHaveBeenCalledWith("youtube");
  });

  it("passes focusVocabIds to getNextExercise and renders focus banner with actions", async () => {
    vi.mocked(client.getNextExercise).mockResolvedValue(FIRST_EXERCISE);
    const onClearFocusVocab = vi.fn();
    const onBackToLearn = vi.fn();

    render(
      <PracticeArena
        activeStage="A1.1"
        onStageChange={vi.fn()}
        focusVocabIds={["v_1", "v_2"]}
        onClearFocusVocab={onClearFocusVocab}
        onBackToLearn={onBackToLearn}
      />,
    );

    await screen.findByLabelText("blank");
    expect(client.getNextExercise).toHaveBeenCalledWith(
      "A1.1",
      "practice",
      undefined,
      "stage",
      ["v_1", "v_2"],
    );
    expect(
      screen.getByText(/Practicing your 2 learned words/i),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Next word batch" }));
    expect(onBackToLearn).toHaveBeenCalledTimes(1);

    fireEvent.click(
      screen.getByRole("button", { name: "Practice all stage words" }),
    );
    expect(onClearFocusVocab).toHaveBeenCalledTimes(1);
  });

  it("disables Check answer after submitting and submits speaking_repeat once when score >= 60", async () => {
    vi.mocked(client.getNextExercise).mockResolvedValueOnce(FIRST_EXERCISE);
    vi.mocked(client.submitExercise).mockResolvedValueOnce(SUBMIT_OK);

    const { unmount } = render(
      <PracticeArena activeStage="A1.1" onStageChange={vi.fn()} />,
    );
    await screen.findByRole("button", { name: "die" });
    fireEvent.click(screen.getByRole("button", { name: "die" }));
    const checkBtn = screen.getByRole("button", { name: "Check answer" });
    fireEvent.click(checkBtn);
    await screen.findByText("Tür is feminine, so use 'die'.");
    expect(checkBtn).toBeDisabled();
    expect(client.submitExercise).toHaveBeenCalledTimes(1);
    unmount();

    vi.clearAllMocks();
    vi.mocked(client.getNextExercise).mockResolvedValueOnce({
      ...FIRST_EXERCISE,
      exercise_id: "ex_spk",
      question_hash: "hash_spk",
      exercise_type: "speaking_repeat",
      prompt_de: "Die Tür ist offen.",
      options: [],
    });
    vi.mocked(client.evaluateSpeaking).mockResolvedValueOnce({
      overall_score: 65,
      transcript: "Die Tür ist offen",
      words: [],
      summary_en: "Good.",
      summary_vi: "Tốt.",
    });
    vi.mocked(client.submitExercise).mockResolvedValueOnce(SUBMIT_OK);

    render(<PracticeArena activeStage="A1.1" onStageChange={vi.fn()} />);
    const input = await screen.findByLabelText("What you spoke (fallback)");
    fireEvent.change(input, { target: { value: "Die Tür ist offen" } });
    fireEvent.click(screen.getByRole("button", { name: "Evaluate speech" }));

    await waitFor(() => {
      expect(client.submitExercise).toHaveBeenCalledTimes(1);
    });
    expect(client.submitExercise).toHaveBeenCalledWith({
      exercise_id: "ex_spk",
      question_hash: "hash_spk",
      concept_id: "a11_articles",
      vocab_id: "v_tuer",
      answer: "Die Tür ist offen.",
    });

    // Re-evaluating the same speaking exercise must not double-submit
    vi.mocked(client.evaluateSpeaking).mockResolvedValueOnce({
      overall_score: 80,
      transcript: "Die Tür ist offen",
      words: [],
      summary_en: "Great.",
      summary_vi: "Rất tốt.",
    });
    fireEvent.click(screen.getByRole("button", { name: "Evaluate speech" }));
    await screen.findByText("80%");
    expect(client.submitExercise).toHaveBeenCalledTimes(1);
  });

  it("SpeakingLab resets spokenText on targetText change and handles 503 ASR unavailable gracefully", async () => {
    vi.mocked(client.evaluateSpeaking).mockRejectedValueOnce(
      new client.ApiError(503, "Whisper and Gemini ASR are not configured."),
    );

    const { rerender } = render(<SpeakingLab targetText="Guten Morgen." />);
    const input = screen.getByLabelText(
      "What you spoke (fallback)",
    ) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "Guten Morgen" } });
    fireEvent.click(screen.getByRole("button", { name: "Evaluate speech" }));

    expect(
      await screen.findByText(/speech recognition is offline|ASR/i),
    ).toBeInTheDocument();
    expect(screen.queryByText("0%")).not.toBeInTheDocument();

    rerender(<SpeakingLab targetText="Auf Wiedersehen." />);
    expect(input.value).toBe("");
  });

  it("renders Retry button when initial exercise load fails and disables inputs after grading", async () => {
    vi.mocked(client.getNextExercise)
      .mockRejectedValueOnce(new Error("Backend down"))
      .mockResolvedValueOnce(FIRST_EXERCISE);
    vi.mocked(client.submitExercise).mockResolvedValueOnce(SUBMIT_OK);

    render(<PracticeArena activeStage="A1.1" onStageChange={vi.fn()} />);

    expect(await screen.findByRole("alert")).toHaveTextContent("Backend down");
    const retryBtn = screen.getByRole("button", { name: "Retry" });
    fireEvent.click(retryBtn);

    const dieBtn = await screen.findByRole("button", { name: "die" });
    fireEvent.click(dieBtn);
    fireEvent.click(screen.getByRole("button", { name: "Check answer" }));
    await screen.findByText("Tür is feminine, so use 'die'.");

    expect(dieBtn).toBeDisabled();
    expect(screen.getByRole("button", { name: "der" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "das" })).toBeDisabled();
  });
});
