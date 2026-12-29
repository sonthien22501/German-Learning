import { useRef, useState } from "react";
import { Award, CheckCircle2, Delete, RotateCcw, XCircle } from "lucide-react";
import { startExam, submitExam } from "../api/client";
import { GermanAnnotatedText } from "../components/GermanAnnotatedText";
import { UmlautBar } from "../components/UmlautBar";
import type { ExamMode, ExamStartResponse, ExamSubmitResponse } from "../types";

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

const MODES: Array<{
  mode: ExamMode;
  label: string;
  startLabel: string;
  description: string;
  threshold: string;
}> = [
  {
    mode: "revision",
    label: "Revision",
    startLabel: "Start revision",
    description: "Targets weak concepts from your history (8 questions).",
    threshold: "70% pass",
  },
  {
    mode: "mock_exam",
    label: "Mock exam",
    startLabel: "Start mock exam",
    description: "Balanced stage assessment across all topics (12 questions).",
    threshold: "70% pass",
  },
  {
    mode: "limit_test",
    label: "Limit test",
    startLabel: "Start limit test",
    description: "Skip ahead and unlock the next CEFR stage (10 questions).",
    threshold: "80% pass",
  },
];

interface ExamCenterProps {
  activeStage: string;
  onStageChange: (stage: string) => void;
  initialMode?: ExamMode;
  onStageUnlocked?: (stage: string) => void;
}

export function ExamCenter({
  activeStage,
  onStageChange,
  initialMode = "limit_test",
  onStageUnlocked,
}: ExamCenterProps) {
  const [mode, setMode] = useState<ExamMode>(initialMode);
  const [exam, setExam] = useState<ExamStartResponse | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [focusedQuestionId, setFocusedQuestionId] = useState<string | null>(
    null,
  );
  const [result, setResult] = useState<ExamSubmitResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const examSeqRef = useRef(0);

  const activeModeCfg = MODES.find((m) => m.mode === mode) ?? MODES[0];

  function isFreeTextQuestion(
    q: ExamStartResponse["questions"][number],
  ): boolean {
    const hasChoices =
      q.options.length > 0 &&
      (q.exercise_type === "article_gender" ||
        q.exercise_type === "grammar_cloze");
    const isOrderMode =
      q.exercise_type === "sentence_order" && q.options.length > 0;
    return !hasChoices && !isOrderMode;
  }

  async function handleStart() {
    if (loading || submitting) return;
    const seq = ++examSeqRef.current;
    setLoading(true);
    setError(null);
    setResult(null);
    setAnswers({});
    setFocusedQuestionId(null);
    try {
      const started = await startExam(activeStage, mode);
      if (seq !== examSeqRef.current) return;
      setExam(started);
      const firstTextQ = started.questions.find(isFreeTextQuestion);
      setFocusedQuestionId(firstTextQ?.question_id ?? null);
    } catch (err) {
      if (seq !== examSeqRef.current) return;
      setError(err instanceof Error ? err.message : "Could not start exam.");
    } finally {
      if (seq === examSeqRef.current) {
        setLoading(false);
      }
    }
  }

  async function handleSubmit() {
    if (!exam || submitting || loading) return;
    const currentAnswered = exam.questions.filter((q) =>
      (answers[q.question_id] ?? "").trim(),
    ).length;
    if (currentAnswered === 0) return;

    const seq = ++examSeqRef.current;
    setSubmitting(true);
    setError(null);
    try {
      const payload = exam.questions.map((q) => ({
        question_id: q.question_id,
        answer: (answers[q.question_id] ?? "").trim(),
      }));
      const res = await submitExam(exam.exam_id, payload);
      if (seq !== examSeqRef.current) return;
      setResult(res);
      if (res.passed && res.unlocked_next_stage) {
        onStageUnlocked?.(res.unlocked_next_stage);
      }
    } catch (err) {
      if (seq !== examSeqRef.current) return;
      setError(err instanceof Error ? err.message : "Could not submit exam.");
    } finally {
      if (seq === examSeqRef.current) {
        setSubmitting(false);
      }
    }
  }

  const focusedQuestion = exam?.questions.find(
    (q) => q.question_id === focusedQuestionId,
  );
  const canInsertUmlaut = Boolean(
    focusedQuestion && isFreeTextQuestion(focusedQuestion),
  );

  function insertUmlaut(char: string) {
    if (!focusedQuestionId || !canInsertUmlaut) return;
    const input = inputRefs.current[focusedQuestionId];
    if (!input) return;
    const current = answers[focusedQuestionId] ?? "";
    const start = input.selectionStart ?? current.length;
    const end = input.selectionEnd ?? current.length;
    const next = current.slice(0, start) + char + current.slice(end);
    setAnswers((prev) => ({ ...prev, [focusedQuestionId]: next }));
    requestAnimationFrame(() => {
      input.focus();
      input.setSelectionRange(start + char.length, start + char.length);
    });
  }

  const isBusy = loading || submitting;
  const answeredCount = exam
    ? exam.questions.filter((q) => (answers[q.question_id] ?? "").trim()).length
    : 0;

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-type-heading font-semibold">
          Exam and limit-test center
        </h1>
        <p className="text-type-body m-0" style={{ color: "var(--muted)" }}>
          {activeModeCfg.description} Pass threshold: {activeModeCfg.threshold}.
        </p>
      </div>

      <div
        className="flex flex-wrap items-center justify-between gap-3 border-b pb-4"
        style={{ borderColor: "var(--border)" }}
      >
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <label
              htmlFor="exam-stage"
              className="text-type-sm font-medium"
              style={{ color: "var(--muted)" }}
            >
              Stage
            </label>
            <select
              id="exam-stage"
              value={activeStage}
              disabled={isBusy}
              onChange={(e) => {
                onStageChange(e.target.value);
                setExam(null);
                setResult(null);
              }}
              className="min-h-11 cursor-pointer rounded-md border px-3 text-type-sm font-medium disabled:cursor-not-allowed disabled:opacity-50"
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

          <div
            className="flex flex-wrap gap-1.5"
            role="group"
            aria-label="Exam mode"
          >
            {MODES.map((item) => {
              const active = mode === item.mode;
              return (
                <button
                  className={`ui-transition min-h-11 shrink-0 cursor-pointer whitespace-nowrap rounded-md px-3.5 text-type-sm font-medium disabled:cursor-not-allowed disabled:opacity-50 ${active ? "bauhaus-btn-primary" : "bauhaus-btn-secondary"}`}
                  key={item.mode}
                  type="button"
                  disabled={isBusy}
                  onClick={() => {
                    setMode(item.mode);
                    setExam(null);
                    setResult(null);
                  }}
                  aria-pressed={active}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
        </div>

        <button
          className="bauhaus-btn-primary ui-transition min-h-11 shrink-0 cursor-pointer whitespace-nowrap rounded-md px-5 text-type-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50"
          type="button"
          onClick={() => void handleStart()}
          disabled={isBusy}
        >
          {loading ? "Starting..." : activeModeCfg.startLabel}
        </button>
      </div>

      {error && (
        <p
          role="alert"
          className="status-err m-0 rounded-md border px-4 py-3 text-type-sm"
        >
          {error}
        </p>
      )}

      {result && (
        <section
          className={`space-y-4 rounded-xl border p-5 ${result.passed ? "status-ok" : "status-err"}`}
          role="status"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              {result.passed ? (
                <Award className="h-6 w-6 shrink-0" aria-hidden="true" />
              ) : (
                <XCircle className="h-6 w-6 shrink-0" aria-hidden="true" />
              )}
              <div className="space-y-0.5">
                <h2 className="text-type-heading font-bold">
                  {result.passed ? "Exam passed" : "Keep practicing"}
                </h2>
                {result.unlocked_next_stage && (
                  <p className="text-type-body m-0 font-semibold">
                    Stage {result.unlocked_next_stage} unlocked
                  </p>
                )}
              </div>
            </div>
            <div className="font-display text-type-heading font-bold tabular-nums">
              {result.score_pct}%
            </div>
          </div>

          <ul
            className="m-0 list-none space-y-2.5 border-t p-0 pt-3"
            style={{ borderColor: "var(--border)" }}
          >
            {result.results.map((item, idx) => (
              <li
                key={item.question_id}
                className="space-y-1 rounded-md px-3 py-2"
                style={{
                  backgroundColor: "var(--surface)",
                  color: "var(--text)",
                }}
              >
                <div className="flex flex-wrap items-center gap-2 text-type-sm font-semibold">
                  {item.correct ? (
                    <CheckCircle2
                      className="h-4 w-4"
                      style={{ color: "var(--ok-ink)" }}
                      aria-hidden="true"
                    />
                  ) : (
                    <XCircle
                      className="h-4 w-4"
                      style={{ color: "var(--err-ink)" }}
                      aria-hidden="true"
                    />
                  )}
                  <span>Question {idx + 1}:</span>
                  <span>
                    {item.correct
                      ? item.expected_answer
                      : `Your answer "${item.user_answer || "(blank)"}" | Expected "${item.expected_answer}"`}
                  </span>
                </div>
                {item.explanation_en && (
                  <p className="text-type-sm m-0">{item.explanation_en}</p>
                )}
                {item.explanation_vi && (
                  <p
                    className="text-type-sm m-0"
                    style={{ color: "var(--muted)" }}
                  >
                    {item.explanation_vi}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {exam && !result && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p
              className="text-type-sm m-0 tabular-nums"
              style={{ color: "var(--muted)" }}
            >
              Answered {answeredCount}/{exam.questions.length} · Pass threshold{" "}
              {exam.pass_threshold}%
            </p>
            <UmlautBar
              onInsert={insertUmlaut}
              disabled={!canInsertUmlaut || isBusy}
            />
          </div>

          <div
            className="divide-y rounded-xl border"
            style={{
              backgroundColor: "var(--surface)",
              borderColor: "var(--border)",
            }}
          >
            {exam.questions.map((q, idx) => {
              const currentVal = answers[q.question_id] ?? "";
              const hasChoices =
                q.options.length > 0 &&
                (q.exercise_type === "article_gender" ||
                  q.exercise_type === "grammar_cloze");
              const isOrderMode =
                q.exercise_type === "sentence_order" && q.options.length > 0;

              return (
                <div
                  key={q.question_id}
                  className="space-y-3 p-4 sm:p-5"
                  style={{ borderColor: "var(--border)" }}
                >
                  <div className="space-y-1">
                    <p
                      className="text-type-sm m-0 font-semibold tabular-nums"
                      style={{ color: "var(--muted)" }}
                    >
                      Question {idx + 1}
                    </p>
                    <p className="text-type-body m-0 font-medium">
                      {q.prompt_en}
                    </p>
                    <p
                      className="text-type-sm m-0"
                      style={{ color: "var(--muted)" }}
                    >
                      {q.prompt_vi}
                    </p>
                  </div>

                  {!(
                    !result &&
                    (q.exercise_type === "trilingual_translate" ||
                      q.exercise_type === "sentence_order")
                  ) && (
                    <div className="text-type-body font-medium">
                      <GermanAnnotatedText
                        tokens={q.annotated_tokens}
                        showAllArticles={false}
                        hideArticles={
                          !result &&
                          (q.exercise_type === "article_gender" ||
                            q.exercise_type === "grammar_cloze")
                        }
                        sentenceDe={q.prompt_de}
                      />
                    </div>
                  )}

                  {hasChoices ? (
                    <div
                      className="flex flex-wrap gap-2"
                      role="group"
                      aria-label={`Options for question ${idx + 1}`}
                    >
                      {q.options.map((opt) => {
                        const selected = currentVal === opt;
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
                            className={`ui-transition min-h-11 min-w-16 shrink-0 cursor-pointer whitespace-nowrap rounded-md border px-4 text-type-sm font-semibold ${genderCls || (selected ? "bauhaus-btn-primary" : "bauhaus-btn-secondary")} ${selected && genderCls ? "ring-2 ring-offset-1" : ""}`}
                            key={opt}
                            type="button"
                            onClick={() =>
                              setAnswers((prev) => ({
                                ...prev,
                                [q.question_id]: opt,
                              }))
                            }
                            aria-pressed={selected}
                          >
                            {opt}
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {isOrderMode && (
                        <div
                          className="flex flex-wrap gap-2"
                          role="group"
                          aria-label={`Word chips for question ${idx + 1}`}
                        >
                          {q.options.map((word, wordIdx) => (
                            <button
                              className="bauhaus-btn-secondary ui-transition min-h-11 shrink-0 cursor-pointer whitespace-nowrap rounded-md px-3.5 text-type-sm font-medium"
                              key={`${word}-${wordIdx}`}
                              type="button"
                              onClick={() =>
                                setAnswers((prev) => {
                                  const existing = (
                                    prev[q.question_id] ?? ""
                                  ).trim();
                                  return {
                                    ...prev,
                                    [q.question_id]: existing
                                      ? `${existing} ${word}`
                                      : word,
                                  };
                                })
                              }
                            >
                              {word}
                            </button>
                          ))}
                          <button
                            className="bauhaus-btn-secondary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md px-3 text-type-sm font-medium"
                            type="button"
                            onClick={() =>
                              setAnswers((prev) => {
                                const parts = (prev[q.question_id] ?? "")
                                  .trim()
                                  .split(/\s+/)
                                  .filter(Boolean);
                                parts.pop();
                                return {
                                  ...prev,
                                  [q.question_id]: parts.join(" "),
                                };
                              })
                            }
                          >
                            <Delete className="h-4 w-4" aria-hidden="true" />
                            <span>Backspace</span>
                          </button>
                          <button
                            className="bauhaus-btn-secondary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md px-3 text-type-sm font-medium"
                            type="button"
                            onClick={() =>
                              setAnswers((prev) => ({
                                ...prev,
                                [q.question_id]: "",
                              }))
                            }
                          >
                            <RotateCcw className="h-4 w-4" aria-hidden="true" />
                            <span>Clear</span>
                          </button>
                        </div>
                      )}
                      <div>
                        <label
                          htmlFor={`exam-q-${q.question_id}`}
                          className="sr-only"
                        >
                          Answer for question {idx + 1}
                        </label>
                        <input
                          ref={(el) => {
                            inputRefs.current[q.question_id] = el;
                          }}
                          id={`exam-q-${q.question_id}`}
                          type="text"
                          value={currentVal}
                          onFocus={() => {
                            if (!isOrderMode) {
                              setFocusedQuestionId(q.question_id);
                            } else {
                              setFocusedQuestionId(null);
                            }
                          }}
                          onChange={(e) =>
                            setAnswers((prev) => ({
                              ...prev,
                              [q.question_id]: e.target.value,
                            }))
                          }
                          placeholder="Type your answer..."
                          className="w-full rounded-md border px-3 py-2.5 text-type-body"
                          style={{
                            backgroundColor: "var(--surface)",
                            borderColor: "var(--border-strong)",
                            color: "var(--text)",
                          }}
                        />
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              className="bauhaus-btn-primary ui-transition min-h-11 shrink-0 cursor-pointer whitespace-nowrap rounded-md px-6 text-type-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50"
              type="button"
              onClick={() => void handleSubmit()}
              disabled={isBusy || answeredCount === 0}
            >
              {submitting ? "Grading..." : "Submit exam"}
            </button>
            {answeredCount === 0 && (
              <p className="text-type-sm m-0" style={{ color: "var(--muted)" }}>
                Answer at least 1 question before submitting
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
