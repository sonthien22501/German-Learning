import type { BackgroundRequest, BackgroundResponse } from "../types";

export interface SpeakGermanDeps {
  sendMessage: (msg: BackgroundRequest) => Promise<BackgroundResponse>;
  backendUrl?: string;
  playAudioBase64?: (audioBase64: string, mimeType: string) => Promise<void>;
}

export async function defaultPlayAudioBase64(
  audioBase64: string,
  mimeType: string,
): Promise<void> {
  const binary = atob(audioBase64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const audio = new Audio(url);
  let revoked = false;
  const revoke = () => {
    if (revoked) return;
    revoked = true;
    URL.revokeObjectURL(url);
  };
  audio.addEventListener("ended", revoke, { once: true });
  audio.addEventListener("error", revoke, { once: true });
  try {
    await audio.play();
  } catch (err) {
    revoke();
    throw err;
  }
}

export function speakWithBrowserSynthesis(text: string, rate = 1.0): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  const synth =
    typeof globalThis !== "undefined" ? globalThis.speechSynthesis : undefined;
  const UtteranceCtor =
    typeof globalThis !== "undefined"
      ? globalThis.SpeechSynthesisUtterance
      : undefined;
  if (!synth || typeof UtteranceCtor !== "function") {
    return false;
  }
  try {
    const utterance = new UtteranceCtor(trimmed);
    utterance.lang = "de-DE";
    utterance.rate = Math.min(2, Math.max(0.5, rate));
    const voices =
      typeof synth.getVoices === "function" ? synth.getVoices() : [];
    const exactDe = voices.find((v) => v.lang?.toLowerCase() === "de-de");
    const anyDe = voices.find((v) => v.lang?.toLowerCase().startsWith("de"));
    if (exactDe || anyDe) {
      utterance.voice = exactDe ?? anyDe ?? null;
    }
    if (typeof synth.cancel === "function") {
      synth.cancel();
    }
    synth.speak(utterance);
    return true;
  } catch {
    return false;
  }
}

export async function speakGermanWithFallback(
  text: string,
  rate = 1.0,
  deps: SpeakGermanDeps,
): Promise<void> {
  const trimmed = text.trim();
  if (!trimmed) return;
  try {
    const response = await deps.sendMessage({
      type: "SPEAK_TTS",
      backendUrl: deps.backendUrl,
      text: trimmed,
      rate,
    });
    if (response.ok) {
      const data = response.data as { audioBase64: string; mimeType: string };
      const playFn = deps.playAudioBase64 ?? defaultPlayAudioBase64;
      await playFn(data.audioBase64, data.mimeType);
      return;
    }
  } catch {
    // Fall through to browser speechSynthesis
  }
  speakWithBrowserSynthesis(trimmed, rate);
}
