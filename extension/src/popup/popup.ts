import {
  DEFAULT_SETTINGS,
  isValidLocalBackendUrl,
  normalizeBackendUrl,
  type BackgroundRequest,
  type BackgroundResponse,
  type ExtensionSettings,
  type HealthResponse,
  type OverlayFontSize,
} from "../types";

export interface SettingsStorageAdapter {
  load: () => Promise<ExtensionSettings>;
  save: (next: ExtensionSettings) => Promise<void>;
}

const STORAGE_KEY = "dc_settings";

const BOOLEAN_FIELDS: Array<[string, keyof ExtensionSettings]> = [
  ["toggle-enabled", "enabled"],
  ["toggle-showDE", "showDE"],
  ["toggle-showVI", "showVI"],
  ["toggle-showEN", "showEN"],
  ["toggle-showAllArticles", "showAllArticles"],
  ["toggle-showGrammarHighlights", "showGrammarHighlights"],
  ["toggle-autoPauseOnLookup", "autoPauseOnLookup"],
  ["toggle-hideNativeCaptions", "hideNativeCaptions"],
];

function setStatus(el: HTMLElement | null, res: BackgroundResponse): void {
  if (!el) return;
  el.classList.remove("is-ok", "is-offline");
  if (res.ok) {
    const health = res.data as HealthResponse;
    const geminiLabel = health.gemini_enabled ? "Gemini On" : "Gemini Offline";
    el.textContent = `Connected · ${geminiLabel}`;
    el.classList.add("is-ok");
  } else {
    el.textContent = "Local Brain Offline";
    el.classList.add("is-offline");
  }
}

export async function initPopup(
  doc: Document,
  storage: SettingsStorageAdapter,
  sendMessage: (msg: BackgroundRequest) => Promise<BackgroundResponse>,
): Promise<void> {
  let settings: ExtensionSettings = {
    ...DEFAULT_SETTINGS,
    ...(await storage.load()),
  };

  const statusEl = doc.getElementById("dc-status");
  const studioLink = doc.getElementById(
    "link-studio",
  ) as HTMLAnchorElement | null;
  const urlInput = doc.getElementById(
    "input-backendUrl",
  ) as HTMLInputElement | null;
  const saveUrlBtn = doc.getElementById(
    "btn-save-url",
  ) as HTMLButtonElement | null;
  const urlError = doc.getElementById("dc-url-error");
  const fontSelect = doc.getElementById(
    "select-fontSize",
  ) as HTMLSelectElement | null;

  const syncStudioLink = () => {
    if (studioLink && isValidLocalBackendUrl(settings.backendUrl)) {
      studioLink.href = normalizeBackendUrl(settings.backendUrl);
    }
  };

  const refreshHealth = async () => {
    const res = await sendMessage({
      type: "HEALTH_CHECK",
      backendUrl: settings.backendUrl,
    });
    setStatus(statusEl, res);
  };

  for (const [id, key] of BOOLEAN_FIELDS) {
    const input = doc.getElementById(id) as HTMLInputElement | null;
    if (!input) continue;
    input.checked = Boolean(settings[key]);
    input.addEventListener("change", () => {
      settings = { ...settings, [key]: input.checked };
      void storage.save(settings);
    });
  }

  if (fontSelect) {
    fontSelect.value = settings.fontSize;
    fontSelect.addEventListener("change", () => {
      const value = fontSelect.value;
      if (value === "sm" || value === "md" || value === "lg") {
        settings = { ...settings, fontSize: value as OverlayFontSize };
        void storage.save(settings);
      }
    });
  }

  if (urlInput) {
    urlInput.value = settings.backendUrl;
  }
  syncStudioLink();

  saveUrlBtn?.addEventListener("click", () => {
    if (!urlInput) return;
    const candidate = urlInput.value.trim();
    if (!isValidLocalBackendUrl(candidate)) {
      if (urlError) {
        urlError.textContent =
          "Only localhost URLs (http://127.0.0.1 or http://localhost) are allowed.";
        urlError.hidden = false;
      }
      return;
    }
    if (urlError) {
      urlError.textContent = "";
      urlError.hidden = true;
    }
    settings = { ...settings, backendUrl: normalizeBackendUrl(candidate) };
    urlInput.value = settings.backendUrl;
    syncStudioLink();
    void storage.save(settings);
    void refreshHealth();
  });

  await refreshHealth();
}

const chromeStorageAdapter: SettingsStorageAdapter = {
  load: () =>
    new Promise((resolve) => {
      chrome.storage.sync.get(STORAGE_KEY, (data) => {
        const saved = data[STORAGE_KEY] as
          Partial<ExtensionSettings> | undefined;
        resolve({ ...DEFAULT_SETTINGS, ...(saved ?? {}) });
      });
    }),
  save: (next) =>
    new Promise((resolve) => {
      chrome.storage.sync.set({ [STORAGE_KEY]: next }, () => resolve());
    }),
};

function chromeSendMessage(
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

if (
  typeof chrome !== "undefined" &&
  chrome?.storage?.sync &&
  typeof chrome?.runtime?.sendMessage === "function"
) {
  document.addEventListener("DOMContentLoaded", () => {
    void initPopup(document, chromeStorageAdapter, chromeSendMessage);
  });
}
