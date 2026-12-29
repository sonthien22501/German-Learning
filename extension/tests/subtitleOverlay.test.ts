import { beforeEach, describe, expect, it, vi } from "vitest";
import { SubtitleOverlay } from "../src/overlay/SubtitleOverlay";
import { DEFAULT_SETTINGS, type EnrichedCue } from "../src/types";

function makeCue(overrides: Partial<EnrichedCue> = {}): EnrichedCue {
  return {
    index: 0,
    start_ms: 1000,
    end_ms: 4000,
    text_de: "Ich kaufe das Buch am Bahnhof.",
    text_en: "I buy the book at the train station.",
    text_vi: "Tôi mua quyển sách ở nhà ga.",
    tokens: [
      {
        text: "Ich",
        is_noun: false,
        lemma: null,
        article: null,
        plural: null,
        omitted_article: false,
        grammar_role: null,
        en: "I",
        vi: "tôi",
      },
      {
        text: "muss",
        is_noun: false,
        lemma: "müssen",
        article: null,
        plural: null,
        omitted_article: false,
        grammar_role: "modal_verb",
        en: "must",
        vi: "phải",
      },
      {
        text: "weil",
        is_noun: false,
        lemma: "weil",
        article: null,
        plural: null,
        omitted_article: false,
        grammar_role: "connector",
        en: "because",
        vi: "vì",
      },
      {
        text: "an",
        is_noun: false,
        lemma: "an",
        article: null,
        plural: null,
        omitted_article: false,
        grammar_role: "separable_prefix",
        en: "at",
        vi: "ở",
      },
      {
        text: "dem",
        is_noun: false,
        lemma: "der",
        article: "der",
        plural: null,
        omitted_article: false,
        grammar_role: "case_article",
        en: "the",
        vi: "cái",
      },
      {
        text: "Buch",
        is_noun: true,
        lemma: "Buch",
        article: "das",
        plural: "die Bücher",
        omitted_article: false,
        grammar_role: "noun",
        en: "book",
        vi: "quyển sách",
      },
      {
        text: "Zeit",
        is_noun: true,
        lemma: "Zeit",
        article: "die",
        plural: "die Zeiten",
        omitted_article: true,
        grammar_role: "noun",
        en: "time",
        vi: "thời gian",
      },
    ],
    ...overrides,
  };
}

describe("SubtitleOverlay", () => {
  let parent: HTMLDivElement;

  beforeEach(() => {
    parent = document.createElement("div");
    document.body.innerHTML = "";
    document.body.appendChild(parent);
  });

  it("mounts inside an open Shadow Root and respects DE/VI/EN visibility toggles", () => {
    const overlay = new SubtitleOverlay(parent, {
      onTokenInspect: vi.fn(),
      onInspectorClose: vi.fn(),
      onSpeak: vi.fn().mockResolvedValue(undefined),
      onSaveVocab: vi.fn().mockResolvedValue({ already_saved: false }),
      onToggleEnabled: vi.fn(),
    });

    const host = parent.firstElementChild as HTMLElement;
    expect(host?.shadowRoot).not.toBeNull();

    overlay.renderCue(makeCue());
    expect(host.shadowRoot!.querySelector(".dc-line-de")).not.toBeNull();
    expect(host.shadowRoot!.querySelector(".dc-line-vi")?.textContent).toBe(
      "Tôi mua quyển sách ở nhà ga.",
    );
    expect(host.shadowRoot!.querySelector(".dc-line-en")?.textContent).toBe(
      "I buy the book at the train station.",
    );

    overlay.updateSettings({
      ...DEFAULT_SETTINGS,
      showVI: false,
      showEN: false,
    });
    expect(host.shadowRoot!.querySelector(".dc-line-de")).not.toBeNull();
    expect(host.shadowRoot!.querySelector(".dc-line-vi")).toBeNull();
    expect(host.shadowRoot!.querySelector(".dc-line-en")).toBeNull();

    overlay.destroy();
    expect(parent.children).toHaveLength(0);
  });

  it("shows article badges for omitted nouns by default and all nouns when showAllArticles is true", () => {
    const overlay = new SubtitleOverlay(parent, {
      onTokenInspect: vi.fn(),
      onInspectorClose: vi.fn(),
      onSpeak: vi.fn().mockResolvedValue(undefined),
      onSaveVocab: vi.fn().mockResolvedValue({ already_saved: false }),
      onToggleEnabled: vi.fn(),
    });
    const host = parent.firstElementChild as HTMLElement;

    overlay.renderCue(makeCue());
    const badgesDefault = Array.from(
      host.shadowRoot!.querySelectorAll(".dc-article-badge"),
    ).map((el) => el.textContent);
    expect(badgesDefault).toEqual(["[die]"]);

    overlay.updateSettings({ ...DEFAULT_SETTINGS, showAllArticles: true });
    const badgesAll = Array.from(
      host.shadowRoot!.querySelectorAll(".dc-article-badge"),
    ).map((el) => el.textContent);
    expect(badgesAll).toEqual(["[das]", "[die]"]);
  });

  it("applies grammar role highlight classes only when showGrammarHighlights is true", () => {
    const overlay = new SubtitleOverlay(parent, {
      onTokenInspect: vi.fn(),
      onInspectorClose: vi.fn(),
      onSpeak: vi.fn().mockResolvedValue(undefined),
      onSaveVocab: vi.fn().mockResolvedValue({ already_saved: false }),
      onToggleEnabled: vi.fn(),
    });
    const host = parent.firstElementChild as HTMLElement;

    overlay.renderCue(makeCue());
    expect(host.shadowRoot!.querySelector(".dc-role-modal")).not.toBeNull();
    expect(host.shadowRoot!.querySelector(".dc-role-subord")).not.toBeNull();
    expect(host.shadowRoot!.querySelector(".dc-role-sep")).not.toBeNull();
    expect(host.shadowRoot!.querySelector(".dc-role-case")).not.toBeNull();

    overlay.updateSettings({
      ...DEFAULT_SETTINGS,
      showGrammarHighlights: false,
    });
    expect(host.shadowRoot!.querySelector(".dc-role-modal")).toBeNull();
    expect(host.shadowRoot!.querySelector(".dc-role-subord")).toBeNull();
    expect(host.shadowRoot!.querySelector(".dc-role-sep")).toBeNull();
    expect(host.shadowRoot!.querySelector(".dc-role-case")).toBeNull();
  });

  it("renders untrusted HTML payloads as literal text (zero XSS)", () => {
    const overlay = new SubtitleOverlay(parent, {
      onTokenInspect: vi.fn(),
      onInspectorClose: vi.fn(),
      onSpeak: vi.fn().mockResolvedValue(undefined),
      onSaveVocab: vi.fn().mockResolvedValue({ already_saved: false }),
      onToggleEnabled: vi.fn(),
    });
    const host = parent.firstElementChild as HTMLElement;

    overlay.renderCue(
      makeCue({
        text_de: "<img src=x onerror=window.__xss=1>",
        text_en: "<script>window.__xss=2</script>",
        text_vi: "<svg onload=window.__xss=3>",
        tokens: [
          {
            text: "<img src=x onerror=window.__xss=1>",
            is_noun: false,
            lemma: null,
            article: null,
            plural: null,
            omitted_article: false,
            grammar_role: null,
            en: null,
            vi: null,
          },
        ],
      }),
    );

    const root = host.shadowRoot!;
    expect(root.querySelectorAll("img")).toHaveLength(0);
    expect(root.querySelectorAll("script")).toHaveLength(0);
    expect(root.querySelector(".dc-line-de")?.textContent).toContain(
      "<img src=x onerror=window.__xss=1>",
    );
    expect(root.querySelector(".dc-line-en")?.textContent).toBe(
      "<script>window.__xss=2</script>",
    );
  });

  it("opens word inspector popover, triggers TTS and save, and closes on Escape", async () => {
    const onTokenInspect = vi.fn();
    const onInspectorClose = vi.fn();
    const onSpeak = vi.fn().mockResolvedValue(undefined);
    const onSaveVocab = vi.fn().mockResolvedValue({ already_saved: false });

    const overlay = new SubtitleOverlay(parent, {
      onTokenInspect,
      onInspectorClose,
      onSpeak,
      onSaveVocab,
      onToggleEnabled: vi.fn(),
    });
    const host = parent.firstElementChild as HTMLElement;
    const root = host.shadowRoot!;

    overlay.renderCue(makeCue());
    const nounBtn = root.querySelector(
      "button.dc-token-noun",
    ) as HTMLButtonElement;
    expect(nounBtn).not.toBeNull();
    nounBtn.click();

    expect(onTokenInspect).toHaveBeenCalledTimes(1);
    const popover = root.querySelector(".dc-popover");
    expect(popover).not.toBeNull();
    expect(popover?.textContent).toContain("das");
    expect(popover?.textContent).toContain("Buch");
    expect(popover?.textContent).toContain("die Bücher");
    expect(popover?.textContent).toContain("quyển sách");
    expect(popover?.textContent).toContain("book");

    const listenBtn = root.querySelector(".dc-btn-speak") as HTMLButtonElement;
    listenBtn.click();
    expect(onSpeak).toHaveBeenCalledWith("das Buch", 1.0);

    const saveBtn = root.querySelector(".dc-btn-save") as HTMLButtonElement;
    saveBtn.click();
    await Promise.resolve();
    await Promise.resolve();
    expect(onSaveVocab).toHaveBeenCalledTimes(1);
    expect(saveBtn.textContent).toBe("Saved ✓");

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(root.querySelector(".dc-popover")).toBeNull();
    expect(onInspectorClose).toHaveBeenCalledTimes(1);
  });

  it("displays compact offline pill while still rendering cue text", () => {
    const overlay = new SubtitleOverlay(parent, {
      onTokenInspect: vi.fn(),
      onInspectorClose: vi.fn(),
      onSpeak: vi.fn().mockResolvedValue(undefined),
      onSaveVocab: vi.fn().mockResolvedValue({ already_saved: false }),
      onToggleEnabled: vi.fn(),
    });
    const host = parent.firstElementChild as HTMLElement;
    overlay.setOffline(true);
    overlay.renderCue(makeCue());

    expect(
      host.shadowRoot!.querySelector(".dc-offline-pill")?.textContent,
    ).toContain("Local Brain offline");
    expect(host.shadowRoot!.querySelector(".dc-line-en")?.textContent).toBe(
      "I buy the book at the train station.",
    );

    overlay.setOffline(false);
    expect(host.shadowRoot!.querySelector(".dc-offline-pill")).toBeNull();
  });

  it("renders docked below/side mode with waiting hint, stale cue, inline inspector, and header controls", () => {
    const onChangePlacement = vi.fn();
    const onToggleAllArticles = vi.fn();
    const onReplayCue = vi.fn();

    const overlay = new SubtitleOverlay(parent, {
      onTokenInspect: vi.fn(),
      onInspectorClose: vi.fn(),
      onSpeak: vi.fn().mockResolvedValue(undefined),
      onSaveVocab: vi.fn().mockResolvedValue({ already_saved: false }),
      onToggleEnabled: vi.fn(),
      onChangePlacement,
      onToggleAllArticles,
      onReplayCue,
    });

    const dockParent = document.createElement("div");
    const existingTitle = document.createElement("h1");
    existingTitle.textContent = "Video Title";
    dockParent.appendChild(existingTitle);
    document.body.appendChild(dockParent);

    overlay.remount(dockParent, "below", "prepend");
    const host = dockParent.firstElementChild as HTMLElement;
    expect(host.getAttribute("data-mode")).toBe("below");
    expect(dockParent.lastElementChild).toBe(existingTitle);

    const root = host.shadowRoot!;
    expect(root.querySelector(".dc-empty-hint")?.textContent).toContain(
      "Waiting for German captions",
    );

    // Header controls: placement segmented group, articles toggle, replay
    const segGroup = root.querySelector(
      '[role="group"][aria-label="Subtitle placement"]',
    );
    expect(segGroup).not.toBeNull();
    const belowBtn = root.querySelector(
      '[data-placement="below"]',
    ) as HTMLButtonElement;
    const sideBtn = root.querySelector(
      '[data-placement="side"]',
    ) as HTMLButtonElement;
    expect(belowBtn.getAttribute("aria-pressed")).toBe("true");
    expect(sideBtn.getAttribute("aria-pressed")).toBe("false");
    sideBtn.click();
    expect(onChangePlacement).toHaveBeenCalledWith("side");

    const articlesBtn = root.querySelector(
      ".dc-btn-articles",
    ) as HTMLButtonElement;
    articlesBtn.click();
    expect(onToggleAllArticles).toHaveBeenCalledTimes(1);

    const replayBtn = root.querySelector(".dc-btn-replay") as HTMLButtonElement;
    replayBtn.click();
    expect(onReplayCue).toHaveBeenCalledTimes(1);

    // Render cue, then gap (null) -> keeps stale dimmed cue
    overlay.renderCue(makeCue());
    expect(root.querySelector(".dc-empty-hint")).toBeNull();
    expect(root.querySelector(".dc-cue-stale")).toBeNull();

    overlay.renderCue(null);
    const stale = root.querySelector(".dc-cue-stale");
    expect(stale).not.toBeNull();
    expect(stale?.textContent).toContain("Buch");

    // Clicking noun inside stale cue opens inline inspector INSIDE .dc-card
    const nounBtn = stale!.querySelector(
      "button.dc-token-noun",
    ) as HTMLButtonElement;
    nounBtn.click();
    const card = root.querySelector(".dc-card")!;
    const popover = card.querySelector(".dc-popover");
    expect(popover).not.toBeNull();

    // Remounting preserves open inspector state without losing popover
    const sideParent = document.createElement("div");
    document.body.appendChild(sideParent);
    overlay.remount(sideParent, "side", "prepend");
    expect(host.parentElement).toBe(sideParent);
    expect(host.getAttribute("data-mode")).toBe("side");
    expect(root.querySelector(".dc-card .dc-popover")).not.toBeNull();

    // Theme switching
    overlay.setTheme("light");
    expect(host.getAttribute("data-theme")).toBe("light");
    overlay.setTheme("dark");
    expect(host.getAttribute("data-theme")).toBe("dark");

    // Offline pill lives inline inside dock header in docked mode
    overlay.setOffline(true);
    expect(
      root.querySelector(".dc-dock-header .dc-offline-pill"),
    ).not.toBeNull();

    // Clearing history removes stale cue and restores waiting hint
    overlay.closeInspector();
    overlay.clearHistory();
    expect(root.querySelector(".dc-cue-stale")).toBeNull();
    expect(root.querySelector(".dc-empty-hint")?.textContent).toContain(
      "Waiting for German captions",
    );

    overlay.destroy();
  });

  it("remounts into overlay mode cleanly keeping floating popover outside card", () => {
    const overlay = new SubtitleOverlay(parent, {
      onTokenInspect: vi.fn(),
      onInspectorClose: vi.fn(),
      onSpeak: vi.fn().mockResolvedValue(undefined),
      onSaveVocab: vi.fn().mockResolvedValue({ already_saved: false }),
      onToggleEnabled: vi.fn(),
    });
    const host = parent.firstElementChild as HTMLElement;
    const root = host.shadowRoot!;

    overlay.remount(parent, "below", "prepend");
    overlay.renderCue(makeCue());
    (root.querySelector("button.dc-token-noun") as HTMLButtonElement).click();
    expect(root.querySelector(".dc-card .dc-popover")).not.toBeNull();

    overlay.remount(parent, "overlay", "append");
    expect(host.getAttribute("data-mode")).toBe("overlay");
    expect(root.querySelector(".dc-card .dc-popover")).toBeNull();
    expect(root.querySelector(".dc-stage > .dc-popover")).not.toBeNull();

    // Overlay mode hides card between cues
    overlay.renderCue(null);
    expect(root.querySelector(".dc-card")).toBeNull();

    overlay.destroy();
  });

  it("shows Gemini API key hint when translation_source is needs_gemini and text_de is empty", () => {
    const overlay = new SubtitleOverlay(parent, {
      onTokenInspect: vi.fn(),
      onInspectorClose: vi.fn(),
      onSpeak: vi.fn().mockResolvedValue(undefined),
      onSaveVocab: vi.fn().mockResolvedValue({ already_saved: false }),
      onToggleEnabled: vi.fn(),
    });
    const host = parent.firstElementChild as HTMLElement;
    const root = host.shadowRoot!;

    overlay.renderCue(
      makeCue({
        text_de: "",
        text_en: "So today I'm testing Japan's food",
        text_vi: "",
        translation_source: "needs_gemini",
        tokens: [],
      }),
    );

    const cardText = root.querySelector(".dc-card")?.textContent ?? "";
    expect(cardText).toContain(
      "German translation needs Gemini API key enabled in Local Brain",
    );
    expect(root.querySelector(".dc-line-de")).toBeNull();
    expect(root.querySelector(".dc-line-en")?.textContent).toBe(
      "So today I'm testing Japan's food",
    );

    overlay.destroy();
  });

  it("shows Translating to German... only when translation_source is pending, not translation_unavailable", () => {
    const overlay = new SubtitleOverlay(parent, {
      onTokenInspect: vi.fn(),
      onInspectorClose: vi.fn(),
      onSpeak: vi.fn().mockResolvedValue(undefined),
      onSaveVocab: vi.fn().mockResolvedValue({ already_saved: false }),
      onToggleEnabled: vi.fn(),
    });
    const host = parent.firstElementChild as HTMLElement;
    const root = host.shadowRoot!;

    overlay.renderCue(
      makeCue({
        text_de: "",
        text_en: "Testing Japanese food",
        text_vi: "",
        translation_source: "pending",
        tokens: [],
      }),
    );
    expect(root.querySelector(".dc-card")?.textContent ?? "").toContain(
      "Translating to German...",
    );

    overlay.renderCue(
      makeCue({
        text_de: "",
        text_en: "Testing Japanese food",
        text_vi: "",
        translation_source: "translation_unavailable",
        tokens: [],
      }),
    );
    const unavailableText = root.querySelector(".dc-card")?.textContent ?? "";
    expect(unavailableText).not.toContain("Translating");
    expect(root.querySelector(".dc-line-en")?.textContent).toBe(
      "Testing Japanese food",
    );

    overlay.destroy();
  });

  it("uses explicit px font sizes with zero rem units and supports xl + A−/A+ step buttons", () => {
    const onStepFontSize = vi.fn();
    const overlay = new SubtitleOverlay(parent, {
      onTokenInspect: vi.fn(),
      onInspectorClose: vi.fn(),
      onSpeak: vi.fn().mockResolvedValue(undefined),
      onSaveVocab: vi.fn().mockResolvedValue({ already_saved: false }),
      onToggleEnabled: vi.fn(),
      onStepFontSize,
    });
    const host = parent.firstElementChild as HTMLElement;
    const root = host.shadowRoot!;
    const css = root.querySelector("style")?.textContent ?? "";

    expect(css).not.toMatch(/\drem\b/);
    expect(css).toContain("--dc-font-de: 22px;");
    expect(css).toContain("--dc-font-de: 30px;");
    expect(css).toContain(':host([data-size="xl"])');

    overlay.remount(parent, "side", "prepend");
    const decBtn = root.querySelector(
      ".dc-btn-font-dec",
    ) as HTMLButtonElement | null;
    const incBtn = root.querySelector(
      ".dc-btn-font-inc",
    ) as HTMLButtonElement | null;
    expect(decBtn).not.toBeNull();
    expect(incBtn).not.toBeNull();
    expect(decBtn!.getAttribute("aria-label")).toBe("Decrease subtitle size");
    expect(incBtn!.getAttribute("aria-label")).toBe("Increase subtitle size");
    expect(decBtn!.disabled).toBe(false);
    expect(incBtn!.disabled).toBe(false);

    decBtn!.click();
    expect(onStepFontSize).toHaveBeenLastCalledWith(-1);
    incBtn!.click();
    expect(onStepFontSize).toHaveBeenLastCalledWith(1);

    overlay.updateSettings({ ...DEFAULT_SETTINGS, fontSize: "sm" });
    expect(
      (root.querySelector(".dc-btn-font-dec") as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(
      (root.querySelector(".dc-btn-font-inc") as HTMLButtonElement).disabled,
    ).toBe(false);

    overlay.updateSettings({ ...DEFAULT_SETTINGS, fontSize: "xl" });
    expect(host.getAttribute("data-size")).toBe("xl");
    expect(
      (root.querySelector(".dc-btn-font-dec") as HTMLButtonElement).disabled,
    ).toBe(false);
    expect(
      (root.querySelector(".dc-btn-font-inc") as HTMLButtonElement).disabled,
    ).toBe(true);

    overlay.destroy();
  });

  it("makes non-noun words clickable, looks up meanings via onLookupWord, fires 1.0x and 0.75x TTS, and keeps punctuation static", async () => {
    const onSpeak = vi.fn().mockResolvedValue(undefined);
    const onSaveVocab = vi.fn().mockResolvedValue({ already_saved: false });
    const onLookupWord = vi.fn().mockResolvedValue({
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
    });

    const overlay = new SubtitleOverlay(parent, {
      onTokenInspect: vi.fn(),
      onInspectorClose: vi.fn(),
      onSpeak,
      onSaveVocab,
      onLookupWord,
      onToggleEnabled: vi.fn(),
    });
    const host = parent.firstElementChild as HTMLElement;
    const root = host.shadowRoot!;

    overlay.renderCue(
      makeCue({
        text_de: "Ich bin müde.",
        tokens: [
          {
            text: "müde",
            is_noun: false,
            lemma: "müde",
            article: null,
            plural: null,
            omitted_article: false,
            grammar_role: null,
            en: null,
            vi: null,
          },
          {
            text: ".",
            is_noun: false,
            lemma: null,
            article: null,
            plural: null,
            omitted_article: false,
            grammar_role: null,
            en: null,
            vi: null,
          },
        ],
      }),
    );

    const wordBtn = root.querySelector(
      "button.dc-token-word",
    ) as HTMLButtonElement | null;
    expect(wordBtn).not.toBeNull();
    expect(wordBtn!.textContent).toBe("müde");
    expect(root.querySelectorAll("button.dc-token-word")).toHaveLength(1);

    wordBtn!.click();
    expect(root.querySelector(".dc-popover-meanings")?.textContent).toContain(
      "Looking up meaning...",
    );

    await Promise.resolve();
    await Promise.resolve();

    expect(onLookupWord).toHaveBeenCalledTimes(1);
    const popText = root.querySelector(".dc-popover")?.textContent ?? "";
    expect(popText).toContain("adjective");
    expect(popText).toContain("tired");
    expect(popText).toContain("mệt mỏi");
    expect(popText).toContain("Used after sein.");

    (root.querySelector(".dc-btn-speak") as HTMLButtonElement).click();
    expect(onSpeak).toHaveBeenLastCalledWith("müde", 1.0);

    (root.querySelector(".dc-btn-speak-slow") as HTMLButtonElement).click();
    expect(onSpeak).toHaveBeenLastCalledWith("müde", 0.75);

    (root.querySelector(".dc-btn-save") as HTMLButtonElement).click();
    await Promise.resolve();
    expect(onSaveVocab).toHaveBeenCalledWith(
      expect.objectContaining({
        lemma: "müde",
        en: "tired",
        vi: "mệt mỏi",
      }),
      expect.anything(),
    );

    overlay.destroy();
  });

  it("ignores stale async onLookupWord response after switching to another word", async () => {
    let resolveFirst!: (val: unknown) => void;
    let resolveSecond!: (val: unknown) => void;
    const onLookupWord = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirst = resolve;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveSecond = resolve;
          }),
      );

    const overlay = new SubtitleOverlay(parent, {
      onTokenInspect: vi.fn(),
      onInspectorClose: vi.fn(),
      onSpeak: vi.fn().mockResolvedValue(undefined),
      onSaveVocab: vi.fn().mockResolvedValue({ already_saved: false }),
      onLookupWord: onLookupWord as never,
      onToggleEnabled: vi.fn(),
    });
    const root = (parent.firstElementChild as HTMLElement).shadowRoot!;

    overlay.renderCue(
      makeCue({
        text_de: "schnell müde",
        tokens: [
          {
            text: "schnell",
            is_noun: false,
            lemma: "schnell",
            article: null,
            plural: null,
            omitted_article: false,
            grammar_role: null,
            en: null,
            vi: null,
          },
          {
            text: "müde",
            is_noun: false,
            lemma: "müde",
            article: null,
            plural: null,
            omitted_article: false,
            grammar_role: null,
            en: null,
            vi: null,
          },
        ],
      }),
    );

    const buttons = root.querySelectorAll("button.dc-token-word");
    (buttons[0] as HTMLButtonElement).click();
    (buttons[1] as HTMLButtonElement).click();

    resolveSecond({
      word: "müde",
      lemma: "müde",
      pos: "adjective",
      article: "",
      plural: "",
      en: "tired",
      vi: "mệt mỏi",
      note_en: "",
      note_vi: "",
      source: "gemini",
    });
    await Promise.resolve();
    await Promise.resolve();

    resolveFirst({
      word: "schnell",
      lemma: "schnell",
      pos: "adjective",
      article: "",
      plural: "",
      en: "STALE_FAST",
      vi: "STALE_NHANH",
      note_en: "",
      note_vi: "",
      source: "gemini",
    });
    await Promise.resolve();
    await Promise.resolve();

    const popText = root.querySelector(".dc-popover")?.textContent ?? "";
    expect(popText).toContain("tired");
    expect(popText).not.toContain("STALE_FAST");

    overlay.destroy();
  });

  it("locks docked cue-body heights with CSS variables and adds dc-token-punct to punctuation tokens", () => {
    const overlay = new SubtitleOverlay(parent, {
      onTokenInspect: vi.fn(),
      onInspectorClose: vi.fn(),
      onSpeak: vi.fn().mockResolvedValue(undefined),
      onSaveVocab: vi.fn().mockResolvedValue({ already_saved: false }),
      onToggleEnabled: vi.fn(),
    });
    const root = (parent.firstElementChild as HTMLElement).shadowRoot!;
    const css = root.querySelector("style")?.textContent ?? "";

    expect(css).toContain("--dc-cue-height-below: 144px;");
    expect(css).toContain("--dc-cue-height-side: 220px;");
    expect(css).toContain("--dc-cue-height-below: 120px;");
    expect(css).toContain("--dc-cue-height-side: 185px;");
    expect(css).toContain("--dc-cue-height-below: 172px;");
    expect(css).toContain("--dc-cue-height-side: 260px;");
    expect(css).toContain("--dc-cue-height-below: 200px;");
    expect(css).toContain("--dc-cue-height-side: 300px;");
    expect(css).toContain("height: var(--dc-cue-height-below);");
    expect(css).toContain("max-height: var(--dc-cue-height-below);");
    expect(css).toContain("height: var(--dc-cue-height-side);");
    expect(css).toContain("max-height: var(--dc-cue-height-side);");
    expect(css).toContain("overflow-y: auto;");
    expect(css).toContain("justify-content: flex-start;");
    expect(css).toContain(".dc-token-punct");

    overlay.renderCue(
      makeCue({
        text_de: "ganz egal ,",
        tokens: [
          {
            text: "ganz",
            is_noun: false,
            lemma: "ganz",
            article: null,
            plural: null,
            omitted_article: false,
            grammar_role: null,
            en: null,
            vi: null,
          },
          {
            text: "egal",
            is_noun: false,
            lemma: "egal",
            article: null,
            plural: null,
            omitted_article: false,
            grammar_role: null,
            en: null,
            vi: null,
          },
          {
            text: ",",
            is_noun: false,
            lemma: null,
            article: null,
            plural: null,
            omitted_article: false,
            grammar_role: null,
            en: null,
            vi: null,
          },
        ],
      }),
    );

    const punct = root.querySelector(".dc-token-punct");
    expect(punct).not.toBeNull();
    expect(punct?.textContent).toBe(",");

    overlay.destroy();
  });

  it("renders No-Captions Active Study Mode with Listen, Test Me inline quiz, Save, and Next Card", async () => {
    const onSpeak = vi.fn().mockResolvedValue(undefined);
    const onSaveStudyCard = vi.fn().mockResolvedValue({ already_saved: false });
    const onNextStudyCard = vi.fn();

    const overlay = new SubtitleOverlay(parent, {
      onTokenInspect: vi.fn(),
      onInspectorClose: vi.fn(),
      onSpeak,
      onSaveVocab: vi.fn().mockResolvedValue({ already_saved: false }),
      onToggleEnabled: vi.fn(),
      onSaveStudyCard,
      onNextStudyCard,
    });
    const root = (parent.firstElementChild as HTMLElement).shadowRoot!;

    overlay.setStudyMode({
      id: "study-1",
      lemma: "Termin",
      article: "der",
      plural: "die Termine",
      en: "appointment",
      vi: "lịch hẹn",
      example_de: "Ich habe morgen einen Termin.",
      example_en: "I have an appointment tomorrow.",
      example_vi: "Ngày mai tôi có lịch hẹn.",
      prompt: 'What does "der Termin" mean?',
      options: ["appointment", "key", "bill", "work"],
      correct_answer: "appointment",
    });

    expect(root.textContent).toContain(
      "No captions on this video — Daily German Micro-Card",
    );
    expect(root.textContent).toContain("Termin");
    expect(root.textContent).toContain("lịch hẹn");

    (root.querySelector(".dc-study-listen") as HTMLButtonElement).click();
    expect(onSpeak).toHaveBeenCalledWith("der Termin", 1.0);

    // Toggle inline Test Me 4-option check
    (root.querySelector(".dc-study-test") as HTMLButtonElement).click();
    const opts = Array.from(
      root.querySelectorAll(".dc-study-option"),
    ) as HTMLButtonElement[];
    expect(opts).toHaveLength(4);

    // Wrong option shows feedback
    const wrongBtn = opts.find((b) => b.textContent === "bill")!;
    wrongBtn.click();
    expect(root.querySelector(".dc-study-feedback")?.textContent).toContain(
      "Try again",
    );

    // Right option confirms answer
    const rightBtn = opts.find((b) => b.textContent === "appointment")!;
    rightBtn.click();
    expect(root.querySelector(".dc-study-feedback")?.textContent).toContain(
      "Correct",
    );

    (root.querySelector(".dc-study-save") as HTMLButtonElement).click();
    await Promise.resolve();
    expect(onSaveStudyCard).toHaveBeenCalledTimes(1);

    (root.querySelector(".dc-study-next") as HTMLButtonElement).click();
    expect(onNextStudyCard).toHaveBeenCalledTimes(1);

    overlay.destroy();
  });

  it("hides tested fields and renders prompt + prompt_de above options when Test Me is open (#4)", () => {
    const overlay = new SubtitleOverlay(parent, {
      onTokenInspect: vi.fn(),
      onInspectorClose: vi.fn(),
      onSpeak: vi.fn().mockResolvedValue(undefined),
      onSaveVocab: vi.fn().mockResolvedValue({ already_saved: false }),
      onToggleEnabled: vi.fn(),
    });
    const root = (parent.firstElementChild as HTMLElement).shadowRoot!;

    // meaning_mc (and offline cards without prompt_type): hide en/vi while quiz open
    overlay.setStudyMode({
      id: "study-meaning",
      lemma: "Termin",
      article: "der",
      plural: "die Termine",
      en: "appointment",
      vi: "lịch hẹn",
      example_de: "Ich habe morgen einen Termin.",
      example_en: "I have an appointment tomorrow.",
      example_vi: "Ngày mai tôi có lịch hẹn.",
      prompt: 'What does "der Termin" mean?',
      options: ["appointment", "key", "bill", "work"],
      correct_answer: "appointment",
    });

    (root.querySelector(".dc-study-test") as HTMLButtonElement).click();
    expect(root.querySelector(".dc-study-meanings")).toBeNull();
    expect(root.querySelector(".dc-study-quiz")?.textContent).toContain(
      'What does "der Termin" mean?',
    );

    // chunk_mc: hide lemma/article/example_de and show prompt + prompt_de until answered
    overlay.setStudyMode({
      id: "study-chunk",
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
    });
    (root.querySelector(".dc-study-test") as HTMLButtonElement).click();
    expect(root.querySelector(".dc-study-lemma")).toBeNull();
    expect(root.querySelector(".dc-study-card > .dc-study-example")).toBeNull();
    expect(root.querySelector(".dc-study-quiz")?.textContent).toContain(
      "Wir treffen uns vor dem ___.",
    );

    // Answering chunk_mc reveals lemma + full example
    const opts = Array.from(
      root.querySelectorAll(".dc-study-option"),
    ) as HTMLButtonElement[];
    opts.find((b) => b.textContent === "Bahnhof")!.click();
    expect(root.querySelector(".dc-study-lemma")?.textContent).toBe("Bahnhof");
    expect(
      root.querySelector(".dc-study-card > .dc-study-example")?.textContent,
    ).toBe("Wir treffen uns vor dem Bahnhof.");

    // article_mc: hide article badge and listen button until answered
    overlay.setStudyMode({
      id: "study-art",
      prompt_type: "article_mc",
      lemma: "Kasse",
      article: "die",
      plural: "die Kassen",
      en: "checkout",
      vi: "quầy thanh toán",
      example_de: "Wo ist die Kasse?",
      example_en: "Where is the checkout?",
      example_vi: "Quầy thanh toán ở đâu?",
      prompt: "Which definite article goes with 'Kasse' (checkout)?",
      prompt_de: "___ Kasse",
      options: ["der", "die", "das", "den"],
      correct_answer: "die",
    });
    (root.querySelector(".dc-study-test") as HTMLButtonElement).click();
    expect(root.querySelector(".dc-popover-art")).toBeNull();
    expect(root.querySelector(".dc-study-listen")).toBeNull();
    expect(root.querySelector(".dc-study-quiz")?.textContent).toContain(
      "___ Kasse",
    );

    overlay.destroy();
  });
});
