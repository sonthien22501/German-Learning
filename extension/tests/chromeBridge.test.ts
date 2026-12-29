import { afterEach, describe, expect, it, vi } from "vitest";
import {
  loadChromeSettings,
  loadLocalStorage,
  saveChromeSettings,
  saveLocalStorage,
  sendRuntimeMessage,
} from "../src/chromeBridge";
import { DEFAULT_SETTINGS } from "../src/types";

describe("chromeBridge reload safety (#18)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("catches Extension context invalidated in sendRuntimeMessage without rejecting", async () => {
    vi.stubGlobal("chrome", {
      runtime: {
        lastError: undefined,
        sendMessage: vi.fn(() => {
          throw new Error("Extension context invalidated.");
        }),
      },
    });

    const res = await sendRuntimeMessage({ type: "HEALTH_CHECK" });
    expect(res).toEqual({
      ok: false,
      offline: true,
      error: "Extension reloaded",
    });
  });

  it("catches Extension context invalidated in sync and local storage helpers", async () => {
    vi.stubGlobal("chrome", {
      storage: {
        sync: {
          get: vi.fn(() => {
            throw new Error("Extension context invalidated.");
          }),
          set: vi.fn(() => {
            throw new Error("Extension context invalidated.");
          }),
        },
        local: {
          get: vi.fn(() => {
            throw new Error("Extension context invalidated.");
          }),
          set: vi.fn(() => {
            throw new Error("Extension context invalidated.");
          }),
        },
      },
    });

    const settings = await loadChromeSettings();
    expect(settings).toEqual(DEFAULT_SETTINGS);
    await expect(saveChromeSettings(DEFAULT_SETTINGS)).resolves.toBeUndefined();

    const localVal = await loadLocalStorage("dc_pass", 0);
    expect(localVal).toBe(0);
    await expect(saveLocalStorage("dc_pass", 123)).resolves.toBeUndefined();
  });
});
