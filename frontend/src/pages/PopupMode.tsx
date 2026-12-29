import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Clock,
  Eye,
  RefreshCw,
  RotateCcw,
  Volume2,
  XCircle,
} from "lucide-react";
import {
  completeHabitQuiz,
  getCurriculum,
  getNextExercise,
  getPrefs,
  getTicker,
  recordWordEncounter,
  requestSnooze,
  submitExercise,
  updatePrefs,
} from "../api/client";
import { GermanAnnotatedText } from "../components/GermanAnnotatedText";
import { RandomTipSpotlight } from "../components/RandomTipSpotlight";
import { UmlautBar } from "../components/UmlautBar";
import { playGermanThenVietnameseTts, playGermanTts } from "../utils/tts";
import type {
  ExerciseResponse,
  ExerciseSubmitResponse,
  TickerItem,
  VocabItem,
} from "../types";

const REQUIRED_WORDS = 3;
const POPUP_EXERCISE_TYPES = [
  "article_gender",
  "grammar_cloze",
  "trilingual_translate",
] as const;

const WRITE_REP_STORAGE_KEY = "dc_write_rep_target";
const WRITE_REP_OPTIONS: ReadonlyArray<{ value: number; label: string }> = [
  { value: 1, label: "1x" },
  { value: 3, label: "3x" },
  { value: 5, label: "5x" },
  { value: 10, label: "10x" },
  { value: 0, label: "Unlimited" },
];

type PopupTab = "learn" | "quick";
type MiniStep = "teach" | "remember" | "exercise";
type TypedMatchStatus =
  "exact" | "missing_article" | "case_mismatch" | "mismatch";

function loadWriteRepTarget(): number {
  try {
    const raw = window.localStorage.getItem(WRITE_REP_STORAGE_KEY);
    if (raw === null) return 1;
    const parsed = Number(raw);
    if (WRITE_REP_OPTIONS.some((opt) => opt.value === parsed)) {
      return parsed;
    }
  } catch {
    // ignore storage errors
  }
  return 1;
}

function getExpectedVocabText(word: VocabItem): string {
  return word.article ? `${word.article} ${word.lemma}` : word.lemma;
}

function checkTypedVocabMatch(
  typed: string,
  word: VocabItem,
): TypedMatchStatus {
  const expected = getExpectedVocabText(word);
  const normalized = typed.trim().replace(/\s+/g, " ");
  if (!normalized) return "mismatch";
  if (normalized === expected) return "exact";
  if (word.article && normalized.toLowerCase() === word.lemma.toLowerCase()) {
    return "missing_article";
  }
  if (normalized.toLowerCase() === expected.toLowerCase()) {
    return "case_mismatch";
  }
  return "mismatch";
}

function getPosHint(pos: string): string {
  const normalized = (pos || "noun").toLowerCase();
  if (normalized === "noun") return "Noun: include der/die/das";
  if (normalized === "verb") return "Verb";
  if (normalized === "adjective") return "Adjective";
  if (normalized === "adverb") return "Adverb";
  return normalized;
}

interface PopupModeProps {
  activeStage: string;
}

export function PopupMode({ activeStage }: PopupModeProps) {
  const [mode, setMode] = useState<PopupTab>("learn");
  const [ticker, setTicker] = useState<TickerItem | null>(null);
  const [completedCount, setCompletedCount] = useState(0);
  const [snoozeMessage, setSnoozeMessage] = useState<string | null>(null);
  const [snoozeAccepted, setSnoozeAccepted] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Quick check / Step 3 exercise state
  const [exercise, setExercise] = useState<ExerciseResponse | null>(null);
  const [answer, setAnswer] = useState("");
  const [result, setResult] = useState<ExerciseSubmitResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  // Learn 3 words (1. Teach -> 2. Remember -> 3. Exercise) state
  const [stageVocab, setStageVocab] = useState<VocabItem[]>([]);
  const [vocabLoading, setVocabLoading] = useState(false);
  const [roundOffset, setRoundOffset] = useState(0);
  const [miniStep, setMiniStep] = useState<MiniStep>("teach");
  const [teachIndex, setTeachIndex] = useState(0);
  const [recallQueue, setRecallQueue] = useState<VocabItem[]>([]);
  const [rememberedIds, setRememberedIds] = useState<string[]>([]);
  const [revealed, setRevealed] = useState(false);
  const [savingRecall, setSavingRecall] = useState(false);

  const [repTarget, setRepTarget] = useState<number>(() =>
    loadWriteRepTarget(),
  );
  const [teachTyped, setTeachTyped] = useState("");
  const [teachRepCount, setTeachRepCount] = useState(0);
  const [rememberTyped, setRememberTyped] = useState("");
  const [rememberPostTyped, setRememberPostTyped] = useState("");
  const [rememberRepCount, setRememberRepCount] = useState(0);
  const [rememberHint, setRememberHint] = useState<string | null>(null);
  const [rememberBanner, setRememberBanner] = useState<{
    kind: "ok" | "warn";
    text: string;
  } | null>(null);

  const teachInputRef = useRef<HTMLInputElement>(null);
  const rememberInputRef = useRef<HTMLInputElement>(null);
  const rememberPostInputRef = useRef<HTMLInputElement>(null);
  const recordedEncounterIdsRef = useRef<Set<string>>(new Set());
  const repTargetDirtyRef = useRef(false);

  const roundWords: VocabItem[] = (() => {
    if (stageVocab.length === 0) return [];
    const target = Math.min(REQUIRED_WORDS, stageVocab.length);
    const start = roundOffset % stageVocab.length;
    const out: VocabItem[] = [];
    for (let i = 0; i < target; i++) {
      out.push(stageVocab[(start + i) % stageVocab.length]);
    }
    return out;
  })();

  const roundWordIds = roundWords.map((w) => w.id);
  const activeTeachWord =
    roundWords.length > 0
      ? roundWords[Math.min(teachIndex, roundWords.length - 1)]
      : null;
  const activeRecallWord = recallQueue.length > 0 ? recallQueue[0] : null;

  const resetMiniRound = useCallback(() => {
    setMiniStep("teach");
    setTeachIndex(0);
    setRecallQueue([]);
    setRememberedIds([]);
    setRevealed(false);
    setTeachTyped("");
    setTeachRepCount(0);
    setRememberTyped("");
    setRememberPostTyped("");
    setRememberRepCount(0);
    setRememberHint(null);
    setRememberBanner(null);
    setExercise(null);
    setResult(null);
    setAnswer("");
  }, []);

  const loadTicker = useCallback(async () => {
    try {
      const next = await getTicker();
      setTicker(next);
    } catch {
      // keep popup usable even if ticker endpoint fails
    }
  }, []);

  const loadCurriculum = useCallback(async () => {
    setVocabLoading(true);
    setError(null);
    try {
      const data = await getCurriculum(activeStage);
      setStageVocab(data.vocab ?? []);
      setRoundOffset(0);
      resetMiniRound();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not load stage words.",
      );
    } finally {
      setVocabLoading(false);
    }
  }, [activeStage, resetMiniRound]);

  const loadExercise = useCallback(
    async (scopedVocabIds?: string[]) => {
      setLoading(true);
      setError(null);
      setResult(null);
      setAnswer("");
      try {
        const next =
          scopedVocabIds && scopedVocabIds.length > 0
            ? await getNextExercise(
                activeStage,
                "practice",
                [...POPUP_EXERCISE_TYPES],
                "stage",
                scopedVocabIds,
              )
            : await getNextExercise(activeStage, "practice", [
                ...POPUP_EXERCISE_TYPES,
              ]);
        setExercise(next);
      } catch (err) {
        setError(
          err instanceof Error ? err.message : "Could not load exercise.",
        );
      } finally {
        setLoading(false);
      }
    },
    [activeStage],
  );

  useEffect(() => {
    void loadTicker();
  }, [loadTicker]);

  useEffect(() => {
    let cancelled = false;
    void getPrefs()
      .then((prefs) => {
        if (cancelled || repTargetDirtyRef.current || !prefs) return;
        const val = Number(prefs.write_rep_target);
        if (WRITE_REP_OPTIONS.some((opt) => opt.value === val)) {
          setRepTarget(val);
          try {
            window.localStorage.setItem(WRITE_REP_STORAGE_KEY, String(val));
          } catch {
            // ignore storage errors
          }
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    void loadCurriculum();
  }, [loadCurriculum]);

  useEffect(() => {
    if (mode === "quick") {
      void loadExercise();
    }
  }, [mode, loadExercise]);

  useEffect(() => {
    setTeachTyped("");
    setTeachRepCount(0);
  }, [activeTeachWord?.id]);

  useEffect(() => {
    if (mode !== "learn" || miniStep !== "teach" || !activeTeachWord) return;
    if (recordedEncounterIdsRef.current.has(activeTeachWord.id)) return;
    recordedEncounterIdsRef.current.add(activeTeachWord.id);
    void recordWordEncounter({
      vocab_ids: [activeTeachWord.id],
      source: "popup",
    }).catch(() => undefined);
  }, [mode, miniStep, activeTeachWord]);

  function insertInto(
    char: string,
    value: string,
    setValue: (next: string) => void,
    inputEl: HTMLInputElement | null,
  ) {
    if (!inputEl) {
      setValue(value + char);
      return;
    }
    const start = inputEl.selectionStart ?? value.length;
    const end = inputEl.selectionEnd ?? value.length;
    const next = value.slice(0, start) + char + value.slice(end);
    setValue(next);
    requestAnimationFrame(() => {
      inputEl.focus();
      inputEl.setSelectionRange(start + char.length, start + char.length);
    });
  }

  function handleChangeRepTarget(next: number) {
    repTargetDirtyRef.current = true;
    setRepTarget(next);
    try {
      window.localStorage.setItem(WRITE_REP_STORAGE_KEY, String(next));
    } catch {
      // ignore storage errors
    }
    void updatePrefs({ write_rep_target: next }).catch(() => undefined);
  }

  function handleLogTeachRep(expected: string, vi?: string) {
    setTeachRepCount((c) => c + 1);
    playGermanThenVietnameseTts(expected, vi ?? activeTeachWord?.vi, 1.0);
    setTeachTyped("");
    requestAnimationFrame(() => teachInputRef.current?.focus());
  }

  function handleLogRememberRep(expected: string, vi?: string) {
    setRememberRepCount((c) => c + 1);
    playGermanThenVietnameseTts(expected, vi ?? activeRecallWord?.vi, 1.0);
    setRememberPostTyped("");
    requestAnimationFrame(() => rememberPostInputRef.current?.focus());
  }

  function handleNextRound() {
    if (stageVocab.length === 0) return;
    setRoundOffset((prev) => (prev + REQUIRED_WORDS) % stageVocab.length);
    resetMiniRound();
  }

  function handleStartMemoryCheck() {
    if (roundWords.length === 0) return;
    setRecallQueue([...roundWords]);
    setRememberedIds([]);
    setRevealed(false);
    setRememberTyped("");
    setRememberPostTyped("");
    setRememberRepCount(0);
    setRememberHint(null);
    setRememberBanner(null);
    setMiniStep("remember");
  }

  function handleCheckRememberAnswer() {
    if (!activeRecallWord) return;
    const expected = getExpectedVocabText(activeRecallWord);
    const trimmed = rememberTyped.trim().replace(/\s+/g, " ");
    if (!trimmed) {
      setRememberHint("Type the German word first, or click Reveal.");
      return;
    }
    const status = checkTypedVocabMatch(trimmed, activeRecallWord);
    if (status === "exact") {
      setRememberHint(null);
      setRememberRepCount(1);
      setRememberBanner({
        kind: "ok",
        text: `Typed from memory: ${expected}!`,
      });
      setRevealed(true);
      playGermanThenVietnameseTts(expected, activeRecallWord.vi, 1.0);
      return;
    }
    if (status === "missing_article") {
      setRememberHint(
        `Good: include the article too: ${activeRecallWord.article} ${activeRecallWord.lemma}`,
      );
      return;
    }
    if (status === "case_mismatch") {
      setRememberHint(`Almost! Capitalize German nouns: ${expected}`);
      return;
    }
    setRememberHint(null);
    setRememberBanner({
      kind: "warn",
      text: `You typed '${trimmed}': answer is ${expected}`,
    });
    setRevealed(true);
  }

  function handleAskAgain() {
    if (recallQueue.length === 0) return;
    const [current, ...rest] = recallQueue;
    setRecallQueue([...rest, current]);
    setRevealed(false);
    setRememberTyped("");
    setRememberPostTyped("");
    setRememberRepCount(0);
    setRememberHint(null);
    setRememberBanner(null);
  }

  async function handleRemembered() {
    if (recallQueue.length === 0 || savingRecall) return;
    const [current, ...rest] = recallQueue;
    setSavingRecall(true);
    setError(null);
    try {
      const res = await completeHabitQuiz({
        vocab_ids: [current.id],
        correct_count: 1,
        source: "popup",
      });
      setCompletedCount(res.words_completed_since_snooze);
    } catch {
      setCompletedCount((c) => c + 1);
    } finally {
      setSavingRecall(false);
    }

    setRememberedIds((prev) =>
      prev.includes(current.id) ? prev : [...prev, current.id],
    );
    setRecallQueue(rest);
    setRevealed(false);
    setRememberTyped("");
    setRememberPostTyped("");
    setRememberRepCount(0);
    setRememberHint(null);
    setRememberBanner(null);
    if (rest.length === 0) {
      setMiniStep("exercise");
      void loadExercise(roundWordIds);
    }
  }

  async function handleSubmitExercise() {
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
      if (res.correct && mode === "quick") {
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

  function renderExercisePanel(scopedIds?: string[]) {
    if (loading && !exercise) {
      return (
        <p className="text-type-sm m-0" style={{ color: "var(--muted)" }}>
          Loading...
        </p>
      );
    }
    if (!exercise) return null;
    return (
      <div className="space-y-4">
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
                  void handleSubmitExercise();
                }
              }}
              placeholder="Type in German..."
              className="min-h-11 w-full rounded-md border px-3 text-type-body disabled:opacity-60"
              style={{
                backgroundColor: "var(--surface)",
                borderColor: "var(--border-strong)",
                color: "var(--text)",
              }}
            />
            <UmlautBar
              onInsert={(char) =>
                insertInto(char, answer, setAnswer, inputRef.current)
              }
            />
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
            onClick={() => void handleSubmitExercise()}
            disabled={submitting || result !== null || !answer.trim()}
          >
            Check answer
          </button>
          <button
            className="bauhaus-btn-secondary ui-transition min-h-11 shrink-0 cursor-pointer whitespace-nowrap rounded-md px-4 text-type-sm font-medium disabled:cursor-not-allowed disabled:opacity-50"
            type="button"
            onClick={() => void loadExercise(scopedIds)}
            disabled={loading}
          >
            Next
          </button>
          {scopedIds && (
            <button
              className="bauhaus-btn-secondary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md px-3.5 text-type-sm font-medium"
              type="button"
              onClick={handleNextRound}
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              <span>Next 3 words</span>
            </button>
          )}
        </div>
      </div>
    );
  }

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
            aria-label="Next ticker word"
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
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div
            className="inline-flex items-center gap-0.5 rounded-md border p-1"
            role="group"
            aria-label="Popup mode"
            style={{
              backgroundColor: "var(--surface-subtle)",
              borderColor: "var(--border)",
            }}
          >
            <button
              type="button"
              className={`ui-transition min-h-9 shrink-0 cursor-pointer whitespace-nowrap rounded px-2.5 text-type-sm font-medium ${mode === "learn" ? "bauhaus-btn-primary" : "border border-transparent"}`}
              aria-pressed={mode === "learn"}
              onClick={() => setMode("learn")}
              style={mode === "learn" ? undefined : { color: "var(--text)" }}
            >
              Learn 3 words
            </button>
            <button
              type="button"
              className={`ui-transition min-h-9 shrink-0 cursor-pointer whitespace-nowrap rounded px-2.5 text-type-sm font-medium ${mode === "quick" ? "bauhaus-btn-primary" : "border border-transparent"}`}
              aria-pressed={mode === "quick"}
              onClick={() => setMode("quick")}
              style={mode === "quick" ? undefined : { color: "var(--text)" }}
            >
              Quick check
            </button>
          </div>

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

        {mode === "quick" ? (
          <>
            <h1 className="text-type-body font-semibold">Quick 3-word check</h1>
            {renderExercisePanel()}
          </>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <ol
                aria-label="Mini-lesson steps"
                className="m-0 flex list-none flex-wrap items-center gap-1.5 p-0"
              >
                {(
                  [
                    { id: "teach", label: "1. Teach" },
                    { id: "remember", label: "2. Remember" },
                    { id: "exercise", label: "3. Exercise" },
                  ] as const
                ).map((step) => {
                  const active = step.id === miniStep;
                  return (
                    <li
                      key={step.id}
                      aria-current={active ? "step" : undefined}
                      className="text-type-sm font-semibold"
                      style={{
                        color: active ? "var(--accent)" : "var(--muted)",
                      }}
                    >
                      {step.id !== "teach" && (
                        <span
                          aria-hidden="true"
                          className="mr-1.5"
                          style={{ color: "var(--border-strong)" }}
                        >
                          ·
                        </span>
                      )}
                      {step.label}
                    </li>
                  );
                })}
              </ol>

              <button
                type="button"
                className="bauhaus-btn-secondary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md px-3 text-type-sm font-medium disabled:cursor-not-allowed disabled:opacity-50"
                onClick={handleNextRound}
                disabled={stageVocab.length <= REQUIRED_WORDS}
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Next 3 words</span>
              </button>
            </div>

            {vocabLoading && roundWords.length === 0 ? (
              <p className="text-type-sm m-0" style={{ color: "var(--muted)" }}>
                Loading words for {activeStage}...
              </p>
            ) : roundWords.length === 0 ? (
              <p className="text-type-sm m-0" style={{ color: "var(--muted)" }}>
                No vocabulary items found for {activeStage}.
              </p>
            ) : miniStep === "teach" && activeTeachWord ? (
              (() => {
                const expected = getExpectedVocabText(activeTeachWord);
                const status = teachTyped.trim()
                  ? checkTypedVocabMatch(teachTyped, activeTeachWord)
                  : null;
                const nextLabel =
                  teachIndex < roundWords.length - 1
                    ? "next word"
                    : "memory check";
                const goalReached = repTarget > 0 && teachRepCount >= repTarget;
                const isSingleDefault = repTarget === 1 && teachRepCount === 0;
                const advanceTeach = () => {
                  if (teachIndex < roundWords.length - 1) {
                    setTeachIndex((i) => i + 1);
                  } else {
                    handleStartMemoryCheck();
                  }
                };

                return (
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p
                        className="text-type-sm m-0 font-medium tabular-nums"
                        style={{ color: "var(--muted)" }}
                      >
                        Word {teachIndex + 1} of {roundWords.length}
                      </p>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          className="bauhaus-btn-secondary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md px-3 text-type-sm font-medium"
                          onClick={() => playGermanTts(expected, 1.0)}
                        >
                          <Volume2 className="h-4 w-4" aria-hidden="true" />
                          <span>Listen</span>
                        </button>
                        <button
                          type="button"
                          className="bauhaus-btn-secondary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center whitespace-nowrap rounded-md px-3 text-type-sm font-medium"
                          onClick={() => playGermanTts(expected, 0.75)}
                        >
                          <span>Slow</span>
                        </button>
                      </div>
                    </div>

                    <div className="space-y-1">
                      <div className="flex flex-wrap items-baseline gap-2">
                        {activeTeachWord.article ? (
                          <span
                            className={`rounded border px-2 py-0.5 text-type-sm font-semibold gender-${activeTeachWord.article}`}
                          >
                            {activeTeachWord.article}
                          </span>
                        ) : (
                          <span
                            className="text-type-sm font-medium"
                            style={{ color: "var(--muted)" }}
                          >
                            {activeTeachWord.pos}
                          </span>
                        )}
                        <h1 className="font-display text-type-heading font-bold">
                          {activeTeachWord.lemma}
                        </h1>
                      </div>
                      {activeTeachWord.plural && (
                        <p
                          className="text-type-sm m-0"
                          style={{ color: "var(--muted)" }}
                        >
                          Plural: {activeTeachWord.plural}
                        </p>
                      )}
                    </div>

                    <div
                      className="space-y-0.5 border-t pt-3"
                      style={{ borderColor: "var(--border)" }}
                    >
                      <p className="text-type-body m-0 font-semibold">
                        {activeTeachWord.en}
                      </p>
                      <p
                        className="text-type-sm m-0"
                        style={{ color: "var(--muted)" }}
                      >
                        {activeTeachWord.vi}
                      </p>
                    </div>

                    {activeTeachWord.example_de && (
                      <div
                        className="space-y-0.5 rounded-md px-3 py-2.5"
                        style={{ backgroundColor: "var(--surface-subtle)" }}
                      >
                        <p className="text-type-sm m-0 font-medium">
                          {activeTeachWord.example_de}
                        </p>
                        {activeTeachWord.example_en && (
                          <p
                            className="text-type-sm m-0"
                            style={{ color: "var(--muted)" }}
                          >
                            {activeTeachWord.example_en}
                          </p>
                        )}
                        {activeTeachWord.example_vi && (
                          <p
                            className="text-type-sm m-0"
                            style={{ color: "var(--muted)" }}
                          >
                            {activeTeachWord.example_vi}
                          </p>
                        )}
                      </div>
                    )}

                    <div
                      className="space-y-2 border-t pt-3"
                      style={{ borderColor: "var(--border)" }}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label
                          htmlFor="popup-teach-write-input"
                          className="block text-type-sm font-medium"
                          style={{ color: "var(--muted)" }}
                        >
                          {repTarget === 1
                            ? "Type it once to remember"
                            : "Type it to remember"}
                        </label>
                        <div className="flex items-center gap-1.5">
                          <label
                            htmlFor="popup-rep-target"
                            className="text-type-sm font-medium whitespace-nowrap"
                            style={{ color: "var(--muted)" }}
                          >
                            Reps
                          </label>
                          <select
                            id="popup-rep-target"
                            value={repTarget}
                            onChange={(e) =>
                              handleChangeRepTarget(Number(e.target.value))
                            }
                            className="min-h-11 cursor-pointer rounded-md border px-2 text-type-sm font-medium"
                            style={{
                              backgroundColor: "var(--surface)",
                              borderColor: "var(--border-strong)",
                              color: "var(--text)",
                            }}
                          >
                            {WRITE_REP_OPTIONS.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        <input
                          ref={teachInputRef}
                          id="popup-teach-write-input"
                          type="text"
                          value={teachTyped}
                          onChange={(e) => setTeachTyped(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key !== "Enter") return;
                            if (status === "exact") {
                              e.preventDefault();
                              if (isSingleDefault) {
                                advanceTeach();
                              } else {
                                handleLogTeachRep(expected);
                              }
                            } else if (!teachTyped.trim() && goalReached) {
                              e.preventDefault();
                              advanceTeach();
                            }
                          }}
                          placeholder={`Type "${expected}"`}
                          autoComplete="off"
                          className="min-h-11 min-w-0 flex-1 rounded-md border px-3 text-type-body"
                          style={{
                            backgroundColor: "var(--surface)",
                            borderColor: "var(--border-strong)",
                            color: "var(--text)",
                          }}
                        />
                        <button
                          type="button"
                          className="bauhaus-btn-secondary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center whitespace-nowrap rounded-md px-3 text-type-sm font-medium disabled:cursor-not-allowed disabled:opacity-50"
                          disabled={status !== "exact"}
                          onClick={() => handleLogTeachRep(expected)}
                        >
                          Log rep
                        </button>
                      </div>

                      <UmlautBar
                        onInsert={(char) =>
                          insertInto(
                            char,
                            teachTyped,
                            setTeachTyped,
                            teachInputRef.current,
                          )
                        }
                      />

                      {(repTarget !== 1 || teachRepCount > 0) && (
                        <p
                          role="status"
                          className="text-type-sm m-0 tabular-nums"
                          style={{
                            color: goalReached
                              ? "var(--accent)"
                              : "var(--muted)",
                          }}
                        >
                          {repTarget === 0
                            ? `${teachRepCount} reps typed`
                            : goalReached
                              ? `Goal reached (${teachRepCount} / ${repTarget} reps). Press Enter for ${nextLabel}`
                              : `${teachRepCount} / ${repTarget} reps`}
                        </p>
                      )}

                      {status === "exact" && (
                        <p
                          role="status"
                          className="status-ok m-0 rounded-md border px-3 py-2 text-type-sm"
                        >
                          {isSingleDefault
                            ? `Matched: ${expected}. Press Enter for ${nextLabel}`
                            : `Matched: ${expected}. Press Enter to log rep`}
                        </p>
                      )}
                      {status === "missing_article" && (
                        <p
                          role="status"
                          className="m-0 text-type-sm"
                          style={{ color: "var(--muted)" }}
                        >
                          Include the article too: {expected}
                        </p>
                      )}
                      {status === "case_mismatch" && (
                        <p
                          role="status"
                          className="m-0 text-type-sm"
                          style={{ color: "var(--muted)" }}
                        >
                          Almost! Capitalize German nouns: {expected}
                        </p>
                      )}
                    </div>

                    <div
                      className="flex flex-wrap items-center justify-between gap-2 border-t pt-3"
                      style={{ borderColor: "var(--border)" }}
                    >
                      <button
                        type="button"
                        className="bauhaus-btn-secondary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-md px-3.5 text-type-sm font-medium disabled:cursor-not-allowed disabled:opacity-50"
                        onClick={() => setTeachIndex((i) => Math.max(0, i - 1))}
                        disabled={teachIndex === 0}
                      >
                        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                        <span>Previous</span>
                      </button>

                      {teachIndex < roundWords.length - 1 ? (
                        <button
                          type="button"
                          className="bauhaus-btn-primary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-md px-4 text-type-sm font-semibold"
                          onClick={() => setTeachIndex((i) => i + 1)}
                        >
                          <span>Next word</span>
                          <ArrowRight className="h-4 w-4" aria-hidden="true" />
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="bauhaus-btn-primary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-md px-4 text-type-sm font-semibold"
                          onClick={handleStartMemoryCheck}
                        >
                          <span>Start memory check</span>
                          <ArrowRight className="h-4 w-4" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })()
            ) : miniStep === "remember" && activeRecallWord ? (
              (() => {
                const expected = getExpectedVocabText(activeRecallWord);
                const postStatus = rememberPostTyped.trim()
                  ? checkTypedVocabMatch(rememberPostTyped, activeRecallWord)
                  : null;
                const goalReached =
                  repTarget > 0 && rememberRepCount >= repTarget;
                const showPostInput =
                  rememberBanner?.kind !== "ok" || repTarget !== 1;
                const canMarkRemembered =
                  repTarget === 1 || repTarget === 0
                    ? rememberBanner?.kind === "ok" ||
                      postStatus === "exact" ||
                      rememberRepCount >= 1
                    : goalReached;

                return (
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p
                        className="text-type-sm m-0 font-medium tabular-nums"
                        style={{ color: "var(--muted)" }}
                      >
                        {rememberedIds.length} of {roundWords.length} remembered
                        · {recallQueue.length} left
                      </p>
                      <span
                        className="text-type-sm font-medium"
                        style={{ color: "var(--muted)" }}
                      >
                        {getPosHint(activeRecallWord.pos)}
                      </span>
                    </div>

                    <div className="space-y-0.5">
                      <h1 className="text-type-heading font-bold">
                        {activeRecallWord.en}
                      </h1>
                      <p
                        className="text-type-sm m-0"
                        style={{ color: "var(--muted)" }}
                      >
                        {activeRecallWord.vi}
                      </p>
                    </div>

                    {revealed ? (
                      <div
                        className="space-y-3 border-t pt-3"
                        style={{ borderColor: "var(--border)" }}
                      >
                        {rememberBanner && (
                          <p
                            role="status"
                            className={`${rememberBanner.kind === "ok" ? "status-ok" : "status-err"} m-0 rounded-md border px-3 py-2 text-type-sm`}
                          >
                            {rememberBanner.text}
                          </p>
                        )}

                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="space-y-0.5">
                            <div className="flex flex-wrap items-baseline gap-2">
                              {activeRecallWord.article && (
                                <span
                                  className={`rounded border px-2 py-0.5 text-type-sm font-semibold gender-${activeRecallWord.article}`}
                                >
                                  {activeRecallWord.article}
                                </span>
                              )}
                              <span className="font-display text-type-heading font-bold">
                                {activeRecallWord.lemma}
                              </span>
                            </div>
                            {activeRecallWord.plural && (
                              <p
                                className="text-type-sm m-0"
                                style={{ color: "var(--muted)" }}
                              >
                                Plural: {activeRecallWord.plural}
                              </p>
                            )}
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              className="bauhaus-btn-secondary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-md px-3 text-type-sm font-medium"
                              onClick={() => playGermanTts(expected, 1.0)}
                            >
                              <Volume2 className="h-4 w-4" aria-hidden="true" />
                              <span>Listen</span>
                            </button>
                            <button
                              type="button"
                              className="bauhaus-btn-secondary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center whitespace-nowrap rounded-md px-3 text-type-sm font-medium"
                              onClick={() => playGermanTts(expected, 0.75)}
                            >
                              <span>Slow</span>
                            </button>
                          </div>
                        </div>

                        {activeRecallWord.example_de && (
                          <div
                            className="space-y-0.5 rounded-md px-3 py-2"
                            style={{ backgroundColor: "var(--surface-subtle)" }}
                          >
                            <p className="text-type-sm m-0 font-medium">
                              {activeRecallWord.example_de}
                            </p>
                            {activeRecallWord.example_en && (
                              <p
                                className="text-type-sm m-0"
                                style={{ color: "var(--muted)" }}
                              >
                                {activeRecallWord.example_en}
                              </p>
                            )}
                          </div>
                        )}

                        {showPostInput && (
                          <div
                            className="space-y-2 border-t pt-3"
                            style={{ borderColor: "var(--border)" }}
                          >
                            <label
                              htmlFor="popup-remember-post-input"
                              className="block text-type-sm font-medium"
                              style={{ color: "var(--muted)" }}
                            >
                              {repTarget === 1
                                ? `Write it down once (${expected})`
                                : `Write reps (${expected})`}
                            </label>
                            <div className="flex items-center gap-2">
                              <input
                                ref={rememberPostInputRef}
                                id="popup-remember-post-input"
                                type="text"
                                value={rememberPostTyped}
                                onChange={(e) =>
                                  setRememberPostTyped(e.target.value)
                                }
                                onKeyDown={(e) => {
                                  if (e.key !== "Enter") return;
                                  if (postStatus === "exact") {
                                    e.preventDefault();
                                    if (
                                      repTarget === 1 &&
                                      rememberRepCount === 0
                                    ) {
                                      void handleRemembered();
                                    } else {
                                      handleLogRememberRep(expected);
                                    }
                                  } else if (
                                    !rememberPostTyped.trim() &&
                                    goalReached
                                  ) {
                                    e.preventDefault();
                                    void handleRemembered();
                                  }
                                }}
                                placeholder={`Type "${expected}"`}
                                autoComplete="off"
                                className="min-h-11 min-w-0 flex-1 rounded-md border px-3 text-type-body"
                                style={{
                                  backgroundColor: "var(--surface)",
                                  borderColor: "var(--border-strong)",
                                  color: "var(--text)",
                                }}
                              />
                              <button
                                type="button"
                                className="bauhaus-btn-secondary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center whitespace-nowrap rounded-md px-3 text-type-sm font-medium disabled:cursor-not-allowed disabled:opacity-50"
                                disabled={postStatus !== "exact"}
                                onClick={() => handleLogRememberRep(expected)}
                              >
                                Log rep
                              </button>
                            </div>
                            <UmlautBar
                              onInsert={(char) =>
                                insertInto(
                                  char,
                                  rememberPostTyped,
                                  setRememberPostTyped,
                                  rememberPostInputRef.current,
                                )
                              }
                            />
                            {postStatus === "missing_article" && (
                              <p
                                role="status"
                                className="m-0 text-type-sm"
                                style={{ color: "var(--muted)" }}
                              >
                                Include the article too: {expected}
                              </p>
                            )}
                            {postStatus === "case_mismatch" && (
                              <p
                                role="status"
                                className="m-0 text-type-sm"
                                style={{ color: "var(--muted)" }}
                              >
                                Almost! Capitalize German nouns: {expected}
                              </p>
                            )}
                          </div>
                        )}

                        <div className="flex flex-wrap gap-2 pt-1">
                          <button
                            type="button"
                            className="bauhaus-btn-secondary ui-transition min-h-11 shrink-0 cursor-pointer whitespace-nowrap rounded-md px-3.5 text-type-sm font-medium"
                            onClick={handleAskAgain}
                          >
                            Ask again
                          </button>
                          <button
                            type="button"
                            disabled={!canMarkRemembered || savingRecall}
                            className="bauhaus-btn-primary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md px-4 text-type-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50"
                            onClick={() => void handleRemembered()}
                          >
                            <Check className="h-4 w-4" aria-hidden="true" />
                            <span>I remember it</span>
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div
                        className="space-y-3 border-t pt-3"
                        style={{ borderColor: "var(--border)" }}
                      >
                        <label
                          htmlFor="popup-remember-input"
                          className="block text-type-sm font-medium"
                          style={{ color: "var(--muted)" }}
                        >
                          Type the German word from memory
                        </label>
                        <input
                          ref={rememberInputRef}
                          id="popup-remember-input"
                          type="text"
                          value={rememberTyped}
                          onChange={(e) => {
                            setRememberTyped(e.target.value);
                            if (rememberHint) setRememberHint(null);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              handleCheckRememberAnswer();
                            }
                          }}
                          placeholder="Type the German word..."
                          autoComplete="off"
                          className="min-h-11 w-full rounded-md border px-3 text-type-body"
                          style={{
                            backgroundColor: "var(--surface)",
                            borderColor: "var(--border-strong)",
                            color: "var(--text)",
                          }}
                        />
                        <UmlautBar
                          onInsert={(char) =>
                            insertInto(
                              char,
                              rememberTyped,
                              setRememberTyped,
                              rememberInputRef.current,
                            )
                          }
                        />
                        {rememberHint && (
                          <p
                            role="status"
                            className="m-0 text-type-sm"
                            style={{ color: "var(--muted)" }}
                          >
                            {rememberHint}
                          </p>
                        )}
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            className="bauhaus-btn-primary ui-transition min-h-11 shrink-0 cursor-pointer whitespace-nowrap rounded-md px-4 text-type-sm font-semibold"
                            onClick={handleCheckRememberAnswer}
                          >
                            Check
                          </button>
                          <button
                            type="button"
                            className="bauhaus-btn-secondary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md px-3.5 text-type-sm font-medium"
                            onClick={() => {
                              setRememberHint(null);
                              setRememberBanner(null);
                              setRevealed(true);
                            }}
                          >
                            <Eye className="h-4 w-4" aria-hidden="true" />
                            <span>Reveal</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()
            ) : (
              <div className="space-y-3">
                <h1 className="text-type-body font-semibold">
                  Final check on your 3 words
                </h1>
                {renderExercisePanel(roundWordIds)}
              </div>
            )}
          </div>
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
