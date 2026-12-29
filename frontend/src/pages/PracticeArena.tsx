import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Lightbulb,
  RotateCcw,
  XCircle,
} from "lucide-react";
import { getNextExercise, submitExercise } from "../api/client";
import { GermanAnnotatedText } from "../components/GermanAnnotatedText";
import { RandomTipSpotlight } from "../components/RandomTipSpotlight";
import { SpeakingLab } from "../components/SpeakingLab";
import { UmlautBar } from "../components/UmlautBar";
import type {
  ExerciseResponse,
  ExerciseSubmitResponse,
  ExerciseType,
  PracticeSource,
} from "../types";

const STAGES = [
  "A1.1",
  "A1.2",
  "A2.1",
  "A2.2",
  "B1.1",
  "B1.2",
  "B2.1",
  "B2.2",
] as const;

const TYPE_OPTIONS: Array<{ value: "all" | ExerciseType; label: string }> = [
  { value: "all", label: "All exercise types" },
  { value: "article_gender", label: "Article gender" },
  { value: "grammar_cloze", label: "Grammar cloze" },
  { value: "sentence_order", label: "Sentence order" },
  { value: "trilingual_translate", label: "Translation" },
  { value: "speaking_repeat", label: "Speaking repeat" },
];

interface PracticeArenaProps {
  activeStage: string;
  onStageChange: (stage: string) => void;
  practiceSource?: PracticeSource;
  onPracticeSourceChange?: (src: PracticeSource) => void;
  focusVocabIds?: string[];
  onClearFocusVocab?: () => void;
  onBackToLearn?: () => void;
  onExerciseCompleted?: (correct: boolean) => void;
  onOpenHub?: () => void;
}

function getArticleOptionClass(opt: string, selected: boolean): string {
  const lower = opt.toLowerCase();
  if (lower === "der") {
    return selected
      ? "gender-der ring-2 ring-offset-1"
      : "gender-der opacity-90 hover:opacity-100";
  }
  if (lower === "die") {
    return selected
      ? "gender-die ring-2 ring-offset-1"
      : "gender-die opacity-90 hover:opacity-100";
  }
  if (lower === "das") {
    return selected
      ? "gender-das ring-2 ring-offset-1"
      : "gender-das opacity-90 hover:opacity-100";
  }
  return selected
    ? "bauhaus-btn-primary"
    : "bauhaus-btn-secondary hover:opacity-100";
}

export function PracticeArena({
  activeStage,
  onStageChange,
  practiceSource,
  onPracticeSourceChange,
  focusVocabIds,
  onClearFocusVocab,
  onBackToLearn,
  onExerciseCompleted,
  onOpenHub,
}: PracticeArenaProps) {
  const [internalSource, setInternalSource] = useState<PracticeSource>("stage");
  const effectiveSource = practiceSource ?? internalSource;
  const setSource = (next: PracticeSource) => {
    if (onPracticeSourceChange) {
      onPracticeSourceChange(next);
    } else {
      setInternalSource(next);
    }
  };
  const [selectedType, setSelectedType] = useState<"all" | ExerciseType>("all");
  const [showAllArticles, setShowAllArticles] = useState(true);
  const [exercise, setExercise] = useState<ExerciseResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [answer, setAnswer] = useState("");
  const [result, setResult] = useState<ExerciseSubmitResponse | null>(null);
  const [showHint, setShowHint] = useState(false);
  const [showRule, setShowRule] = useState(false);
  const [sessionCount, setSessionCount] = useState(0);
  const [sessionCorrect, setSessionCorrect] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const submittedSpeakingIdRef = useRef<string | null>(null);
  const loadSeqRef = useRef(0);

  const hasFocusVocab = Boolean(focusVocabIds && focusVocabIds.length > 0);
  const focusVocabKey = hasFocusVocab ? focusVocabIds!.join(",") : "";

  const loadNext = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    setLoading(true);
    setError(null);
    setResult(null);
    setAnswer("");
    setShowHint(false);
    setShowRule(false);
    submittedSpeakingIdRef.current = null;
    try {
      const types = selectedType === "all" ? undefined : [selectedType];
      const next = focusVocabKey
        ? await getNextExercise(
            activeStage,
            "practice",
            types,
            effectiveSource,
            focusVocabKey.split(","),
          )
        : await getNextExercise(
            activeStage,
            "practice",
            types,
            effectiveSource,
          );
      if (seq !== loadSeqRef.current) return;
      setExercise(next);
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      setError(err instanceof Error ? err.message : "Failed to load exercise.");
    } finally {
      if (seq === loadSeqRef.current) {
        setLoading(false);
      }
    }
  }, [activeStage, selectedType, effectiveSource, focusVocabKey]);

  useEffect(() => {
    void loadNext();
  }, [loadNext]);

  function handleInsertUmlaut(char: string) {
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

  async function handleSubmit() {
    if (
      !exercise ||
      submitting ||
      loading ||
      result !== null ||
      !answer.trim()
    ) {
      return;
    }
    const seq = loadSeqRef.current;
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
      if (seq !== loadSeqRef.current) return;
      setResult(res);
      setSessionCount((c) => c + 1);
      if (res.correct) setSessionCorrect((c) => c + 1);
      onExerciseCompleted?.(res.correct);
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      setError(
        err instanceof Error ? err.message : "Could not submit your answer.",
      );
    } finally {
      if (seq === loadSeqRef.current) {
        setSubmitting(false);
      }
    }
  }

  const isChoiceMode =
    exercise !== null &&
    exercise.options.length > 0 &&
    (exercise.exercise_type === "article_gender" ||
      exercise.exercise_type === "grammar_cloze");

  const isOrderMode =
    exercise !== null &&
    exercise.exercise_type === "sentence_order" &&
    exercise.options.length > 0;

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
    <div className="space-y-6">
      <div
        className="flex flex-wrap items-center justify-between gap-3 border-b pb-4"
        style={{ borderColor: "var(--border)" }}
      >
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <label
              htmlFor="stage-select"
              className="text-type-sm font-medium"
              style={{ color: "var(--muted)" }}
            >
              Stage
            </label>
            <select
              id="stage-select"
              value={activeStage}
              onChange={(e) => onStageChange(e.target.value)}
              className="min-h-11 cursor-pointer rounded-md border px-3 text-type-sm font-medium"
              style={{
                backgroundColor: "var(--surface)",
                borderColor: "var(--border-strong)",
                color: "var(--text)",
              }}
            >
              {STAGES.map((stage) => (
                <option key={stage} value={stage}>
                  {stage}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-2">
            <label
              htmlFor="type-select"
              className="text-type-sm font-medium"
              style={{ color: "var(--muted)" }}
            >
              Type
            </label>
            <select
              id="type-select"
              value={selectedType}
              onChange={(e) =>
                setSelectedType(e.target.value as "all" | ExerciseType)
              }
              className="min-h-11 cursor-pointer rounded-md border px-3 text-type-sm font-medium"
              style={{
                backgroundColor: "var(--surface)",
                borderColor: "var(--border-strong)",
                color: "var(--text)",
              }}
            >
              {TYPE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-2">
            <label
              htmlFor="focus-select"
              className="text-type-sm font-medium"
              style={{ color: "var(--muted)" }}
            >
              Focus
            </label>
            <select
              id="focus-select"
              value={effectiveSource}
              onChange={(e) => setSource(e.target.value as PracticeSource)}
              className="min-h-11 cursor-pointer rounded-md border px-3 text-type-sm font-medium"
              style={{
                backgroundColor: "var(--surface)",
                borderColor: "var(--border-strong)",
                color: "var(--text)",
              }}
            >
              <option value="stage">Stage</option>
              <option value="youtube">YouTube words</option>
            </select>
          </div>

          <button
            className="bauhaus-btn-secondary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center whitespace-nowrap rounded-md px-3 text-type-sm font-medium disabled:cursor-not-allowed disabled:opacity-50"
            type="button"
            onClick={() => setShowAllArticles((v) => !v)}
            aria-pressed={showAllArticles}
            disabled={maskArticles}
            title={
              maskArticles
                ? "Articles are hidden until you check your answer"
                : undefined
            }
          >
            {maskArticles
              ? "Articles: Hidden"
              : showAllArticles
                ? "Articles: All"
                : "Articles: Omitted"}
          </button>
        </div>

        <p
          className="text-type-sm m-0 tabular-nums"
          style={{ color: "var(--muted)" }}
        >
          Session: {sessionCorrect}/{sessionCount} correct
        </p>
      </div>

      {hasFocusVocab && (
        <div
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border-l-2 px-4 py-3"
          role="region"
          aria-label="Focused vocabulary session"
          style={{
            backgroundColor: "var(--surface-subtle)",
            borderLeftColor: "var(--accent)",
          }}
        >
          <p className="text-type-sm m-0 font-medium tabular-nums">
            Practicing your {focusVocabIds!.length} learned{" "}
            {focusVocabIds!.length === 1 ? "word" : "words"}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {onBackToLearn && (
              <button
                type="button"
                className="bauhaus-btn-primary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md px-3.5 text-type-sm font-medium"
                onClick={onBackToLearn}
              >
                <span>Next word batch</span>
              </button>
            )}
            {onClearFocusVocab && (
              <button
                type="button"
                className="bauhaus-btn-secondary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center whitespace-nowrap rounded-md px-3.5 text-type-sm font-medium"
                onClick={onClearFocusVocab}
              >
                <span>Practice all stage words</span>
              </button>
            )}
          </div>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="status-err flex flex-wrap items-center justify-between gap-3 rounded-md border px-4 py-3 text-type-sm"
        >
          <span>{error}</span>
          {!exercise && !loading && (
            <button
              type="button"
              className="bauhaus-btn-secondary ui-transition min-h-11 shrink-0 cursor-pointer whitespace-nowrap rounded-md px-3.5 text-type-sm font-medium"
              onClick={() => void loadNext()}
            >
              Retry
            </button>
          )}
        </div>
      )}

      {loading && !exercise && (
        <p className="text-type-body m-0" style={{ color: "var(--muted)" }}>
          Loading next German exercise...
        </p>
      )}

      {exercise && (
        <article
          className="space-y-6 rounded-xl border p-5 sm:p-6"
          style={{
            backgroundColor: "var(--surface)",
            borderColor: "var(--border)",
          }}
        >
          <div className="space-y-2">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <h1 className="text-type-heading font-semibold">
                  {exercise.grammar_rule.title_de}
                </h1>
                <p className="text-type-body m-0">{exercise.prompt_en}</p>
                <p
                  className="text-type-sm m-0"
                  style={{ color: "var(--muted)" }}
                >
                  {exercise.prompt_vi}
                </p>
              </div>
              <button
                className="bauhaus-btn-secondary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md px-3.5 text-type-sm font-medium"
                type="button"
                aria-expanded={showRule}
                onClick={() => setShowRule((v) => !v)}
              >
                <BookOpen className="h-4 w-4" aria-hidden="true" />
                <span>Study this rule first</span>
              </button>
            </div>
            {showRule && (
              <div
                className="space-y-1.5 rounded-lg border-l-2 px-4 py-3"
                style={{
                  backgroundColor: "var(--surface-subtle)",
                  borderLeftColor: "var(--accent)",
                }}
              >
                <p className="text-type-body m-0">
                  {exercise.grammar_rule.explanation_en}
                </p>
                <p
                  className="text-type-sm m-0"
                  style={{ color: "var(--muted)" }}
                >
                  {exercise.grammar_rule.explanation_vi}
                </p>
              </div>
            )}
          </div>

          {exercise.exercise_type === "speaking_repeat" ? (
            <div className="space-y-4">
              <SpeakingLab
                targetText={exercise.prompt_de}
                onResult={(res) => {
                  if (submittedSpeakingIdRef.current === exercise.exercise_id) {
                    return;
                  }
                  const seq = loadSeqRef.current;
                  submittedSpeakingIdRef.current = exercise.exercise_id;
                  const passed = res.overall_score >= 60;
                  void submitExercise({
                    exercise_id: exercise.exercise_id,
                    question_hash: exercise.question_hash,
                    concept_id: exercise.concept_id,
                    vocab_id: exercise.vocab_id,
                    answer: passed ? exercise.prompt_de : res.transcript || "",
                  })
                    .then((submitted) => {
                      if (seq !== loadSeqRef.current) return;
                      setSessionCount((c) => c + 1);
                      if (passed) setSessionCorrect((c) => c + 1);
                      setResult(submitted);
                      onExerciseCompleted?.(passed);
                    })
                    .catch((err) => {
                      if (seq !== loadSeqRef.current) return;
                      submittedSpeakingIdRef.current = null;
                      setError(
                        err instanceof Error
                          ? err.message
                          : "Could not record speaking score.",
                      );
                    });
                }}
              />
              {result && (
                <div
                  className={`space-y-2 rounded-lg border p-4 ${result.correct ? "status-ok" : "status-err"}`}
                  role="status"
                >
                  <div className="flex items-center gap-2 font-semibold">
                    {result.correct ? (
                      <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
                    ) : (
                      <XCircle className="h-5 w-5" aria-hidden="true" />
                    )}
                    <span>
                      {result.correct
                        ? "Speaking check recorded"
                        : `Target: ${result.expected_answer}`}
                    </span>
                  </div>
                  <p
                    className="text-type-sm m-0"
                    style={{ color: "var(--muted)" }}
                  >
                    Next review in {result.next_review_days} day(s)
                    {result.variant_queued
                      ? ". A fresh variant is queued for this concept."
                      : "."}
                  </p>
                </div>
              )}
            </div>
          ) : (
            <>
              {!hidePromptDe && (
                <div
                  className="rounded-lg px-4 py-4 text-type-heading"
                  style={{ backgroundColor: "var(--surface-subtle)" }}
                >
                  <GermanAnnotatedText
                    tokens={exercise.annotated_tokens}
                    showAllArticles={showAllArticles}
                    hideArticles={maskArticles}
                    sentenceDe={exercise.prompt_de}
                  />
                </div>
              )}

              {isChoiceMode && (
                <div
                  className="flex flex-wrap gap-2.5"
                  role="group"
                  aria-label="Answer options"
                >
                  {exercise.options.map((opt) => {
                    const selected = answer === opt;
                    return (
                      <button
                        className={`ui-transition min-h-11 min-w-16 shrink-0 cursor-pointer whitespace-nowrap rounded-md border px-5 text-type-body font-semibold disabled:cursor-not-allowed disabled:opacity-60 ${getArticleOptionClass(opt, selected)}`}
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
              )}

              {isOrderMode && (
                <div className="space-y-3">
                  <div className="flex flex-wrap gap-2">
                    {exercise.options.map((word, idx) => (
                      <button
                        className="bauhaus-btn-secondary ui-transition min-h-11 shrink-0 cursor-pointer whitespace-nowrap rounded-md px-3.5 text-type-sm font-medium disabled:cursor-not-allowed disabled:opacity-60"
                        key={`${word}-${idx}`}
                        type="button"
                        disabled={result !== null}
                        onClick={() =>
                          setAnswer((prev) =>
                            prev.trim() ? `${prev.trim()} ${word}` : word,
                          )
                        }
                      >
                        {word}
                      </button>
                    ))}
                    <button
                      className="bauhaus-btn-secondary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md px-3 text-type-sm font-medium disabled:cursor-not-allowed disabled:opacity-60"
                      type="button"
                      disabled={result !== null}
                      onClick={() => setAnswer("")}
                    >
                      <RotateCcw className="h-4 w-4" aria-hidden="true" />
                      <span>Clear</span>
                    </button>
                  </div>
                </div>
              )}

              {!isChoiceMode && (
                <div className="space-y-2.5">
                  <label
                    htmlFor="practice-answer"
                    className="text-type-sm block font-medium"
                    style={{ color: "var(--muted)" }}
                  >
                    Your German answer
                  </label>
                  <input
                    ref={inputRef}
                    id="practice-answer"
                    type="text"
                    value={answer}
                    disabled={result !== null}
                    onChange={(e) => setAnswer(e.target.value)}
                    onKeyDown={(e) => {
                      if (
                        e.key === "Enter" &&
                        !submitting &&
                        !loading &&
                        result === null &&
                        answer.trim()
                      ) {
                        void handleSubmit();
                      }
                    }}
                    placeholder="Type in German..."
                    className="w-full rounded-md border px-3.5 py-2.5 text-type-body disabled:opacity-60"
                    style={{
                      backgroundColor: "var(--surface)",
                      borderColor: "var(--border-strong)",
                      color: "var(--text)",
                    }}
                  />
                  <UmlautBar
                    onInsert={handleInsertUmlaut}
                    disabled={result !== null}
                  />
                </div>
              )}

              {exercise.expected_hint && !result && (
                <div className="space-y-2">
                  <button
                    className="bauhaus-btn-secondary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md px-3.5 text-type-sm font-medium"
                    type="button"
                    aria-expanded={showHint}
                    onClick={() => setShowHint((v) => !v)}
                  >
                    <Lightbulb className="h-4 w-4" aria-hidden="true" />
                    <span>{showHint ? "Hide hint" : "Show hint"}</span>
                  </button>
                  {showHint && (
                    <p
                      className="text-type-sm m-0"
                      style={{ color: "var(--muted)" }}
                    >
                      Hint: {exercise.expected_hint}
                    </p>
                  )}
                </div>
              )}

              {result && (
                <div
                  className={`space-y-3 rounded-lg border p-4 ${result.correct ? "status-ok" : "status-err"}`}
                  role="status"
                >
                  <div className="flex items-center gap-2 font-semibold">
                    {result.correct ? (
                      <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
                    ) : (
                      <XCircle className="h-5 w-5" aria-hidden="true" />
                    )}
                    <span>
                      {result.correct
                        ? "Correct answer"
                        : `Expected: ${result.expected_answer}`}
                    </span>
                  </div>
                  {result.annotated_solution.length > 0 && (
                    <div
                      className="rounded-md px-3 py-2 text-type-body"
                      style={{
                        backgroundColor: "var(--surface)",
                        color: "var(--text)",
                      }}
                    >
                      <GermanAnnotatedText
                        tokens={result.annotated_solution}
                        showAllArticles={true}
                      />
                    </div>
                  )}
                  <p
                    className="text-type-body m-0"
                    style={{ color: "var(--text)" }}
                  >
                    {result.explanation_en}
                  </p>
                  <p
                    className="text-type-sm m-0"
                    style={{ color: "var(--muted)" }}
                  >
                    {result.explanation_vi}
                  </p>
                  <p
                    className="text-type-sm m-0"
                    style={{ color: "var(--muted)" }}
                  >
                    Next review in {result.next_review_days} day(s)
                    {result.variant_queued
                      ? ". A fresh variant is queued for this concept."
                      : "."}
                  </p>
                </div>
              )}
            </>
          )}

          <div
            className="flex flex-wrap items-center gap-3 border-t pt-4"
            style={{ borderColor: "var(--border)" }}
          >
            {exercise.exercise_type !== "speaking_repeat" && (
              <button
                className="bauhaus-btn-primary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-md px-5 text-type-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50"
                type="button"
                onClick={() => void handleSubmit()}
                disabled={submitting || result !== null || !answer.trim()}
              >
                <span>{submitting ? "Checking..." : "Check answer"}</span>
              </button>
            )}
            <button
              className="bauhaus-btn-secondary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-md px-5 text-type-sm font-medium disabled:cursor-not-allowed disabled:opacity-50"
              type="button"
              onClick={() => void loadNext()}
              disabled={loading}
            >
              <span>Next exercise</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </article>
      )}

      <RandomTipSpotlight stage={activeStage} onOpenHub={onOpenHub} />
    </div>
  );
}
