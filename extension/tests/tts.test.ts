import { afterEach, describe, expect, it, vi } from "vitest";
import { speakGermanWithFallback } from "../src/audio/tts";

describe("speakGermanWithFallback (#10)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("uses SPEAK_TTS backend audio when online", async () => {
    const playAudioBase64 = vi.fn().mockResolvedValue(undefined);
    const speakSpy = vi.fn();
    vi.stubGlobal("speechSynthesis", {
      getVoices: () => [],
      cancel: vi.fn(),
      speak: speakSpy,
    });

    const sendMessage = vi.fn().mockResolvedValue({
      ok: true,
      data: { audioBase64: btoa("wav"), mimeType: "audio/wav" },
    });

    await speakGermanWithFallback("der Bahnhof", 0.9, {
      sendMessage,
      backendUrl: "http://127.0.0.1:8765",
      playAudioBase64,
    });

    expect(playAudioBase64).toHaveBeenCalledWith(btoa("wav"), "audio/wav");
    expect(speakSpy).not.toHaveBeenCalled();
  });

  it("falls back to window.speechSynthesis with de-DE voice when backend is offline", async () => {
    const spoken: Array<{
      text: string;
      lang: string;
      rate: number;
      voice?: { lang: string };
    }> = [];
    const speakSpy = vi.fn((u) => {
      spoken.push({
        text: u.text,
        lang: u.lang,
        rate: u.rate,
        voice: u.voice,
      });
    });
    const cancelSpy = vi.fn();
    const deVoice = { name: "Anna", lang: "de-DE" };
    const enVoice = { name: "Sam", lang: "en-US" };

    class FakeUtterance {
      text: string;
      lang = "";
      rate = 1;
      voice: { name: string; lang: string } | null = null;
      constructor(text: string) {
        this.text = text;
      }
    }

    vi.stubGlobal("SpeechSynthesisUtterance", FakeUtterance);
    vi.stubGlobal("speechSynthesis", {
      getVoices: () => [enVoice, deVoice],
      cancel: cancelSpy,
      speak: speakSpy,
    });

    await speakGermanWithFallback("Guten Morgen", 0.75, {
      sendMessage: vi
        .fn()
        .mockResolvedValue({ ok: false, offline: true, error: "offline" }),
      backendUrl: "http://127.0.0.1:8765",
    });

    expect(cancelSpy).toHaveBeenCalledTimes(1);
    expect(speakSpy).toHaveBeenCalledTimes(1);
    expect(spoken[0]).toEqual({
      text: "Guten Morgen",
      lang: "de-DE",
      rate: 0.75,
      voice: deVoice,
    });
  });
});
