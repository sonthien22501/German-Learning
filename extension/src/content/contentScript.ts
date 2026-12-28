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
import { YouTubeSubtitleController } from "./youtubeController";

function isYouTubeHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return host === "youtube.com" || host.endsWith(".youtube.com");
}

function isLocalStudioHost(hostname: string, port: string): boolean {
  const host = hostname.toLowerCase();
  return (host === "127.0.0.1" || host === "localhost") && port === "8765";
}

if (!isLocalStudioHost(window.location.hostname, window.location.port)) {
  void loadChromeSettings().then((initialSettings) => {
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
