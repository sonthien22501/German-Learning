import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadChromeSettings } from "../src/chromeBridge";
import { isLocalStudioHost } from "../src/content/contentScript";
import { initPopup } from "../src/popup/popup";
import { DEFAULT_SETTINGS, type ExtensionSettings } from "../src/types";

const popupHtml = readFileSync(
  resolve(__dirname, "../src/popup/popup.html"),
  "utf-8",
);

function mountPopup() {
  const parser = new DOMParser();
  const parsed = parser.parseFromString(popupHtml, "text/html");
  document.body.innerHTML = parsed.body.innerHTML;
}

describe("popup UI", () => {
  beforeEach(() => {
    mountPopup();
  });

  it("contains no inline script tags (strict MV3 CSP)", () => {
    const parser = new DOMParser();
    const parsed = parser.parseFromString(popupHtml, "text/html");
    const scripts = Array.from(parsed.querySelectorAll("script"));
    for (const s of scripts) {
      expect(s.getAttribute("src")).toBeTruthy();
      expect(s.textContent?.trim()).toBe("");
    }
  });

  it("renders Connected + Gemini status when Local Brain health succeeds", async () => {
    let saved: ExtensionSettings = { ...DEFAULT_SETTINGS };
    const storage = {
      load: vi.fn().mockResolvedValue(saved),
      save: vi.fn().mockImplementation(async (next: ExtensionSettings) => {
        saved = next;
      }),
    };
    const sendMessage = vi.fn().mockResolvedValue({
      ok: true,
      data: {
        status: "ok",
        stages: 8,
        gemini_enabled: true,
        whisper_enabled: false,
      },
    });

    await initPopup(document, storage, sendMessage);
    const status = document.getElementById("dc-status");
    expect(status?.textContent).toContain("Connected");
    expect(status?.textContent).toContain("Gemini On");
  });

  it("renders Local Brain Offline when health check fails", async () => {
    const storage = {
      load: vi.fn().mockResolvedValue({ ...DEFAULT_SETTINGS }),
      save: vi.fn().mockResolvedValue(undefined),
    };
    const sendMessage = vi.fn().mockResolvedValue({
      ok: false,
      offline: true,
      error: "Connection refused",
    });

    await initPopup(document, storage, sendMessage);
    const status = document.getElementById("dc-status");
    expect(status?.textContent).toContain("Local Brain Offline");
  });

  it("persists all toggle and font size changes via storage adapter", async () => {
    const storage = {
      load: vi.fn().mockResolvedValue({ ...DEFAULT_SETTINGS }),
      save: vi.fn().mockResolvedValue(undefined),
    };
    const sendMessage = vi.fn().mockResolvedValue({
      ok: false,
      offline: true,
      error: "offline",
    });

    await initPopup(document, storage, sendMessage);

    const toggleIds: Array<[string, keyof ExtensionSettings]> = [
      ["toggle-showDE", "showDE"],
      ["toggle-showVI", "showVI"],
      ["toggle-showEN", "showEN"],
      ["toggle-showAllArticles", "showAllArticles"],
      ["toggle-showGrammarHighlights", "showGrammarHighlights"],
      ["toggle-autoPauseOnLookup", "autoPauseOnLookup"],
      ["toggle-hideNativeCaptions", "hideNativeCaptions"],
      ["toggle-distractionGateEnabled", "distractionGateEnabled"],
      ["toggle-readingImmersionEnabled", "readingImmersionEnabled"],
    ];

    for (const [id, key] of toggleIds) {
      const input = document.getElementById(id) as HTMLInputElement;
      const before = input.checked;
      input.checked = !before;
      input.dispatchEvent(new Event("change"));
      expect(storage.save).toHaveBeenLastCalledWith(
        expect.objectContaining({ [key]: !before }),
      );
    }

    const fontSize = document.getElementById(
      "select-fontSize",
    ) as HTMLSelectElement;
    fontSize.value = "lg";
    fontSize.dispatchEvent(new Event("change"));
    expect(storage.save).toHaveBeenLastCalledWith(
      expect.objectContaining({ fontSize: "lg" }),
    );

    fontSize.value = "xl";
    fontSize.dispatchEvent(new Event("change"));
    expect(storage.save).toHaveBeenLastCalledWith(
      expect.objectContaining({ fontSize: "xl" }),
    );
  });

  it("initializes select-placement to below and persists side/overlay changes", async () => {
    const storage = {
      load: vi.fn().mockResolvedValue({ ...DEFAULT_SETTINGS }),
      save: vi.fn().mockResolvedValue(undefined),
    };
    const sendMessage = vi.fn().mockResolvedValue({
      ok: false,
      offline: true,
      error: "offline",
    });

    await initPopup(document, storage, sendMessage);

    const placement = document.getElementById(
      "select-placement",
    ) as HTMLSelectElement;
    expect(placement).not.toBeNull();
    expect(placement.value).toBe("below");

    placement.value = "side";
    placement.dispatchEvent(new Event("change"));
    expect(storage.save).toHaveBeenLastCalledWith(
      expect.objectContaining({ placement: "side" }),
    );

    placement.value = "overlay";
    placement.dispatchEvent(new Event("change"));
    expect(storage.save).toHaveBeenLastCalledWith(
      expect.objectContaining({ placement: "overlay" }),
    );

    expect(document.querySelector(".hint")?.textContent).toContain(
      "Alt+P position",
    );
  });

  it("rejects non-localhost backendUrl with inline error and does not save it", async () => {
    const storage = {
      load: vi.fn().mockResolvedValue({ ...DEFAULT_SETTINGS }),
      save: vi.fn().mockResolvedValue(undefined),
    };
    const sendMessage = vi.fn().mockResolvedValue({
      ok: true,
      data: {
        status: "ok",
        stages: 8,
        gemini_enabled: false,
        whisper_enabled: false,
      },
    });

    await initPopup(document, storage, sendMessage);

    const input = document.getElementById(
      "input-backendUrl",
    ) as HTMLInputElement;
    const saveBtn = document.getElementById(
      "btn-save-url",
    ) as HTMLButtonElement;
    const err = document.getElementById("dc-url-error");

    input.value = "https://evil.example";
    saveBtn.click();

    expect(storage.save).not.toHaveBeenCalled();
    expect(err?.hidden).toBe(false);
    expect(err?.textContent).toContain("localhost");
  });

  it("falls back to below placement and md fontSize when saved chrome settings omit or corrupt them", async () => {
    const getMock = vi
      .fn()
      .mockImplementationOnce(
        (_key: string, cb: (data: Record<string, unknown>) => void) =>
          cb({ dc_settings: { enabled: true } }),
      )
      .mockImplementationOnce(
        (_key: string, cb: (data: Record<string, unknown>) => void) =>
          cb({
            dc_settings: {
              enabled: true,
              placement: "bogus",
              fontSize: "huge",
            },
          }),
      );
    vi.stubGlobal("chrome", { storage: { sync: { get: getMock } } });
    try {
      const missing = await loadChromeSettings();
      expect(missing.placement).toBe("below");
      expect(missing.fontSize).toBe("md");
      const invalid = await loadChromeSettings();
      expect(invalid.placement).toBe("below");
      expect(invalid.fontSize).toBe("md");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("shows inline status note when triggering manual quiz on a restricted tab (#17)", async () => {
    vi.stubGlobal("chrome", {
      runtime: { lastError: { message: "Could not establish connection." } },
      tabs: {
        query: (_q: unknown, cb: (tabs: Array<{ id?: number }>) => void) =>
          cb([{ id: 7 }]),
        sendMessage: (_id: number, _msg: unknown, cb: () => void) => cb(),
      },
    });
    try {
      const storage = {
        load: vi.fn().mockResolvedValue({ ...DEFAULT_SETTINGS }),
        save: vi.fn().mockResolvedValue(undefined),
      };
      await initPopup(
        document,
        storage,
        vi.fn().mockResolvedValue({ ok: false, error: "off" }),
      );
      (
        document.getElementById("btn-trigger-quiz") as HTMLButtonElement
      ).click();
      const note = document.getElementById("dc-pass-status");
      expect(note?.hidden).toBe(false);
      expect(note?.textContent).toContain(
        "Open any regular website or YouTube tab",
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("matches configured backendUrl port in isLocalStudioHost (#17)", () => {
    expect(isLocalStudioHost("127.0.0.1", "8765")).toBe(true);
    expect(
      isLocalStudioHost("localhost", "9012", "http://127.0.0.1:9012"),
    ).toBe(true);
    expect(
      isLocalStudioHost("127.0.0.1", "3000", "http://127.0.0.1:9012"),
    ).toBe(false);
    expect(
      isLocalStudioHost("example.com", "9012", "http://127.0.0.1:9012"),
    ).toBe(false);
  });
});
