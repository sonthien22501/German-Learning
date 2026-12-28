import { getTtsUrl } from "../api/client";

export interface TtsPlaybackCallbacks {
  onEnd?: () => void;
  onError?: (message: string) => void;
}

function speakWithBrowserFallback(
  text: string,
  rate: number,
  callbacks?: TtsPlaybackCallbacks,
): void {
  const synth =
    typeof globalThis !== "undefined" ? globalThis.speechSynthesis : undefined;
  const UtteranceCtor =
    typeof globalThis !== "undefined"
      ? globalThis.SpeechSynthesisUtterance
      : undefined;

  if (!synth || typeof synth.speak !== "function" || !UtteranceCtor) {
    callbacks?.onError?.(
      "German audio is unavailable because the backend and browser speech synthesis are offline.",
    );
    callbacks?.onEnd?.();
    return;
  }

  try {
    const utterance = new UtteranceCtor(text);
    utterance.lang = "de-DE";
    utterance.rate = Math.min(2.0, Math.max(0.5, rate));
    const voices =
      typeof synth.getVoices === "function" ? synth.getVoices() : [];
    const germanVoice = voices.find((v) =>
      v.lang.toLowerCase().startsWith("de"),
    );
    if (germanVoice) {
      utterance.voice = germanVoice;
    }
    utterance.onend = () => {
      callbacks?.onEnd?.();
    };
    utterance.onerror = () => {
      callbacks?.onError?.("Browser speech synthesis failed for German audio.");
      callbacks?.onEnd?.();
    };
    if (typeof synth.cancel === "function") {
      synth.cancel();
    }
    synth.speak(utterance);
  } catch {
    callbacks?.onError?.("Browser speech synthesis failed for German audio.");
    callbacks?.onEnd?.();
  }
}

export function playGermanTts(
  text: string,
  rate = 1.0,
  callbacks?: TtsPlaybackCallbacks,
): void {
  const trimmed = text.trim();
  if (!trimmed) {
    callbacks?.onEnd?.();
    return;
  }

  if (typeof globalThis.Audio === "undefined") {
    speakWithBrowserFallback(trimmed, rate, callbacks);
    return;
  }

  let fallbackTriggered = false;
  const triggerFallback = () => {
    if (fallbackTriggered) return;
    fallbackTriggered = true;
    speakWithBrowserFallback(trimmed, rate, callbacks);
  };

  try {
    const audio = new globalThis.Audio(getTtsUrl(trimmed, rate));
    audio.onended = () => {
      if (!fallbackTriggered) {
        callbacks?.onEnd?.();
      }
    };
    audio.onerror = () => {
      triggerFallback();
    };
    const playPromise = audio.play();
    if (playPromise && typeof playPromise.catch === "function") {
      void playPromise.catch(() => {
        triggerFallback();
      });
    }
  } catch {
    triggerFallback();
  }
}
