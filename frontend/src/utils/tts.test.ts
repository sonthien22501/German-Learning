import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { playGermanThenVietnameseTts, playGermanTts } from "./tts";

describe("playGermanTts", () => {
  const originalAudio = globalThis.Audio;
  const originalSpeechSynthesis = globalThis.speechSynthesis;
  const originalUtterance = globalThis.SpeechSynthesisUtterance;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    globalThis.Audio = originalAudio;
    Object.defineProperty(globalThis, "speechSynthesis", {
      value: originalSpeechSynthesis,
      configurable: true,
      writable: true,
    });
    globalThis.SpeechSynthesisUtterance = originalUtterance;
  });

  it("plays /api/tts audio and calls onEnd when finished", async () => {
    const onEnd = vi.fn();
    const onError = vi.fn();
    let createdSrc = "";
    let audioInstance: {
      onended: (() => void) | null;
      onerror: (() => void) | null;
      play: () => Promise<void>;
    } | null = null;

    globalThis.Audio = class MockAudio {
      onended: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor(src: string) {
        createdSrc = src;
        audioInstance = this;
      }
      play() {
        return Promise.resolve();
      }
    } as unknown as typeof Audio;

    playGermanTts("Die Tür ist offen.", 0.8, { onEnd, onError });

    expect(createdSrc).toContain("/api/tts?");
    expect(createdSrc).toContain("rate=0.8");
    audioInstance!.onended?.();
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(onError).not.toHaveBeenCalled();
  });

  it("falls back to window.speechSynthesis (de-DE) when /api/tts fails", async () => {
    const onEnd = vi.fn();
    const onError = vi.fn();
    const speakMock = vi.fn();
    const cancelMock = vi.fn();

    globalThis.Audio = class MockAudio {
      onended: (() => void) | null = null;
      onerror: (() => void) | null = null;
      play() {
        return Promise.reject(new Error("offline"));
      }
    } as unknown as typeof Audio;

    class MockUtterance {
      text: string;
      lang = "";
      rate = 1;
      onend: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor(text: string) {
        this.text = text;
      }
    }

    globalThis.SpeechSynthesisUtterance =
      MockUtterance as unknown as typeof SpeechSynthesisUtterance;
    Object.defineProperty(globalThis, "speechSynthesis", {
      value: {
        speak: (u: MockUtterance) => {
          speakMock(u);
          u.onend?.();
        },
        cancel: cancelMock,
        getVoices: () => [],
      },
      configurable: true,
      writable: true,
    });

    playGermanTts("Guten Tag", 0.8, { onEnd, onError });

    await vi.waitFor(() => {
      expect(speakMock).toHaveBeenCalledTimes(1);
    });
    const spoken = speakMock.mock.calls[0][0] as MockUtterance;
    expect(spoken.text).toBe("Guten Tag");
    expect(spoken.lang).toBe("de-DE");
    expect(spoken.rate).toBe(0.8);
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(onError).not.toHaveBeenCalled();
  });

  it("calls onError and onEnd when both /api/tts and speechSynthesis are unavailable", async () => {
    const onEnd = vi.fn();
    const onError = vi.fn();

    globalThis.Audio = class MockAudio {
      onended: (() => void) | null = null;
      onerror: (() => void) | null = null;
      play() {
        return Promise.reject(new Error("offline"));
      }
    } as unknown as typeof Audio;

    Object.defineProperty(globalThis, "speechSynthesis", {
      value: undefined,
      configurable: true,
      writable: true,
    });

    playGermanTts("Hallo", 1.0, { onEnd, onError });

    await vi.waitFor(() => {
      expect(onError).toHaveBeenCalledTimes(1);
    });
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it("plays German audio first and then Vietnamese translation via lang=vi", async () => {
    const urls: string[] = [];

    globalThis.Audio = class MockAudio {
      src: string;
      onended: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor(url: string) {
        this.src = url;
        urls.push(url);
      }
      pause() {}
      play() {
        queueMicrotask(() => this.onended?.());
        return Promise.resolve();
      }
    } as unknown as typeof Audio;

    playGermanThenVietnameseTts("der Abend", "buổi tối", 1.0);

    await vi.waitFor(() => {
      expect(urls).toHaveLength(2);
    });
    expect(urls[0]).toContain("/api/tts?");
    expect(urls[0]).toContain("text=der+Abend");
    expect(urls[0]).not.toContain("lang=vi");
    expect(urls[1]).toContain("lang=vi");
    expect(decodeURIComponent(urls[1])).toContain("buổi+tối");
  });

  it("calls previous onEnd when preempted by a new audio request and ignores stale speechSynthesis callbacks", async () => {
    const firstEnd = vi.fn();
    const secondEnd = vi.fn();
    const instances: Array<{
      onended: (() => void) | null;
      onerror: (() => void) | null;
      pause: () => void;
      play: () => Promise<void>;
    }> = [];

    globalThis.Audio = class MockAudio {
      onended: (() => void) | null = null;
      onerror: (() => void) | null = null;
      pause() {}
      play() {
        return Promise.resolve();
      }
      constructor() {
        instances.push(this);
      }
    } as unknown as typeof Audio;

    playGermanTts("Erstes Wort", 1.0, { onEnd: firstEnd });
    playGermanTts("Zweites Wort", 1.0, { onEnd: secondEnd });

    expect(firstEnd).toHaveBeenCalledTimes(1);
    expect(secondEnd).not.toHaveBeenCalled();

    instances[1].onended?.();
    expect(secondEnd).toHaveBeenCalledTimes(1);

    // Stale browser speechSynthesis onend should not fire after preemption
    const synthEnd1 = vi.fn();
    const synthEnd2 = vi.fn();
    const capturedUtterances: Array<{
      onend: (() => void) | null;
      onerror: (() => void) | null;
    }> = [];

    globalThis.Audio = undefined as unknown as typeof Audio;
    class MockUtterance {
      text: string;
      lang = "";
      rate = 1;
      onend: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor(text: string) {
        this.text = text;
        capturedUtterances.push(this);
      }
    }
    globalThis.SpeechSynthesisUtterance =
      MockUtterance as unknown as typeof SpeechSynthesisUtterance;
    Object.defineProperty(globalThis, "speechSynthesis", {
      value: {
        speak: vi.fn(),
        cancel: vi.fn(),
        getVoices: () => [],
      },
      configurable: true,
      writable: true,
    });

    playGermanTts("Alt", 1.0, { onEnd: synthEnd1 });
    playGermanTts("Neu", 1.0, { onEnd: synthEnd2 });

    expect(synthEnd1).toHaveBeenCalledTimes(1);
    capturedUtterances[0].onend?.();
    expect(synthEnd1).toHaveBeenCalledTimes(1);
    capturedUtterances[1].onend?.();
    expect(synthEnd2).toHaveBeenCalledTimes(1);
  });
});
