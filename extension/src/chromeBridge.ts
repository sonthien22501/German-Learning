import {
  DEFAULT_SETTINGS,
  isOverlayFontSize,
  isSubtitlePlacement,
  type BackgroundRequest,
  type BackgroundResponse,
  type ExtensionSettings,
} from "./types";

export const STORAGE_KEY = "dc_settings";

function mergeSettings(
  saved: Partial<ExtensionSettings> | undefined,
): ExtensionSettings {
  const merged = { ...DEFAULT_SETTINGS, ...(saved ?? {}) };
  merged.placement = isSubtitlePlacement(saved?.placement)
    ? saved.placement
    : "below";
  merged.fontSize = isOverlayFontSize(saved?.fontSize) ? saved.fontSize : "md";
  return merged;
}

export function sendRuntimeMessage(
  msg: BackgroundRequest,
): Promise<BackgroundResponse> {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(
      msg,
      (response: BackgroundResponse | undefined) => {
        if (chrome.runtime.lastError || !response) {
          resolve({
            ok: false,
            offline: true,
            error: chrome.runtime.lastError?.message ?? "No response",
          });
          return;
        }
        resolve(response);
      },
    );
  });
}

export function loadChromeSettings(): Promise<ExtensionSettings> {
  return new Promise((resolve) => {
    chrome.storage.sync.get(STORAGE_KEY, (data) => {
      const saved = data[STORAGE_KEY] as Partial<ExtensionSettings> | undefined;
      resolve(mergeSettings(saved));
    });
  });
}

export function saveChromeSettings(next: ExtensionSettings): Promise<void> {
  return new Promise((resolve) => {
    chrome.storage.sync.set({ [STORAGE_KEY]: next }, () => resolve());
  });
}

export function subscribeChromeSettings(
  onChange: (next: ExtensionSettings) => void,
): void {
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "sync" || !changes[STORAGE_KEY]) return;
    const updated = changes[STORAGE_KEY].newValue as
      Partial<ExtensionSettings> | undefined;
    onChange(mergeSettings(updated));
  });
}
