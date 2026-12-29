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
    try {
      chrome.runtime.sendMessage(
        msg,
        (response: BackgroundResponse | undefined) => {
          try {
            if (chrome.runtime.lastError || !response) {
              const errMsg = chrome.runtime.lastError?.message ?? "No response";
              resolve({
                ok: false,
                offline: true,
                error: errMsg.includes("Extension context invalidated")
                  ? "Extension reloaded"
                  : errMsg,
              });
              return;
            }
            resolve(response);
          } catch {
            resolve({
              ok: false,
              offline: true,
              error: "Extension reloaded",
            });
          }
        },
      );
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err);
      resolve({
        ok: false,
        offline: true,
        error: raw.includes("Extension context invalidated")
          ? "Extension reloaded"
          : raw,
      });
    }
  });
}

export function loadChromeSettings(): Promise<ExtensionSettings> {
  return new Promise((resolve) => {
    try {
      chrome.storage.sync.get(STORAGE_KEY, (data) => {
        try {
          if (chrome.runtime?.lastError) {
            resolve({ ...DEFAULT_SETTINGS });
            return;
          }
          const saved = data?.[STORAGE_KEY] as
            Partial<ExtensionSettings> | undefined;
          resolve(mergeSettings(saved));
        } catch {
          resolve({ ...DEFAULT_SETTINGS });
        }
      });
    } catch {
      resolve({ ...DEFAULT_SETTINGS });
    }
  });
}

export function saveChromeSettings(next: ExtensionSettings): Promise<void> {
  return new Promise((resolve) => {
    try {
      chrome.storage.sync.set({ [STORAGE_KEY]: next }, () => resolve());
    } catch {
      resolve();
    }
  });
}

export function loadLocalStorage<T>(key: string, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    try {
      chrome.storage.local.get(key, (data) => {
        try {
          if (chrome.runtime?.lastError || !data || !(key in data)) {
            resolve(fallback);
            return;
          }
          resolve(data[key] as T);
        } catch {
          resolve(fallback);
        }
      });
    } catch {
      resolve(fallback);
    }
  });
}

export function saveLocalStorage<T>(key: string, value: T): Promise<void> {
  return new Promise((resolve) => {
    try {
      chrome.storage.local.set({ [key]: value }, () => resolve());
    } catch {
      resolve();
    }
  });
}

export function subscribeChromeSettings(
  onChange: (next: ExtensionSettings) => void,
): void {
  try {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== "sync" || !changes[STORAGE_KEY]) return;
      const updated = changes[STORAGE_KEY].newValue as
        Partial<ExtensionSettings> | undefined;
      onChange(mergeSettings(updated));
    });
  } catch {
    // Ignore invalidated context on listener attach
  }
}
