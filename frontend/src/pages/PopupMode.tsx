import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, Clock, RefreshCw, XCircle } from "lucide-react";
import {
  getNextExercise,
  getTicker,
  requestSnooze,
  submitExercise,
} from "../api/client";
import { GermanAnnotatedText } from "../components/GermanAnnotatedText";
import { RandomTipSpotlight } from "../components/RandomTipSpotlight";
import { UmlautBar } from "../components/UmlautBar";
import type {
  ExerciseResponse,
  ExerciseSubmitResponse,
  TickerItem,
} from "../types";

const REQUIRED_WORDS = 3;

interface PopupModeProps {
  activeStage: string;
}

export function PopupMode({ activeStage }: PopupModeProps) {
  const [ticker, setTicker] = useState<TickerItem | null>(null);
  const [exercise, setExercise] = useState<ExerciseResponse | null>(null);
  const [answer, setAnswer] = useState("");
  const [result, setResult] = useState<ExerciseSubmitResponse | null>(null);
  const [completedCount, setCompletedCount] = useState(0);
  const [snoozeMessage, setSnoozeMessage] = useState<string | null>(null);
  const [snoozeAccepted, setSnoozeAccepted] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const loadTicker = useCallback(async () => {
    try {
      const next = await getTicker();
      setTicker(next);
    } catch {
      // keep popup usable even if ticker endpoint fails
    }
  }, []);

  const loadExercise = useCallback(async () => {
    setLoading(true);
    setError(null);
    setResult(null);
    setAnswer("");
    try {
      const next = await getNextExercise(activeStage, "practice", [
        "article_gender",
        "grammar_cloze",
        "trilingual_translate",
      ]);
      setExercise(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load exercise.");
    } finally {
      setLoading(false);
    }
  }, [activeStage]);

  useEffect(() => {
    void loadTicker();
    void loadExercise();
  }, [loadTicker, loadExercise]);

  async function handleSubmit() {
    if (!exercise || result !== null || !answer.trim()) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await submitExercise({
        exercise_id: exercise.exercise_id,
        question_hash: exercise.question_hash,
        concept_id: exercise.concept_id,
        vocab_id: exercise.vocab_id,
        answer: answer.trim(),
      });
      setResult(res);
      if (res.correct) {
        setCompletedCount((c) => c + 1);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Submission failed.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSnooze() {
    if (completedCount < REQUIRED_WORDS) return;
    setError(null);
    try {
      const res = await requestSnooze(30, completedCount);
      setSnoozeAccepted(res.accepted);
      if (res.accepted) {
        setSnoozeMessage("Snoozed for 30 minutes. Have fun.");
      } else {
        setSnoozeMessage(
          `Complete ${res.required_words} exercises before snoozing.`,
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not snooze daemon.");
    }
  }

  function insertUmlaut(char: string) {
    const input = inputRef.current;
    if (!input) {
      setAnswer((prev) => prev + char);
      return;
    }
    const start = input.selectionStart ?? answer.length;
    const end = input.selectionEnd ?? answer.length;
    const next = answer.slice(0, start) + char + answer.slice(end);
    setAnswer(next);
    requestAnimationFrame(() => {
      input.focus();
      input.setSelectionRange(start + char.length, start + char.length);
    });
  }

  const canSnooze = completedCount >= REQUIRED_WORDS;
  const hasChoices =
    exercise !== null &&
    exercise.options.length > 0 &&
    (exercise.exercise_type === "article_gender" ||
      exercise.exercise_type === "grammar_cloze");
  const maskArticles =
    exercise !== null &&
    !result &&
    (exercise.exercise_type === "article_gender" ||
      exercise.exercise_type === "grammar_cloze");
  const hidePromptDe =
    exercise !== null &&
    !result &&
    (exercise.exercise_type === "trilingual_translate" ||
      exercise.exercise_type === "sentence_order");

  return (
    <div className="mx-auto max-w-md space-y-4 p-4">
      {ticker && (
        <div
          className="flex items-start justify-between gap-3 rounded-lg border p-3"
          style={{
            backgroundColor: "var(--surface)",
            borderColor: "var(--border)",
          }}
        >
          <div className="min-w-0 space-y-0.5">
            <p className="text-type-body m-0 font-semibold">
              {ticker.article ? (
                <span
                  className={`mr-1.5 rounded border px-1.5 py-0.5 text-type-sm font-semibold gender-${ticker.article}`}
                >
                  {ticker.article}
                </span>
              ) : null}
              {ticker.lemma}
            </p>
            <p className="text-type-sm m-0" style={{ color: "var(--muted)" }}>
              {ticker.en} · {ticker.vi}
            </p>
          </div>
          <button
            className="bauhaus-btn-secondary ui-transition inline-flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-md"
            type="button"
            onClick={() => void loadTicker()}
            aria-label="Next word"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}

      <section
        className="space-y-4 rounded-xl border p-4"
        style={{
          backgroundColor: "var(--surface)",
          borderColor: "var(--border)",
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <h1 className="text-type-body font-semibold">Quick 3-word check</h1>
          <span
            className="text-type-sm font-semibold tabular-nums"
            style={{ color: canSnooze ? "var(--ok-ink)" : "var(--muted)" }}
          >
            {Math.min(completedCount, REQUIRED_WORDS)}/{REQUIRED_WORDS}
          </span>
        </div>

        {error && (
          <p
            role="alert"
            className="status-err m-0 rounded-md border px-3 py-2 text-type-sm"
          >
            {error}
          </p>
        )}

        {loading && !exercise && (
          <p className="text-type-sm m-0" style={{ color: "var(--muted)" }}>
            Loading...
          </p>
        )}

        {exercise && (
          <>
            <div className="space-y-1">
              <p className="text-type-sm m-0">{exercise.prompt_en}</p>
              <p className="text-type-sm m-0" style={{ color: "var(--muted)" }}>
                {exercise.prompt_vi}
              </p>
            </div>

            {!hidePromptDe && (
              <div
                className="rounded-md px-3 py-3 text-type-heading"
                style={{ backgroundColor: "var(--surface-subtle)" }}
              >
                <GermanAnnotatedText
                  tokens={exercise.annotated_tokens}
                  showAllArticles={false}
                  hideArticles={maskArticles}
                  sentenceDe={exercise.prompt_de}
                />
              </div>
            )}

            {hasChoices ? (
              <div className="flex flex-wrap gap-2">
                {exercise.options.map((opt) => {
                  const selected = answer === opt;
                  const lower = opt.toLowerCase();
                  const genderCls =
                    lower === "der"
                      ? "gender-der"
                      : lower === "die"
                        ? "gender-die"
                        : lower === "das"
                          ? "gender-das"
                          : "";
                  return (
                    <button
                      className={`ui-transition min-h-11 min-w-16 shrink-0 cursor-pointer whitespace-nowrap rounded-md border px-4 text-type-sm font-semibold disabled:cursor-not-allowed disabled:opacity-60 ${genderCls || (selected ? "bauhaus-btn-primary" : "bauhaus-btn-secondary")} ${selected && genderCls ? "ring-2 ring-offset-1" : ""}`}
                      key={opt}
                      type="button"
                      disabled={result !== null}
                      onClick={() => setAnswer(opt)}
                      aria-pressed={selected}
                    >
                      {opt}
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="space-y-2">
                <label htmlFor="popup-answer" className="sr-only">
                  Your answer
                </label>
                <input
                  ref={inputRef}
                  id="popup-answer"
                  type="text"
                  value={answer}
                  disabled={result !== null}
                  onChange={(e) => setAnswer(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !result && answer.trim()) {
                      void handleSubmit();
                    }
                  }}
                  placeholder="Type in German..."
                  className="w-full rounded-md border px-3 py-2 text-type-body disabled:opacity-60"
                  style={{
                    backgroundColor: "var(--surface)",
                    borderColor: "var(--border-strong)",
                    color: "var(--text)",
                  }}
                />
                <UmlautBar onInsert={insertUmlaut} />
              </div>
            )}

            {result && (
              <div
                className={`space-y-1 rounded-md border p-3 text-type-sm ${result.correct ? "status-ok" : "status-err"}`}
                role="status"
              >
                <p className="m-0 flex items-center gap-1.5 font-semibold">
                  {result.correct ? (
                    <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <XCircle className="h-4 w-4" aria-hidden="true" />
                  )}
                  <span>
                    {result.correct
                      ? "Correct"
                      : `Expected: ${result.expected_answer}`}
                  </span>
                </p>
                <p className="m-0" style={{ color: "var(--text)" }}>
                  {result.explanation_en}
                </p>
                <p className="m-0" style={{ color: "var(--muted)" }}>
                  {result.explanation_vi}
                </p>
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              <button
                className="bauhaus-btn-primary ui-transition min-h-11 shrink-0 cursor-pointer whitespace-nowrap rounded-md px-4 text-type-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50"
                type="button"
                onClick={() => void handleSubmit()}
                disabled={submitting || result !== null || !answer.trim()}
              >
                Check answer
              </button>
              <button
                className="bauhaus-btn-secondary ui-transition min-h-11 shrink-0 cursor-pointer whitespace-nowrap rounded-md px-4 text-type-sm font-medium disabled:cursor-not-allowed disabled:opacity-50"
                type="button"
                onClick={() => void loadExercise()}
                disabled={loading}
              >
                Next
              </button>
            </div>
          </>
        )}
      </section>

      <div className="space-y-2">
        <button
          className="bauhaus-btn-secondary ui-transition inline-flex min-h-11 w-full shrink-0 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-md px-4 text-type-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50"
          type="button"
          onClick={() => void handleSnooze()}
          disabled={!canSnooze}
        >
          <Clock className="h-4 w-4" aria-hidden="true" />
          <span>Snooze 30m</span>
        </button>
        {snoozeMessage && (
          <p
            role="status"
            className={`${snoozeAccepted ? "status-ok" : "status-warn"} m-0 rounded-md border px-3 py-2 text-type-sm`}
          >
            {snoozeMessage}
          </p>
        )}
      </div>

      <RandomTipSpotlight compact stage={activeStage} />
    </div>
  );
}
