import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearEnrichCache,
  handleBackgroundMessage,
} from "../src/background/serviceWorker";
import type { AlignedCue, EnrichedCue } from "../src/types";

function makeCue(index: number, text_de = `Satz ${index}`): AlignedCue {
  return {
    index,
    start_ms: index * 2000,
    end_ms: index * 2000 + 1800,
    text_de,
    text_en: `Sentence ${index}`,
    text_vi: `Câu ${index}`,
  };
}

function makeEnriched(cue: AlignedCue): EnrichedCue {
  return {
    ...cue,
    translation_source: "youtube",
    tokens: [
      {
        text: cue.text_de,
        is_noun: false,
        lemma: null,
        article: null,
        plural: null,
        omitted_article: false,
        grammar_role: null,
        en: cue.text_en,
        vi: cue.text_vi,
      },
    ],
  };
}

describe("handleBackgroundMessage", () => {
  beforeEach(() => {
    clearEnrichCache();
  });

  it("rejects non-localhost backendUrl without calling fetch", async () => {
    const fetchMock = vi.fn();
    const res = await handleBackgroundMessage(
      { type: "HEALTH_CHECK", backendUrl: "https://evil.example" },
      fetchMock as unknown as typeof fetch,
    );
    expect(res).toEqual({
      ok: false,
      error: "Invalid backend URL: localhost only",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("proxies HEALTH_CHECK to Local Brain", async () => {
    const health = {
      status: "ok",
      stages: 8,
      gemini_enabled: false,
      whisper_enabled: false,
    };
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(health), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const res = await handleBackgroundMessage(
      { type: "HEALTH_CHECK" },
      fetchMock as unknown as typeof fetch,
    );
    expect(res).toEqual({ ok: true, data: health });
    expect(fetchMock).toHaveBeenCalledWith(
      "http://127.0.0.1:8765/api/health",
      expect.objectContaining({ method: "GET" }),
    );
  });

  it("chunks >20 ENRICH_CUES requests and caches responses for repeat lookups", async () => {
    const cues = Array.from({ length: 45 }, (_, i) => makeCue(i));
    const fetchMock = vi.fn().mockImplementation(async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? "{}"));
      return new Response(
        JSON.stringify({
          video_id: body.video_id ?? null,
          gemini_enabled: true,
          cues: (body.cues as AlignedCue[]).map(makeEnriched),
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const first = await handleBackgroundMessage(
      { type: "ENRICH_CUES", videoId: "vid1", cues },
      fetchMock as unknown as typeof fetch,
    );
    expect(first.ok).toBe(true);
    if (first.ok) {
      const data = first.data as {
        cues: EnrichedCue[];
        gemini_enabled: boolean;
      };
      expect(data.cues).toHaveLength(45);
      expect(data.gemini_enabled).toBe(true);
    }
    expect(fetchMock).toHaveBeenCalledTimes(3);

    const second = await handleBackgroundMessage(
      { type: "ENRICH_CUES", videoId: "vid1", cues },
      fetchMock as unknown as typeof fetch,
    );
    expect(second.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("returns partial ENRICH_CUES results when a later 20-cue batch times out", async () => {
    const cues = Array.from({ length: 25 }, (_, i) => makeCue(i));
    let enrichCalls = 0;
    const fetchMock = vi.fn().mockImplementation(async (url, init) => {
      if (String(url).includes("/api/health")) {
        return new Response(JSON.stringify({ status: "ok" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      enrichCalls += 1;
      if (enrichCalls === 1) {
        const body = JSON.parse(String(init?.body ?? "{}"));
        return new Response(
          JSON.stringify({
            video_id: body.video_id ?? null,
            gemini_enabled: false,
            cues: (body.cues as AlignedCue[]).map(makeEnriched),
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      const abortErr = new DOMException(
        "The operation was aborted.",
        "AbortError",
      );
      throw abortErr;
    });

    const res = await handleBackgroundMessage(
      { type: "ENRICH_CUES", videoId: "vid-partial", cues },
      fetchMock as unknown as typeof fetch,
    );
    expect(res.ok).toBe(true);
    if (res.ok) {
      const data = res.data as { cues: EnrichedCue[] };
      expect(data.cues).toHaveLength(20);
    }
  });

  it("does not mark AbortError timeout as offline when /api/health is reachable", async () => {
    const fetchMock = vi.fn().mockImplementation(async (url) => {
      if (String(url).includes("/api/health")) {
        return new Response(JSON.stringify({ status: "ok" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      throw new DOMException("The operation was aborted.", "AbortError");
    });

    const res = await handleBackgroundMessage(
      { type: "ENRICH_CUES", cues: [makeCue(0)] },
      fetchMock as unknown as typeof fetch,
    );
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.offline).toBe(false);
    }
  });

  it("returns offline: true when fetch rejects", async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValue(new TypeError("Failed to fetch"));
    const res = await handleBackgroundMessage(
      { type: "ENRICH_CUES", cues: [makeCue(0)] },
      fetchMock as unknown as typeof fetch,
    );
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.offline).toBe(true);
      expect(res.error).toContain("Failed to fetch");
    }
  });

  it("forwards SAVE_VOCAB to POST /api/vocab/save", async () => {
    const saved = {
      vocab_id: "yt_1234567890",
      already_saved: false,
      stage_code: "A1.1",
      lemma: "Bahnhof",
      article: "der",
      plural: "die Bahnhöfe",
      en: "train station",
      vi: "nhà ga",
      example_de: "Ich gehe zum Bahnhof.",
      example_en: "I go to the station.",
      example_vi: "Tôi đi đến nhà ga.",
    };
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(saved), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const res = await handleBackgroundMessage(
      {
        type: "SAVE_VOCAB",
        payload: { lemma: "Bahnhof", article: "der" },
      },
      fetchMock as unknown as typeof fetch,
    );
    expect(res).toEqual({ ok: true, data: saved });
    expect(fetchMock).toHaveBeenCalledWith(
      "http://127.0.0.1:8765/api/vocab/save",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("fetches GET /api/tts and returns base64-encoded WAV audio", async () => {
    const wavBytes = new Uint8Array([82, 73, 70, 70, 0, 1, 2, 3]);
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(wavBytes, {
        status: 200,
        headers: { "Content-Type": "audio/wav" },
      }),
    );

    const res = await handleBackgroundMessage(
      { type: "SPEAK_TTS", text: "der Bahnhof", rate: 0.9 },
      fetchMock as unknown as typeof fetch,
    );
    expect(res.ok).toBe(true);
    if (res.ok) {
      const data = res.data as { audioBase64: string; mimeType: string };
      expect(data.mimeType).toBe("audio/wav");
      expect(atob(data.audioBase64)).toBe(String.fromCharCode(...wavBytes));
    }
    expect(fetchMock).toHaveBeenCalledWith(
      "http://127.0.0.1:8765/api/tts?text=der+Bahnhof&rate=0.9",
      expect.objectContaining({ method: "GET" }),
    );
  });

  it("forwards videoTitle as video_title in POST /api/subtitles/enrich body", async () => {
    const cue = makeCue(0, "Ich trinke Kaffee.");
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          video_id: "vid-title",
          gemini_enabled: false,
          cues: [makeEnriched(cue)],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const res = await handleBackgroundMessage(
      {
        type: "ENRICH_CUES",
        videoId: "vid-title",
        videoTitle: "Morning Coffee in Berlin",
        cues: [cue],
      },
      fetchMock as unknown as typeof fetch,
    );
    expect(res.ok).toBe(true);
    const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body ?? "{}"));
    expect(body.video_id).toBe("vid-title");
    expect(body.video_title).toBe("Morning Coffee in Berlin");
  });

  it("handles LOOKUP_WORD with case-sensitive cache (Essen != essen)", async () => {
    const nounRes = {
      word: "Essen",
      lemma: "Essen",
      pos: "noun",
      article: "das",
      plural: "",
      en: "food",
      vi: "đồ ăn",
      note_en: "",
      note_vi: "",
      source: "gemini",
    };
    const verbRes = {
      word: "essen",
      lemma: "essen",
      pos: "verb",
      article: "",
      plural: "",
      en: "to eat",
      vi: "ăn",
      note_en: "",
      note_vi: "",
      source: "gemini",
    };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify(nounRes), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify(verbRes), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );

    const first = await handleBackgroundMessage(
      {
        type: "LOOKUP_WORD",
        word: "Essen",
        sentence_de: "Das Essen ist gut.",
      },
      fetchMock as unknown as typeof fetch,
    );
    expect(first).toEqual({ ok: true, data: nounRes });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const second = await handleBackgroundMessage(
      {
        type: "LOOKUP_WORD",
        word: "essen",
        sentence_de: "Ich will essen.",
      },
      fetchMock as unknown as typeof fetch,
    );
    expect(second).toEqual({ ok: true, data: verbRes });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const third = await handleBackgroundMessage(
      {
        type: "LOOKUP_WORD",
        word: "Essen",
      },
      fetchMock as unknown as typeof fetch,
    );
    expect(third).toEqual({ ok: true, data: nounRes });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("falls back to offline survival pack on FETCH_HABIT_QUIZ and FETCH_WORDLIST when backend is down", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new TypeError("ECONNREFUSED"));

    const quizRes = await handleBackgroundMessage(
      { type: "FETCH_HABIT_QUIZ", limit: 2 } as never,
      fetchMock as unknown as typeof fetch,
    );
    expect(quizRes.ok).toBe(true);
    if (quizRes.ok) {
      const data = quizRes.data as { cards: unknown[]; source: string };
      expect(data.source).toBe("offline");
      expect(data.cards).toHaveLength(2);
    }

    const listRes = await handleBackgroundMessage(
      { type: "FETCH_WORDLIST", limit: 20 } as never,
      fetchMock as unknown as typeof fetch,
    );
    expect(listRes.ok).toBe(true);
    if (listRes.ok) {
      const data = listRes.data as { words: unknown[]; source: string };
      expect(data.source).toBe("offline");
      expect(data.words.length).toBeGreaterThanOrEqual(20);
    }
  });

  it("does not cache offline empty LOOKUP_WORD misses and retries on next call", async () => {
    const emptyLocal = {
      word: "selten",
      lemma: "selten",
      pos: "",
      article: "",
      plural: "",
      en: "",
      vi: "",
      note_en: "",
      note_vi: "",
      source: "local",
    };
    const filledLocal = {
      ...emptyLocal,
      en: "rarely",
      vi: "hiếm khi",
    };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify(emptyLocal), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify(filledLocal), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );

    const first = await handleBackgroundMessage(
      { type: "LOOKUP_WORD", word: "selten" } as never,
      fetchMock as unknown as typeof fetch,
    );
    expect(first).toEqual({ ok: true, data: emptyLocal });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const second = await handleBackgroundMessage(
      { type: "LOOKUP_WORD", word: "selten" } as never,
      fetchMock as unknown as typeof fetch,
    );
    expect(second).toEqual({ ok: true, data: filledLocal });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const third = await handleBackgroundMessage(
      { type: "LOOKUP_WORD", word: "selten" } as never,
      fetchMock as unknown as typeof fetch,
    );
    expect(third).toEqual({ ok: true, data: filledLocal });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("aligns FETCH_HABIT_QUIZ with backend habit_service JSON contract (article_mc + expected_answer + question_en + vocab_id)", async () => {
    const backendPayload = {
      items: [
        {
          id: "habit_1_surv_a1_kasse",
          vocab_id: "surv_a1_kasse",
          lemma: "Kasse",
          article: "die",
          plural: "die Kassen",
          pos: "noun",
          en: "checkout",
          vi: "quầy thanh toán",
          example_de: "Wo ist die Kasse?",
          example_en: "Where is the checkout?",
          example_vi: "Quầy thanh toán ở đâu?",
          prompt_type: "article_mc",
          question_en: "Which definite article goes with 'Kasse' (checkout)?",
          question_vi: "Mạo từ xác định nào đi với 'Kasse' (quầy thanh toán)?",
          prompt_de: "___ Kasse",
          options: ["der", "die", "das", "den"],
          expected_answer: "die",
        },
      ],
      cards: [
        {
          id: "habit_1_surv_a1_kasse",
          vocab_id: "surv_a1_kasse",
          lemma: "Kasse",
          article: "die",
          plural: "die Kassen",
          pos: "noun",
          en: "checkout",
          vi: "quầy thanh toán",
          example_de: "Wo ist die Kasse?",
          example_en: "Where is the checkout?",
          example_vi: "Quầy thanh toán ở đâu?",
          prompt_type: "article_mc",
          question_en: "Which definite article goes with 'Kasse' (checkout)?",
          question_vi: "Mạo từ xác định nào đi với 'Kasse' (quầy thanh toán)?",
          prompt_de: "___ Kasse",
          options: ["der", "die", "das", "den"],
          expected_answer: "die",
        },
      ],
      count: 1,
    };

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(backendPayload), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const res = await handleBackgroundMessage(
      { type: "FETCH_HABIT_QUIZ", limit: 1 },
      fetchMock as unknown as typeof fetch,
    );
    expect(res.ok).toBe(true);
    if (res.ok) {
      const data = res.data as {
        source: string;
        cards: Array<{
          vocab_id?: string;
          prompt_type?: string;
          correct_answer: string;
          prompt: string;
        }>;
      };
      expect(data.source).toBe("backend");
      expect(data.cards).toHaveLength(1);
      expect(data.cards[0].vocab_id).toBe("surv_a1_kasse");
      expect(data.cards[0].prompt_type).toBe("article_mc");
      expect(data.cards[0].correct_answer).toBe("die");
      expect(data.cards[0].prompt).toBe(
        "Which definite article goes with 'Kasse' (checkout)?",
      );
    }
  });

  it("preserves prompt_de, explanation_en, explanation_vi in FETCH_HABIT_QUIZ (#4) and omits stage_code on offline cards (#5)", async () => {
    const backendPayload = {
      cards: [
        {
          id: "habit_1_bahnhof",
          vocab_id: "bahnhof",
          lemma: "Bahnhof",
          article: "der",
          plural: "die Bahnhöfe",
          en: "station",
          vi: "nhà ga",
          example_de: "Wir treffen uns vor dem Bahnhof.",
          example_en: "We meet in front of the station.",
          example_vi: "Chúng ta gặp nhau trước nhà ga.",
          prompt_type: "chunk_mc",
          question_en: "Fill the missing German word (station):",
          prompt_de: "Wir treffen uns vor dem ___.",
          explanation_en: "der Bahnhof — station.",
          explanation_vi: "der Bahnhof — nhà ga.",
          options: ["Bahnhof", "Termin", "Zeit", "Frage"],
          expected_answer: "Bahnhof",
        },
      ],
    };
    const onlineFetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(backendPayload), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const onlineRes = await handleBackgroundMessage(
      { type: "FETCH_HABIT_QUIZ", limit: 1 },
      onlineFetch as unknown as typeof fetch,
    );
    expect(onlineRes.ok).toBe(true);
    if (onlineRes.ok) {
      const data = onlineRes.data as {
        cards: Array<{
          prompt_de?: string;
          explanation_en?: string;
          explanation_vi?: string;
        }>;
      };
      expect(data.cards[0].prompt_de).toBe("Wir treffen uns vor dem ___.");
      expect(data.cards[0].explanation_en).toBe("der Bahnhof — station.");
      expect(data.cards[0].explanation_vi).toBe("der Bahnhof — nhà ga.");
    }

    const offlineFetch = vi
      .fn()
      .mockRejectedValue(new TypeError("ECONNREFUSED"));
    const offlineRes = await handleBackgroundMessage(
      { type: "FETCH_HABIT_QUIZ", limit: 2 },
      offlineFetch as unknown as typeof fetch,
    );
    expect(offlineRes.ok).toBe(true);
    if (offlineRes.ok) {
      const data = offlineRes.data as {
        cards: Array<{ stage_code?: string }>;
      };
      for (const card of data.cards) {
        expect(card.stage_code).toBeUndefined();
      }
    }
  });
});
