import {
  DEFAULT_SETTINGS,
  type BackgroundRequest,
  type BackgroundResponse,
  type ExtensionSettings,
} from "../types";
import { YouTubeSubtitleController } from "./youtubeController";

const STORAGE_KEY = "dc_settings";

function sendToBackground(msg: BackgroundRequest): Promise<BackgroundResponse> {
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

function loadSettings(): Promise<ExtensionSettings> {
  return new Promise((resolve) => {
    chrome.storage.sync.get(STORAGE_KEY, (data) => {
      const saved = data[STORAGE_KEY] as Partial<ExtensionSettings> | undefined;
      resolve({ ...DEFAULT_SETTINGS, ...(saved ?? {}) });
    });
  });
}

function saveSettings(next: ExtensionSettings): void {
  chrome.storage.sync.set({ [STORAGE_KEY]: next });
}

void loadSettings().then((initialSettings) => {
  const controller = new YouTubeSubtitleController({
    doc: document,
    win: window,
    initialSettings,
    onSettingsChange: saveSettings,
    sendMessage: sendToBackground,
  });
  controller.start();

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "sync" || !changes[STORAGE_KEY]) return;
    const updated = changes[STORAGE_KEY].newValue as
      Partial<ExtensionSettings> | undefined;
    controller.applySettings({ ...DEFAULT_SETTINGS, ...(updated ?? {}) });
  });
});
