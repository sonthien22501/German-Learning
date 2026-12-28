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

  it("renders exercise with [die] badge, submits answer, shows DE/EN/VI feedback, and loads Next Exercise without caps", async () => {
    vi.mocked(client.getNextExercise)
      .mockResolvedValueOnce(FIRST_EXERCISE)
      .mockResolvedValueOnce(SECOND_EXERCISE);
    vi.mocked(client.submitExercise).mockResolvedValueOnce(SUBMIT_OK);

    render(<PracticeArena activeStage="A1.1" onStageChange={vi.fn()} />);

    expect(await screen.findByText("[die]")).toBeInTheDocument();
    expect(screen.getByText(/Choose the definite article/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "die" }));
    fireEvent.click(screen.getByRole("button", { name: "Check answer" }));

    expect(
      await screen.findByText("Tür is feminine, so use 'die'."),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Tür là danh từ giống cái, dùng 'die'."),
    ).toBeInTheDocument();

    const nextBtn = screen.getByRole("button", { name: "Next exercise" });
    expect(nextBtn).toBeEnabled();
    fireEvent.click(nextBtn);

    expect(
      await screen.findByText(/Translate into German/),
    ).toBeInTheDocument();
    expect(client.getNextExercise).toHaveBeenCalledTimes(2);

    // Umlaut bar inserts directly into the text input
    const input = screen.getByLabelText("Your German answer");
    fireEvent.change(input, { target: { value: "Die T" } });
    fireEvent.click(screen.getByRole("button", { name: "ü" }));
    expect((input as HTMLInputElement).value).toBe("Die Tü");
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
});
