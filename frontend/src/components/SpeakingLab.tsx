import { useEffect, useRef, useState } from "react";
import { Mic, Play, Square, Volume2 } from "lucide-react";
import { ApiError, evaluateSpeaking } from "../api/client";
import { playGermanTts } from "../utils/tts";
import { UmlautBar } from "./UmlautBar";
import type { SpeakingResult, WordPronunciationStatus } from "../types";

interface BrowserSpeechRecognition {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult:
    | ((event: {
        results: ArrayLike<ArrayLike<{ transcript: string }>>;
      }) => void)
    | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionCtor = new () => BrowserSpeechRecognition;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

function getRecordingFilename(blob: Blob): string {
  const mime = (blob.type || "").toLowerCase();
  if (mime.includes("mp4") || mime.includes("m4a") || mime.includes("aac")) {
    return "recording.mp4";
  }
  if (mime.includes("ogg")) {
    return "recording.ogg";
  }
  if (mime.includes("wav")) {
    return "recording.wav";
  }
  return "recording.webm";
}

interface SpeakingLabProps {
  targetText: string;
  onTargetChange?: (value: string) => void;
  editableTarget?: boolean;
  onResult?: (result: SpeakingResult) => void;
}

function wordStatusClass(status: WordPronunciationStatus): string {
  if (status === "exact") return "status-ok";
  if (status === "close") return "status-warn";
  return "status-err";
}

function statusLabel(status: WordPronunciationStatus): string {
  if (status === "exact") return "Exact";
  if (status === "close") return "Close";
  if (status === "wrong") return "Off";
  return "Missed";
}

export function SpeakingLab({
  targetText,
  onTargetChange,
  editableTarget = false,
  onResult,
}: SpeakingLabProps) {
  const [spokenText, setSpokenText] = useState("");
  const [recording, setRecording] = useState(false);
  const [userAudioUrl, setUserAudioUrl] = useState<string | null>(null);
  const [userBlob, setUserBlob] = useState<Blob | null>(null);
  const [evaluating, setEvaluating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<SpeakingResult | null>(null);
  const [nativeRate, setNativeRate] = useState<1.0 | 0.7 | null>(null);
  const [asrUnavailable, setAsrUnavailable] = useState(false);
  const [dictating, setDictating] = useState(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const spokenInputRef = useRef<HTMLInputElement>(null);
  const userAudioUrlRef = useRef<string | null>(null);
  const evalSeqRef = useRef(0);

  const hasBrowserSpeech = getSpeechRecognitionCtor() !== null;

  useEffect(() => {
    userAudioUrlRef.current = userAudioUrl;
  }, [userAudioUrl]);

  useEffect(() => {
    evalSeqRef.current += 1;
    setEvaluating(false);
    if (
      mediaRecorderRef.current &&
      mediaRecorderRef.current.state !== "inactive"
    ) {
      mediaRecorderRef.current.onstop = null;
      mediaRecorderRef.current.ondataavailable = null;
      mediaRecorderRef.current.stop();
    }
    if (recognitionRef.current) {
      recognitionRef.current.stop();
      recognitionRef.current = null;
    }
    if (userAudioUrlRef.current) {
      URL.revokeObjectURL(userAudioUrlRef.current);
      userAudioUrlRef.current = null;
    }
    setUserBlob(null);
    setUserAudioUrl(null);
    setSpokenText("");
    setRecording(false);
    setDictating(false);
    setAsrUnavailable(false);
    setResult(null);
    setError(null);
  }, [targetText]);

  useEffect(() => {
    return () => {
      evalSeqRef.current += 1;
      if (userAudioUrlRef.current) {
        URL.revokeObjectURL(userAudioUrlRef.current);
        userAudioUrlRef.current = null;
      }
      if (
        mediaRecorderRef.current &&
        mediaRecorderRef.current.state !== "inactive"
      ) {
        mediaRecorderRef.current.onstop = null;
        mediaRecorderRef.current.ondataavailable = null;
        mediaRecorderRef.current.stop();
      }
      if (recognitionRef.current) {
        recognitionRef.current.stop();
      }
    };
  }, []);

  function playNative(rate: 1.0 | 0.7) {
    if (!targetText.trim()) return;
    setError(null);
    setNativeRate(rate);
    playGermanTts(targetText, rate, {
      onEnd: () => setNativeRate(null),
      onError: (msg) => {
        setNativeRate(null);
        setError(msg);
      },
    });
  }

  function toggleDictation() {
    setError(null);
    if (dictating && recognitionRef.current) {
      recognitionRef.current.stop();
      setDictating(false);
      return;
    }
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setError(
        "Browser dictation is not available here. Type what you spoke below.",
      );
      return;
    }
    try {
      const recognition = new Ctor();
      recognition.lang = "de-DE";
      recognition.interimResults = false;
      recognition.maxAlternatives = 1;
      recognition.onresult = (event) => {
        const transcript = event.results?.[0]?.[0]?.transcript ?? "";
        if (transcript.trim()) {
          setSpokenText(transcript.trim());
        }
      };
      recognition.onerror = () => {
        setDictating(false);
        setError("Browser dictation failed. Type what you spoke below.");
      };
      recognition.onend = () => {
        setDictating(false);
        recognitionRef.current = null;
      };
      recognitionRef.current = recognition;
      setDictating(true);
      recognition.start();
    } catch {
      setDictating(false);
      setError("Could not start browser dictation.");
    }
  }

  async function toggleRecording() {
    setError(null);
    if (recording && mediaRecorderRef.current) {
      mediaRecorderRef.current.stop();
      setRecording(false);
      return;
    }

    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices ||
      !navigator.mediaDevices.getUserMedia ||
      typeof MediaRecorder === "undefined"
    ) {
      setError(
        "Microphone recording is not supported here. Use the spoken text fallback below.",
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      chunksRef.current = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunksRef.current.push(event.data);
      };
      recorder.onstop = () => {
        const blob = new Blob(chunksRef.current, {
          type: recorder.mimeType || "audio/webm",
        });
        if (userAudioUrlRef.current) {
          URL.revokeObjectURL(userAudioUrlRef.current);
        }
        const nextUrl = URL.createObjectURL(blob);
        userAudioUrlRef.current = nextUrl;
        setUserBlob(blob);
        setUserAudioUrl(nextUrl);
        stream.getTracks().forEach((track) => track.stop());
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      setRecording(true);
    } catch {
      setError(
        "Microphone access denied. Type what you spoke in the fallback box below.",
      );
    }
  }

  async function handleEvaluate() {
    if (recording || evaluating) return;
    const cleanedTarget = targetText.trim();
    if (!cleanedTarget) {
      setError("Enter a German target sentence first.");
      return;
    }
    if (!userBlob && !spokenText.trim()) {
      setError("Record your voice or type what you spoke before evaluating.");
      return;
    }
    const seq = ++evalSeqRef.current;
    setEvaluating(true);
    setError(null);
    try {
      const res = await evaluateSpeaking({
        target_text: cleanedTarget,
        spoken_text: spokenText.trim() || undefined,
        audio: userBlob ?? undefined,
        filename: userBlob ? getRecordingFilename(userBlob) : undefined,
      });
      if (seq !== evalSeqRef.current) return;
      setAsrUnavailable(false);
      setResult(res);
      onResult?.(res);
    } catch (err) {
      if (seq !== evalSeqRef.current) return;
      if (err instanceof ApiError && err.status === 503) {
        setAsrUnavailable(true);
        setResult(null);
        setError(
          hasBrowserSpeech
            ? "Server speech recognition is offline (503). Use browser dictation (de-DE) or type what you spoke below."
            : "Server speech recognition is offline (503). Type what you spoke in the fallback box below to get pronunciation feedback.",
        );
      } else {
        setError(
          err instanceof Error
            ? err.message
            : "Pronunciation evaluation failed.",
        );
      }
    } finally {
      if (seq === evalSeqRef.current) {
        setEvaluating(false);
      }
    }
  }

  function insertUmlaut(char: string) {
    const input = spokenInputRef.current;
    if (!input) {
      setSpokenText((prev) => prev + char);
      return;
    }
    const start = input.selectionStart ?? spokenText.length;
    const end = input.selectionEnd ?? spokenText.length;
    const next = spokenText.slice(0, start) + char + spokenText.slice(end);
    setSpokenText(next);
    requestAnimationFrame(() => {
      input.focus();
      input.setSelectionRange(start + char.length, start + char.length);
    });
  }

  function playUserAudio() {
    if (!userAudioUrl) return;
    const audio = new Audio(userAudioUrl);
    void audio.play().catch(() => {
      setError("Unable to replay your recording.");
    });
  }

  const feedbackWords = result
    ? result.words.filter((w) => w.status !== "exact")
    : [];

  return (
    <section
      className="space-y-5"
      aria-label="Speaking and pronunciation trainer"
    >
      <div className="space-y-2">
        <h2 className="text-type-heading font-semibold">Speaking lab</h2>
        {editableTarget ? (
          <div className="space-y-1.5">
            <label
              htmlFor="speaking-target"
              className="text-type-sm block font-medium"
              style={{ color: "var(--muted)" }}
            >
              German target sentence
            </label>
            <input
              id="speaking-target"
              type="text"
              value={targetText}
              onChange={(e) => onTargetChange?.(e.target.value)}
              placeholder="Die Tür ist offen."
              className="w-full rounded-md border px-3 py-2.5 text-type-body"
              style={{
                backgroundColor: "var(--surface)",
                borderColor: "var(--border-strong)",
                color: "var(--text)",
              }}
            />
          </div>
        ) : (
          <p
            className="font-display m-0 rounded-md border-l-4 py-2 pl-4 text-type-heading font-semibold"
            style={{
              backgroundColor: "var(--surface-subtle)",
              borderLeftColor: "var(--accent)",
            }}
          >
            {targetText}
          </p>
        )}
      </div>

      <div
        className="grid grid-cols-1 gap-4 border-y py-4 md:grid-cols-2"
        style={{ borderColor: "var(--border)" }}
      >
        <div className="space-y-2.5">
          <p
            className="text-type-sm m-0 font-medium"
            style={{ color: "var(--muted)" }}
          >
            Native reference (Anna)
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              className="bauhaus-btn-secondary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-md px-4 text-type-sm font-medium"
              type="button"
              onClick={() => playNative(1.0)}
            >
              <Volume2 className="h-4 w-4" aria-hidden="true" />
              <span>{nativeRate === 1.0 ? "Playing 1.0x" : "Listen 1.0x"}</span>
            </button>
            <button
              className="bauhaus-btn-secondary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-md px-4 text-type-sm font-medium"
              type="button"
              onClick={() => playNative(0.7)}
            >
              <Volume2 className="h-4 w-4" aria-hidden="true" />
              <span>{nativeRate === 0.7 ? "Playing 0.7x" : "Slow 0.7x"}</span>
            </button>
          </div>
        </div>

        <div className="space-y-2.5">
          <p
            className="text-type-sm m-0 font-medium"
            style={{ color: "var(--muted)" }}
          >
            Your recording
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              className="bauhaus-btn-secondary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-md px-4 text-type-sm font-medium"
              type="button"
              onClick={() => void toggleRecording()}
            >
              {recording ? (
                <>
                  <Square className="h-4 w-4" aria-hidden="true" />
                  <span>Stop recording</span>
                </>
              ) : (
                <>
                  <Mic className="h-4 w-4" aria-hidden="true" />
                  <span>Record voice</span>
                </>
              )}
            </button>
            <button
              className="bauhaus-btn-secondary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-md px-4 text-type-sm font-medium disabled:cursor-not-allowed disabled:opacity-50"
              type="button"
              onClick={playUserAudio}
              disabled={!userAudioUrl}
            >
              <Play className="h-4 w-4" aria-hidden="true" />
              <span>Replay mine</span>
            </button>
            {hasBrowserSpeech && (
              <button
                className="bauhaus-btn-secondary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-md px-4 text-type-sm font-medium"
                type="button"
                onClick={toggleDictation}
                aria-pressed={dictating}
              >
                <Mic className="h-4 w-4" aria-hidden="true" />
                <span>{dictating ? "Stop dictation" : "Dictate (de-DE)"}</span>
              </button>
            )}
          </div>
          {asrUnavailable && (
            <p className="text-type-sm m-0" style={{ color: "var(--muted)" }}>
              Audio upload requires Whisper or Gemini on the server.
            </p>
          )}
        </div>
      </div>

      <div className="space-y-2.5">
        <label
          htmlFor="speaking-fallback"
          className="text-type-sm block font-medium"
          style={{ color: "var(--muted)" }}
        >
          What you spoke (fallback)
        </label>
        <input
          ref={spokenInputRef}
          id="speaking-fallback"
          type="text"
          value={spokenText}
          onChange={(e) => setSpokenText(e.target.value)}
          placeholder="Type what you said to check umlauts and traps"
          className="w-full rounded-md border px-3 py-2.5 text-type-body"
          style={{
            backgroundColor: "var(--surface)",
            borderColor: "var(--border-strong)",
            color: "var(--text)",
          }}
        />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <UmlautBar onInsert={insertUmlaut} />
          <button
            className="bauhaus-btn-primary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-md px-5 text-type-sm font-semibold disabled:cursor-not-allowed disabled:opacity-60"
            type="button"
            onClick={() => void handleEvaluate()}
            disabled={evaluating || recording}
          >
            <span>{evaluating ? "Evaluating..." : "Evaluate speech"}</span>
          </button>
        </div>
      </div>

      {error && (
        <p
          role="alert"
          className="status-err m-0 rounded-md border px-3 py-2.5 text-type-sm"
        >
          {error}
        </p>
      )}

      {result && (
        <div
          className="space-y-4 border-t pt-4"
          style={{ borderColor: "var(--border)" }}
        >
          <div className="flex flex-wrap items-baseline justify-between gap-3">
            <div className="space-y-1">
              <p className="text-type-body m-0 font-medium">
                {result.summary_en}
              </p>
              <p className="text-type-sm m-0" style={{ color: "var(--muted)" }}>
                {result.summary_vi}
              </p>
            </div>
            <div className="font-display text-type-heading font-bold tabular-nums">
              {result.overall_score}%
            </div>
          </div>

          <div
            className="flex flex-wrap gap-2"
            aria-label="Word-by-word pronunciation check"
          >
            {result.words.map((word, idx) => (
              <span
                key={`${word.target}-${idx}`}
                className={`inline-flex items-baseline gap-1.5 rounded-md border px-2.5 py-1 text-type-sm font-medium ${wordStatusClass(word.status)}`}
              >
                <span>{word.target}</span>
                <span className="font-normal opacity-80">
                  {statusLabel(word.status)}
                </span>
              </span>
            ))}
          </div>

          {feedbackWords.length > 0 && (
            <ul className="m-0 list-none space-y-2 p-0">
              {feedbackWords.map((word, idx) => (
                <li
                  key={`tip-${word.target}-${idx}`}
                  className="border-l-2 pl-3"
                  style={{ borderLeftColor: "var(--border-strong)" }}
                >
                  <p className="text-type-body m-0 font-medium">
                    {word.target}
                    {word.spoken ? ` (heard: ${word.spoken})` : ""}
                  </p>
                  {word.tip_en && (
                    <p className="text-type-sm m-0">{word.tip_en}</p>
                  )}
                  {word.tip_vi && (
                    <p
                      className="text-type-sm m-0"
                      style={{ color: "var(--muted)" }}
                    >
                      {word.tip_vi}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
