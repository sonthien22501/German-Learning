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
    expect(onSpeak).toHaveBeenCalledWith("das Buch");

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
});
