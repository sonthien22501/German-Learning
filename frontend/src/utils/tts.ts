import { getTtsUrl } from "../api/client";

export type TtsLang = "de" | "vi";

export interface TtsPlaybackCallbacks {
  onEnd?: () => void;
  onError?: (message: string) => void;
}

let activeAudioEl: HTMLAudioElement | null = null;
let activeCallbacks: TtsPlaybackCallbacks | null = null;
let playbackToken = 0;

function stopActiveAudio(): void {
  const prevCallbacks = activeCallbacks;
  activeCallbacks = null;
  if (activeAudioEl) {
    try {
      activeAudioEl.onended = null;
      activeAudioEl.onerror = null;
      activeAudioEl.pause();
    } catch {
      // ignore pause error in tests/headless
    }
    activeAudioEl = null;
  }
  prevCallbacks?.onEnd?.();
}

function speakWithBrowserFallback(
  text: string,
  rate: number,
  lang: TtsLang,
  token: number,
  callbacks?: TtsPlaybackCallbacks,
): void {
  const synth =
    typeof globalThis !== "undefined" ? globalThis.speechSynthesis : undefined;
  const UtteranceCtor =
    typeof globalThis !== "undefined"
      ? globalThis.SpeechSynthesisUtterance
      : undefined;

  const langLabel = lang === "vi" ? "Vietnamese" : "German";
  const bcp47 = lang === "vi" ? "vi-VN" : "de-DE";

  if (!synth || typeof synth.speak !== "function" || !UtteranceCtor) {
    if (token !== playbackToken) return;
    activeCallbacks = null;
    callbacks?.onError?.(
      `${langLabel} audio is unavailable because the backend and browser speech synthesis are offline.`,
    );
    callbacks?.onEnd?.();
    return;
  }

  try {
    const utterance = new UtteranceCtor(text);
    utterance.lang = bcp47;
    utterance.rate = Math.min(2.0, Math.max(0.5, rate));
    const voices =
      typeof synth.getVoices === "function" ? synth.getVoices() : [];
    const matchedVoice = voices.find((v) =>
      v.lang.toLowerCase().startsWith(lang),
    );
    if (matchedVoice) {
      utterance.voice = matchedVoice;
    }
    utterance.onend = () => {
      if (token !== playbackToken) return;
      activeCallbacks = null;
      callbacks?.onEnd?.();
    };
    utterance.onerror = () => {
      if (token !== playbackToken) return;
      activeCallbacks = null;
      callbacks?.onError?.(
        `Browser speech synthesis failed for ${langLabel} audio.`,
      );
      callbacks?.onEnd?.();
    };
    if (typeof synth.cancel === "function") {
      synth.cancel();
    }
    synth.speak(utterance);
  } catch {
    if (token !== playbackToken) return;
    activeCallbacks = null;
    callbacks?.onError?.(
      `Browser speech synthesis failed for ${langLabel} audio.`,
    );
    callbacks?.onEnd?.();
  }
}

export function playTtsAudio(
  text: string,
  rate = 1.0,
  lang: TtsLang = "de",
  callbacks?: TtsPlaybackCallbacks,
): void {
  const trimmed = text.trim();
  if (!trimmed) {
    callbacks?.onEnd?.();
    return;
  }

  const token = ++playbackToken;
  stopActiveAudio();
  activeCallbacks = callbacks ?? null;

  if (typeof globalThis.Audio === "undefined") {
    speakWithBrowserFallback(trimmed, rate, lang, token, callbacks);
    return;
  }

  let fallbackTriggered = false;
  const triggerFallback = () => {
    if (fallbackTriggered || token !== playbackToken) return;
    fallbackTriggered = true;
    speakWithBrowserFallback(trimmed, rate, lang, token, callbacks);
  };

  try {
    const audio = new globalThis.Audio(getTtsUrl(trimmed, rate, lang));
    activeAudioEl = audio;
    audio.onended = () => {
      if (activeAudioEl === audio) activeAudioEl = null;
      if (!fallbackTriggered && token === playbackToken) {
        activeCallbacks = null;
        callbacks?.onEnd?.();
      }
    };
    audio.onerror = () => {
      if (activeAudioEl === audio) activeAudioEl = null;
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

export function playGermanTts(
  text: string,
  rate = 1.0,
  callbacks?: TtsPlaybackCallbacks,
): void {
  playTtsAudio(text, rate, "de", callbacks);
}

/**
 * Plays German pronunciation first (Anna), then immediately speaks the
 * Vietnamese meaning (Linh) right after German finishes. Cancels cleanly if
 * another rep or audio click starts before the Vietnamese clip begins.
 */
export function playGermanThenVietnameseTts(
  germanText: string,
  vietnameseText?: string | null,
  rate = 1.0,
): void {
  const de = germanText.trim();
  const vi = (vietnameseText ?? "").trim();
  if (!de) return;
  if (!vi) {
    playTtsAudio(de, rate, "de");
    return;
  }

  const seqToken = playbackToken + 1;
  playTtsAudio(de, rate, "de", {
    onEnd: () => {
      if (playbackToken !== seqToken) return;
      playTtsAudio(vi, rate, "vi");
    },
  });
}
