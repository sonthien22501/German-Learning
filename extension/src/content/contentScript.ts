import {
  loadChromeSettings,
  saveChromeSettings,
  sendRuntimeMessage,
  subscribeChromeSettings,
} from "../chromeBridge";
import { YouTubeSubtitleController } from "./youtubeController";

void loadChromeSettings().then((initialSettings) => {
  const controller = new YouTubeSubtitleController({
    doc: document,
    win: window,
    initialSettings,
    onSettingsChange: (next) => {
      void saveChromeSettings(next);
    },
    sendMessage: sendRuntimeMessage,
  });
  controller.start();

  subscribeChromeSettings((updated) => {
    controller.applySettings(updated);
  });
});
