import {
  loadChromeSettings,
  loadLocalStorage,
  saveChromeSettings,
  sendRuntimeMessage,
} from "../chromeBridge";
import { PASS_UNTIL_STORAGE_KEY } from "../distraction/distractionGate";
import {
  DEFAULT_SETTINGS,
  isOverlayFontSize,
  isSubtitlePlacement,
  isValidLocalBackendUrl,
  normalizeBackendUrl,
  type BackgroundRequest,
  type BackgroundResponse,
  type ExtensionSettings,
  type HealthResponse,
} from "../types";

export interface SettingsStorageAdapter {
  load: () => Promise<ExtensionSettings>;
  save: (next: ExtensionSettings) => Promise<void>;
}

const BOOLEAN_FIELDS: Array<[string, keyof ExtensionSettings]> = [
  ["toggle-enabled", "enabled"],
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
  const placementSelect = doc.getElementById(
    "select-placement",
  ) as HTMLSelectElement | null;
  const passStatusEl = doc.getElementById("dc-pass-status");
  const triggerQuizBtn = doc.getElementById(
    "btn-trigger-quiz",
  ) as HTMLButtonElement | null;

  const refreshPassStatus = async () => {
    if (
      !passStatusEl ||
      typeof chrome === "undefined" ||
      !chrome?.storage?.local
    ) {
      return;
    }
    const passUntil = await loadLocalStorage<number>(PASS_UNTIL_STORAGE_KEY, 0);
    if (passUntil > Date.now()) {
      const minsLeft = Math.max(
        1,
        Math.ceil((passUntil - Date.now()) / 60_000),
      );
      passStatusEl.textContent = `Break pass active · ${minsLeft}m left`;
      passStatusEl.hidden = false;
    } else {
      passStatusEl.hidden = true;
    }
  };

  const showQuizTabError = () => {
    if (!passStatusEl) return;
    passStatusEl.textContent =
      "Open any regular website or YouTube tab to run a quick quiz.";
    passStatusEl.hidden = false;
  };

  triggerQuizBtn?.addEventListener("click", () => {
    try {
      if (typeof chrome !== "undefined" && chrome?.tabs?.query) {
        chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
          const tabId = tabs?.[0]?.id;
          if (typeof tabId !== "number") {
            showQuizTabError();
            return;
          }
          try {
            chrome.tabs.sendMessage(tabId, { type: "DC_TRIGGER_QUIZ" }, () => {
              if (chrome.runtime?.lastError) {
                showQuizTabError();
              }
            });
          } catch {
            showQuizTabError();
          }
        });
      } else {
        showQuizTabError();
      }
    } catch {
      showQuizTabError();
    }
  });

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
    fontSelect.value = isOverlayFontSize(settings.fontSize)
      ? settings.fontSize
      : "md";
    fontSelect.addEventListener("change", () => {
      const value = fontSelect.value;
      if (isOverlayFontSize(value)) {
        settings = { ...settings, fontSize: value };
        void storage.save(settings);
      }
    });
  }

  if (placementSelect) {
    placementSelect.value = isSubtitlePlacement(settings.placement)
      ? settings.placement
      : "below";
    placementSelect.addEventListener("change", () => {
      const value = placementSelect.value;
      if (isSubtitlePlacement(value)) {
        settings = { ...settings, placement: value };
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

  await refreshPassStatus();
  await refreshHealth();
}

const chromeStorageAdapter: SettingsStorageAdapter = {
  load: loadChromeSettings,
  save: saveChromeSettings,
};

if (
  typeof chrome !== "undefined" &&
  chrome?.storage?.sync &&
  typeof chrome?.runtime?.sendMessage === "function"
) {
  document.addEventListener("DOMContentLoaded", () => {
    void initPopup(document, chromeStorageAdapter, sendRuntimeMessage);
  });
}
