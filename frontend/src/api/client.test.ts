import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  getHealth,
  getStages,
  getCurriculum,
  annotateText,
  getNextExercise,
  submitExercise,
  startExam,
  submitExam,
  evaluateSpeaking,
  getTtsUrl,
  getTicker,
  requestSnooze,
  getStats,
  ApiError,
} from "./client";

function mockJsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("api/client", () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("calls GET /api/health and returns backend status", async () => {
    const payload = {
      status: "ok",
      stages: 8,
      gemini_enabled: false,
      whisper_enabled: true,
    };
    fetchMock.mockResolvedValueOnce(mockJsonResponse(payload));

    const res = await getHealth();
    expect(res).toEqual(payload);
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/health",
      expect.objectContaining({ method: "GET" }),
    );
  });

  it("calls GET /api/stages and returns all stages", async () => {
    const stages = [
      {
        code: "A1.1",
        title_de: "Erste Schritte & Alltag",
        title_en: "First Steps & Daily Life",
        title_vi: "Bước đầu & Đời sống hằng ngày",
        order_index: 1,
        unlocked: true,
        mastered: false,
        concept_count: 4,
        mastered_concepts: 1,
        vocab_count: 20,
      },
    ];
    fetchMock.mockResolvedValueOnce(mockJsonResponse(stages));

    const res = await getStages();
    expect(res).toEqual(stages);
    expect(fetchMock).toHaveBeenCalledWith("/api/stages", expect.anything());
  });

  it("calls GET /api/stages/{code}/curriculum with encoded stage code", async () => {
    const payload = {
      stage: {
        code: "A1.1",
        title_de: "Erste Schritte",
        title_en: "First Steps",
        title_vi: "Bước đầu",
        order_index: 1,
        unlocked: true,
        mastered: false,
      },
      concepts: [
        {
          id: "a11_articles",
          stage_code: "A1.1",
          title_de: "Bestimmter Artikel",
          title_en: "Definite Articles",
          title_vi: "Mạo từ xác định",
          explanation_en: "Every German noun has a gender.",
          explanation_vi: "Mọi danh từ tiếng Đức đều có giống.",
          formula: "der | die | das",
          examples: ["Die Tür ist offen."],
          order_index: 1,
        },
      ],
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
      ],
    };
    fetchMock.mockResolvedValueOnce(mockJsonResponse(payload));

    const res = await getCurriculum("A1.1");
    expect(res.stage.code).toBe("A1.1");
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/stages/A1.1/curriculum",
      expect.anything(),
    );
  });

  it("calls POST /api/annotate with text payload", async () => {
    const payload = {
      text: "Tür offen",
      tokens: [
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
    };
    fetchMock.mockResolvedValueOnce(mockJsonResponse(payload));

    const res = await annotateText("Tür offen");
    expect(res.tokens[0].omitted_article).toBe(true);
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/annotate",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ text: "Tür offen" }),
      }),
    );
  });

  it("calls GET /api/exercises/next with query params", async () => {
    const payload = {
      exercise_id: "ex_123",
      question_hash: "abc123",
      stage: "A1.1",
      concept_id: "a11_articles",
      vocab_id: "v_tuer",
      exercise_type: "article_gender",
      prompt_de: "___ Tür ist offen.",
      prompt_en: "Choose the definite article for 'Tür' (door).",
      prompt_vi: "Chọn mạo từ xác định cho 'Tür' (cửa).",
      annotated_tokens: [],
      options: ["der", "die", "das"],
      expected_hint: "der / die / das (die Türen)",
      grammar_rule: {
        title_de: "Bestimmter Artikel",
        title_en: "Definite Articles",
        title_vi: "Mạo từ xác định",
        explanation_en: "Every German noun has a grammatical gender.",
        explanation_vi: "Mọi danh từ tiếng Đức đều có giống ngữ pháp.",
      },
    };
    fetchMock.mockResolvedValueOnce(mockJsonResponse(payload));

    const res = await getNextExercise("A1.1", "practice", ["article_gender"]);
    expect(res.exercise_id).toBe("ex_123");
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/exercises/next?stage=A1.1&mode=practice&types=article_gender",
      expect.anything(),
    );
  });

  it("calls POST /api/exercises/submit with nullable concept_id and vocab_id", async () => {
    const request = {
      exercise_id: "ex_123",
      question_hash: "abc123",
      concept_id: "a11_articles",
      vocab_id: null,
      answer: "die",
    };
    const response = {
      correct: true,
      expected_answer: "die",
      user_answer: "die",
      explanation_en: "Correct.",
      explanation_vi: "Đúng rồi.",
      annotated_solution: [],
      next_review_days: 1,
      variant_queued: false,
    };
    fetchMock.mockResolvedValueOnce(mockJsonResponse(response));

    const res = await submitExercise(request);
    expect(res.correct).toBe(true);
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/exercises/submit",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify(request),
      }),
    );
  });

  it("calls POST /api/exams/start and POST /api/exams/{exam_id}/submit", async () => {
    const examStart = {
      exam_id: "exam_01",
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
          prompt_en: "door",
          prompt_vi: "cửa",
          annotated_tokens: [],
          options: ["der", "die", "das"],
          expected_hint: "",
        },
      ],
    };
    const examSubmit = {
      exam_id: "exam_01",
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
    fetchMock
      .mockResolvedValueOnce(mockJsonResponse(examStart))
      .mockResolvedValueOnce(mockJsonResponse(examSubmit));

    const started = await startExam("A1.1", "limit_test");
    expect(started.pass_threshold).toBe(80);
    const submitted = await submitExam("exam_01", [
      { question_id: "q_1", answer: "die" },
    ]);
    expect(submitted.unlocked_next_stage).toBe("A1.2");
  });

  it("sends JSON when spokenText is provided and FormData when audio blob is provided", async () => {
    const result = {
      overall_score: 78,
      transcript: "Die Tur ist offen",
      words: [
        {
          target: "Tür",
          spoken: "Tur",
          status: "close",
          tip_en: "Round lips tightly for ü.",
          tip_vi: "Chu tròn môi chặt khi đọc âm ü.",
        },
      ],
      summary_en: "Needs precision.",
      summary_vi: "Cần chính xác hơn.",
    };
    fetchMock
      .mockResolvedValueOnce(mockJsonResponse(result))
      .mockResolvedValueOnce(mockJsonResponse(result));

    await evaluateSpeaking({
      target_text: "Die Tür ist offen.",
      spoken_text: "Die Tur ist offen",
    });
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      "/api/speaking/evaluate",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          target_text: "Die Tür ist offen.",
          spoken_text: "Die Tur ist offen",
        }),
      }),
    );

    const blob = new Blob(["fake-audio"], { type: "audio/webm" });
    await evaluateSpeaking({
      target_text: "Die Tür ist offen.",
      audio: blob,
      filename: "recording.webm",
    });
    const secondCallInit = fetchMock.mock.calls[1][1] as RequestInit;
    expect(secondCallInit.body).toBeInstanceOf(FormData);
    expect((secondCallInit.body as FormData).get("target_text")).toBe(
      "Die Tür ist offen.",
    );
  });

  it("builds TTS URL, fetches ticker, requests snooze, and fetches stats", async () => {
    expect(getTtsUrl("Die Tür ist offen", 0.7)).toBe(
      "/api/tts?text=Die+T%C3%BCr+ist+offen&rate=0.7",
    );

    const ticker = {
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
    const snooze = {
      snoozed_until: "2026-12-28T22:00:00+00:00",
      accepted: true,
      required_words: 3,
    };
    const stats = {
      today_completed: 5,
      total_completed: 25,
      mastered_concepts: 2,
      total_concepts: 32,
      active_stage: "A1.1",
      weak_concepts: [],
    };
    fetchMock
      .mockResolvedValueOnce(mockJsonResponse(ticker))
      .mockResolvedValueOnce(mockJsonResponse(snooze))
      .mockResolvedValueOnce(mockJsonResponse(stats));

    expect(await getTicker()).toEqual(ticker);
    expect(await requestSnooze(30, 3)).toEqual(snooze);
    expect(await getStats()).toEqual(stats);
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      "/api/daemon/snooze",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ minutes: 30, words_completed: 3 }),
      }),
    );
  });

  it("throws ApiError with backend detail message on non-2xx responses", async () => {
    fetchMock.mockResolvedValueOnce(
      mockJsonResponse({ detail: "Stage 'Z9' not found" }, 404),
    );
    await expect(getCurriculum("Z9")).rejects.toThrow(ApiError);
    fetchMock.mockResolvedValueOnce(
      mockJsonResponse({ detail: "Stage 'Z9' not found" }, 404),
    );
    await expect(getCurriculum("Z9")).rejects.toThrow("Stage 'Z9' not found");
  });
});
