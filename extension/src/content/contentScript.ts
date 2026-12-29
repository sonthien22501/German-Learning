import {
  loadChromeSettings,
  loadLocalStorage,
  saveChromeSettings,
  saveLocalStorage,
  sendRuntimeMessage,
  subscribeChromeSettings,
} from "../chromeBridge";
import { DistractionGate } from "../distraction/distractionGate";
import { WebReaderController } from "../reader/webReaderController";
import { DEFAULT_SETTINGS } from "../types";
import { YouTubeSubtitleController } from "./youtubeController";

function isYouTubeHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return host === "youtube.com" || host.endsWith(".youtube.com");
}

export function isLocalStudioHost(
  hostname: string,
  port: string,
  backendUrl = DEFAULT_SETTINGS.backendUrl,
): boolean {
  const host = hostname.toLowerCase();
  if (host !== "127.0.0.1" && host !== "localhost") return false;
  const actualPort = port || "80";
  if (actualPort === "8765") return true;
  try {
    const parsed = new URL(backendUrl);
    const targetHost = parsed.hostname.toLowerCase();
    const targetPort =
      parsed.port || (parsed.protocol === "https:" ? "443" : "80");
    return (
      (targetHost === "127.0.0.1" || targetHost === "localhost") &&
      actualPort === targetPort
    );
  } catch {
    return false;
  }
}

if (typeof chrome !== "undefined" && chrome?.storage?.sync) {
  void loadChromeSettings().then((initialSettings) => {
    if (
      isLocalStudioHost(
        window.location.hostname,
        window.location.port,
        initialSettings.backendUrl,
      )
    ) {
      return;
    }

    const distractionGate = new DistractionGate({
      doc: document,
      win: window,
      initialSettings,
      sendMessage: sendRuntimeMessage,
      loadLocal: loadLocalStorage,
      saveLocal: saveLocalStorage,
    });
    distractionGate.start();

    let ytController: YouTubeSubtitleController | null = null;
    let readerController: WebReaderController | null = null;

    if (isYouTubeHost(window.location.hostname)) {
      ytController = new YouTubeSubtitleController({
        doc: document,
        win: window,
        initialSettings,
        onSettingsChange: (next) => {
          void saveChromeSettings(next);
        },
        sendMessage: sendRuntimeMessage,
        onLearningActivity: () => distractionGate.recordLearningActivity(),
      });
      ytController.start();
    } else {
      readerController = new WebReaderController({
        doc: document,
        win: window,
        initialSettings,
        sendMessage: sendRuntimeMessage,
      });
      void readerController.start();
    }

    subscribeChromeSettings((updated) => {
      ytController?.applySettings(updated);
      readerController?.applySettings(updated);
      distractionGate.applySettings(updated);
    });

    try {
      chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
        if (msg && (msg as { type?: string }).type === "DC_TRIGGER_QUIZ") {
          void distractionGate.triggerNow().then(() => {
            sendResponse({ ok: true });
          });
          return true;
        }
        return false;
      });
    } catch {
      // Ignore invalidated context
    }
  });
}
