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

  it("chunks >40 ENRICH_CUES requests and caches responses for repeat lookups", async () => {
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
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const second = await handleBackgroundMessage(
      { type: "ENRICH_CUES", videoId: "vid1", cues },
      fetchMock as unknown as typeof fetch,
    );
    expect(second.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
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

  it("handles LOOKUP_WORD by POSTing to /api/lookup and caching by lowercased word", async () => {
    const lookupRes = {
      word: "müde",
      lemma: "müde",
      pos: "adjective",
      article: "",
      plural: "",
      en: "tired",
      vi: "mệt mỏi",
      note_en: "Used after sein.",
      note_vi: "Dùng sau sein.",
      source: "gemini",
    };
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(lookupRes), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const first = await handleBackgroundMessage(
      {
        type: "LOOKUP_WORD",
        word: "Müde",
        sentence_de: "Ich bin müde.",
      } as never,
      fetchMock as unknown as typeof fetch,
    );
    expect(first).toEqual({ ok: true, data: lookupRes });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      "http://127.0.0.1:8765/api/lookup",
      expect.objectContaining({ method: "POST" }),
    );

    const second = await handleBackgroundMessage(
      {
        type: "LOOKUP_WORD",
        word: "müde",
        sentence_de: "Du bist müde.",
      } as never,
      fetchMock as unknown as typeof fetch,
    );
    expect(second).toEqual({ ok: true, data: lookupRes });
    expect(fetchMock).toHaveBeenCalledTimes(1);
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
});
