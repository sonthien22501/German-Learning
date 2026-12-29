import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  classifyDistractionHost,
  DistractionGate,
} from "../src/distraction/distractionGate";
import { DEFAULT_SETTINGS, type BackgroundRequest } from "../src/types";

describe("classifyDistractionHost", () => {
  it("detects social media, YouTube Shorts, and mindless YouTube watch/home", () => {
    expect(classifyDistractionHost("www.facebook.com", "/")).toEqual({
      label: "Facebook",
      graceMs: 120_000,
    });
    expect(classifyDistractionHost("instagram.com", "/reels/123")).toEqual({
      label: "Instagram",
      graceMs: 120_000,
    });
    expect(classifyDistractionHost("www.tiktok.com", "/")).toEqual({
      label: "TikTok",
      graceMs: 120_000,
    });
    expect(classifyDistractionHost("old.reddit.com", "/r/all")).toEqual({
      label: "Reddit",
      graceMs: 120_000,
    });
    expect(classifyDistractionHost("x.com", "/home")).toEqual({
      label: "X",
      graceMs: 120_000,
    });
    expect(classifyDistractionHost("twitter.com", "/home")).toEqual({
      label: "X",
      graceMs: 120_000,
    });
    expect(
      classifyDistractionHost("www.youtube.com", "/shorts/abc123"),
    ).toEqual({
      label: "YouTube Shorts",
      graceMs: 180_000,
    });
    expect(classifyDistractionHost("www.youtube.com", "/watch")).toEqual({
      label: "YouTube",
      graceMs: 900_000,
    });
    expect(classifyDistractionHost("docs.github.com", "/en")).toBeNull();
  });
});

describe("DistractionGate", () => {
  beforeEach(() => {
    document.body.innerHTML = `<video id="v"></video>`;
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("pauses videos, works offline with survival quiz + speechSynthesis fallback, calls COMPLETE_HABIT_QUIZ, and unlocks 15m pass", async () => {
    const video = document.getElementById("v") as HTMLVideoElement;
    const pauseSpy = vi.fn();
    Object.defineProperty(video, "paused", {
      get: () => false,
      configurable: true,
    });
    video.pause = pauseSpy;

    const spoken: string[] = [];
    class FakeUtterance {
      text: string;
      lang = "";
      rate = 1;
      voice: unknown = null;
      constructor(text: string) {
        this.text = text;
      }
    }
    vi.stubGlobal("SpeechSynthesisUtterance", FakeUtterance);
    vi.stubGlobal("speechSynthesis", {
      getVoices: () => [{ name: "Anna", lang: "de-DE" }],
      cancel: vi.fn(),
      speak: vi.fn((u: { text: string }) => spoken.push(u.text)),
    });

    const store = new Map<string, unknown>();
    const sent: BackgroundRequest[] = [];

    const gate = new DistractionGate({
      doc: document,
      win: window,
      hostname: "www.facebook.com",
      pathname: "/",
      initialSettings: {
        ...DEFAULT_SETTINGS,
        distractionGateEnabled: true,
        distractionPassMinutes: 15,
      },
      loadLocal: async <T>(key: string, fallback: T) =>
        (store.has(key) ? store.get(key) : fallback) as T,
      saveLocal: async (key, value) => {
        store.set(key, value);
      },
      sendMessage: async (msg) => {
        sent.push(msg);
        if (msg.type === "FETCH_HABIT_QUIZ") {
          return { ok: false, offline: true, error: "offline" };
        }
        if (msg.type === "SPEAK_TTS") {
          return { ok: false, offline: true, error: "offline" };
        }
        if (msg.type === "COMPLETE_HABIT_QUIZ") {
          return { ok: true, data: { recorded: false } };
        }
        return { ok: false, error: "unexpected" };
      },
    });

    await gate.triggerNow();
    expect(pauseSpy).toHaveBeenCalledTimes(1);

    const host = document.querySelector("[data-dc-gate]") as HTMLElement;
    expect(host?.shadowRoot).not.toBeNull();
    const root = host.shadowRoot!;
    expect(root.textContent).toContain("Quick German Break");
    expect(root.textContent).toContain("Facebook");
    expect(root.textContent).toContain("1 of 2");

    // Listen button works via speechSynthesis fallback when backend is offline
    (root.querySelector(".dc-gate-listen") as HTMLButtonElement).click();
    await Promise.resolve();
    expect(spoken.length).toBeGreaterThanOrEqual(1);

    // Answer card 1 wrongly first -> retry feedback, still on card 1
    const getOptions = () =>
      Array.from(
        root.querySelectorAll(".dc-gate-option"),
      ) as HTMLButtonElement[];
    const wrong1 = getOptions().find(
      (b) => b.getAttribute("data-correct") === "false",
    )!;
    wrong1.click();
    expect(root.querySelector(".dc-gate-feedback")?.textContent).toContain(
      "Try again",
    );
    expect(root.textContent).toContain("1 of 2");

    // Answer card 1 correctly -> advances to card 2
    const right1 = getOptions().find(
      (b) => b.getAttribute("data-correct") === "true",
    )!;
    right1.click();
    await vi.advanceTimersByTimeAsync(450);
    expect(root.textContent).toContain("2 of 2");

    // Answer card 2 correctly -> completes quiz, records pass, closes modal
    const right2 = getOptions().find(
      (b) => b.getAttribute("data-correct") === "true",
    )!;
    right2.click();
    await vi.advanceTimersByTimeAsync(450);

    expect(document.querySelector("[data-dc-gate]")).toBeNull();
    expect(sent.some((m) => m.type === "COMPLETE_HABIT_QUIZ")).toBe(true);
    const passUntil = store.get("dc_distraction_pass_until") as number;
    expect(passUntil).toBeGreaterThan(Date.now() + 14 * 60_000);

    gate.destroy();
  });

  it("rate-limits 5m urgent work bypass to once per hour", async () => {
    const store = new Map<string, unknown>();
    const gate = new DistractionGate({
      doc: document,
      win: window,
      hostname: "www.reddit.com",
      pathname: "/",
      initialSettings: DEFAULT_SETTINGS,
      loadLocal: async <T>(key: string, fallback: T) =>
        (store.has(key) ? store.get(key) : fallback) as T,
      saveLocal: async (key, value) => {
        store.set(key, value);
      },
      sendMessage: async () => ({ ok: false, offline: true, error: "off" }),
    });

    await gate.triggerNow();
    let root = (document.querySelector("[data-dc-gate]") as HTMLElement)
      .shadowRoot!;
    const bypassBtn = root.querySelector(
      ".dc-gate-bypass",
    ) as HTMLButtonElement;
    expect(bypassBtn.disabled).toBe(false);
    bypassBtn.click();
    await Promise.resolve();
    await Promise.resolve();

    expect(document.querySelector("[data-dc-gate]")).toBeNull();
    const passUntil = store.get("dc_distraction_pass_until") as number;
    expect(passUntil).toBeGreaterThan(Date.now() + 4 * 60_000);

    // Re-trigger within the hour -> bypass button disabled
    await gate.triggerNow();
    root = (document.querySelector("[data-dc-gate]") as HTMLElement)
      .shadowRoot!;
    const bypassAgain = root.querySelector(
      ".dc-gate-bypass",
    ) as HTMLButtonElement;
    expect(bypassAgain.disabled).toBe(true);

    gate.destroy();
  });

  it("skips auto-trigger while an active distraction pass is stored", async () => {
    const futurePass = Date.now() + 10 * 60_000;
    const gate = new DistractionGate({
      doc: document,
      win: window,
      hostname: "www.facebook.com",
      pathname: "/",
      initialSettings: DEFAULT_SETTINGS,
      loadLocal: async <T>(key: string, fallback: T) =>
        (key === "dc_distraction_pass_until" ? futurePass : fallback) as T,
      saveLocal: async () => undefined,
      sendMessage: async () => ({ ok: false, offline: true, error: "off" }),
    });

    gate.start();
    await vi.advanceTimersByTimeAsync(150_000);
    expect(document.querySelector("[data-dc-gate]")).toBeNull();
    gate.destroy();
  });

  it("hides article badge before answering article_mc and sends vocab_ids in COMPLETE_HABIT_QUIZ", async () => {
    const store = new Map<string, unknown>();
    const sent: BackgroundRequest[] = [];

    const gate = new DistractionGate({
      doc: document,
      win: window,
      hostname: "www.facebook.com",
      pathname: "/",
      initialSettings: {
        ...DEFAULT_SETTINGS,
        distractionGateEnabled: true,
        distractionPassMinutes: 15,
      },
      loadLocal: async <T>(key: string, fallback: T) =>
        (store.has(key) ? store.get(key) : fallback) as T,
      saveLocal: async (key, value) => {
        store.set(key, value);
      },
      sendMessage: async (msg) => {
        sent.push(msg);
        if (msg.type === "FETCH_HABIT_QUIZ") {
          return {
            ok: true,
            data: {
              source: "backend",
              cards: [
                {
                  id: "habit_1_surv_a1_kasse",
                  vocab_id: "surv_a1_kasse",
                  prompt_type: "article_mc",
                  lemma: "Kasse",
                  article: "die",
                  plural: "die Kassen",
                  en: "checkout",
                  vi: "quầy thanh toán",
                  example_de: "Wo ist die Kasse?",
                  example_en: "Where is the checkout?",
                  example_vi: "Quầy thanh toán ở đâu?",
                  prompt:
                    "Which definite article goes with 'Kasse' (checkout)?",
                  options: ["der", "die", "das", "den"],
                  correct_answer: "die",
                },
                {
                  id: "habit_2_surv_a1_wasser",
                  vocab_id: "surv_a1_wasser",
                  prompt_type: "meaning_mc",
                  lemma: "Wasser",
                  article: "das",
                  plural: "die Wasser",
                  en: "water",
                  vi: "nước",
                  example_de: "Ein Wasser bitte.",
                  example_en: "One water please.",
                  example_vi: "Cho tôi một ly nước.",
                  prompt: "What does 'das Wasser' mean?",
                  options: ["water", "bread", "coffee", "tea"],
                  correct_answer: "water",
                },
              ],
            },
          };
        }
        if (msg.type === "COMPLETE_HABIT_QUIZ") {
          return { ok: true, data: { recorded: true } };
        }
        return { ok: false, error: "unexpected" };
      },
    });

    await gate.triggerNow();
    const root = (document.querySelector("[data-dc-gate]") as HTMLElement)
      .shadowRoot!;

    // Article badge must be hidden before answering article_mc
    expect(root.querySelector(".dc-gate-art")).toBeNull();

    const getOptions = () =>
      Array.from(
        root.querySelectorAll(".dc-gate-option"),
      ) as HTMLButtonElement[];

    // Answer card 1 (article_mc) correctly -> article badge revealed
    getOptions()
      .find((b) => b.getAttribute("data-correct") === "true")!
      .click();
    expect(root.querySelector(".dc-gate-art")?.textContent).toBe("die");

    await vi.advanceTimersByTimeAsync(450);

    // Answer card 2 correctly -> triggers COMPLETE_HABIT_QUIZ with vocab_ids
    getOptions()
      .find((b) => b.getAttribute("data-correct") === "true")!
      .click();
    await vi.advanceTimersByTimeAsync(450);

    const completeMsg = sent.find((m) => m.type === "COMPLETE_HABIT_QUIZ");
    expect(completeMsg).toBeDefined();
    if (completeMsg && completeMsg.type === "COMPLETE_HABIT_QUIZ") {
      expect(completeMsg.payload.vocab_ids).toEqual([
        "surv_a1_kasse",
        "surv_a1_wasser",
      ]);
      expect(completeMsg.payload.source).toBe("www.facebook.com");
    }

    gate.destroy();
  });

  it("hides chunk_mc lemma and unmasked example_de while showing prompt_de until answered (#4)", async () => {
    const store = new Map<string, unknown>();
    const gate = new DistractionGate({
      doc: document,
      win: window,
      hostname: "www.youtube.com",
      pathname: "/watch",
      initialSettings: DEFAULT_SETTINGS,
      loadLocal: async <T>(key: string, fallback: T) =>
        (store.has(key) ? store.get(key) : fallback) as T,
      saveLocal: async (key, value) => {
        store.set(key, value);
      },
      sendMessage: async (msg) => {
        if (msg.type === "FETCH_HABIT_QUIZ") {
          return {
            ok: true,
            data: {
              source: "backend",
              cards: [
                {
                  id: "chunk-1",
                  vocab_id: "v1",
                  prompt_type: "chunk_mc",
                  lemma: "Bahnhof",
                  article: "der",
                  plural: "die Bahnhöfe",
                  en: "station",
                  vi: "nhà ga",
                  example_de: "Wir treffen uns vor dem Bahnhof.",
                  example_en: "We meet in front of the station.",
                  example_vi: "Chúng ta gặp nhau trước nhà ga.",
                  prompt: "Fill the missing German word (station):",
                  prompt_de: "Wir treffen uns vor dem ___.",
                  options: ["Bahnhof", "Termin", "Frage", "Zeit"],
                  correct_answer: "Bahnhof",
                },
                {
                  id: "meaning-1",
                  vocab_id: "v2",
                  prompt_type: "meaning_mc",
                  lemma: "Wasser",
                  article: "das",
                  plural: "die Wasser",
                  en: "water",
                  vi: "nước",
                  example_de: "Ein Wasser bitte.",
                  example_en: "One water please.",
                  example_vi: "Cho tôi nước.",
                  prompt: "What does 'das Wasser' mean?",
                  prompt_de: "das Wasser",
                  options: ["water", "tea", "bread", "milk"],
                  correct_answer: "water",
                },
              ],
            },
          };
        }
        return { ok: true, data: { recorded: true } };
      },
    });

    await gate.triggerNow();
    const root = (document.querySelector("[data-dc-gate]") as HTMLElement)
      .shadowRoot!;

    // Before answering chunk_mc: masked prompt_de is visible, lemma header & full example_de hidden
    expect(root.textContent).toContain("Wir treffen uns vor dem ___.");
    expect(root.querySelector(".dc-gate-lemma")).toBeNull();
    expect(root.querySelector(".dc-gate-art")).toBeNull();
    expect(root.textContent).not.toContain("Wir treffen uns vor dem Bahnhof.");

    // After answering chunk_mc correctly: reveal lemma, article, and full example
    const opts1 = Array.from(
      root.querySelectorAll(".dc-gate-option"),
    ) as HTMLButtonElement[];
    opts1.find((b) => b.getAttribute("data-correct") === "true")!.click();
    expect(root.querySelector(".dc-gate-lemma")?.textContent).toBe("Bahnhof");
    expect(root.textContent).toContain("Wir treffen uns vor dem Bahnhof.");

    // Advance to meaning_mc -> wrong guess must not leak en/vi
    await vi.advanceTimersByTimeAsync(450);
    const opts2 = Array.from(
      root.querySelectorAll(".dc-gate-option"),
    ) as HTMLButtonElement[];
    opts2.find((b) => b.getAttribute("data-correct") === "false")!.click();
    expect(root.querySelector(".dc-gate-feedback")?.textContent).not.toContain(
      "nước",
    );

    gate.destroy();
  });

  it("guards concurrent triggerNow calls and stops non-modifier key propagation while open (#13)", async () => {
    let resolveFetch!: (val: unknown) => void;
    const fetchSpy = vi.fn(
      () =>
        new Promise((resolve) => {
          resolveFetch = resolve;
        }),
    );
    const gate = new DistractionGate({
      doc: document,
      win: window,
      hostname: "www.youtube.com",
      pathname: "/watch",
      initialSettings: DEFAULT_SETTINGS,
      loadLocal: async <T>(_key: string, fallback: T) => fallback,
      saveLocal: async () => undefined,
      sendMessage: fetchSpy as never,
    });

    const p1 = gate.triggerNow();
    const p2 = gate.triggerNow();
    await Promise.resolve();
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    resolveFetch({ ok: false, offline: true, error: "off" });
    await Promise.all([p1, p2]);

    const docKeySpy = vi.fn();
    document.addEventListener("keydown", docKeySpy);

    // Space / KeyK on body must NOT reach document listeners (YouTube behind modal)
    document.body.dispatchEvent(
      new KeyboardEvent("keydown", { code: "Space", key: " ", bubbles: true }),
    );
    document.body.dispatchEvent(
      new KeyboardEvent("keydown", { code: "KeyK", key: "k", bubbles: true }),
    );
    expect(docKeySpy).not.toHaveBeenCalled();

    // Closing gate removes listeners so keys flow again
    gate.destroy();
    document.body.dispatchEvent(
      new KeyboardEvent("keydown", { code: "Space", key: " ", bubbles: true }),
    );
    expect(docKeySpy).toHaveBeenCalledTimes(1);
    document.removeEventListener("keydown", docKeySpy);
  });
});
