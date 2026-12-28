import { useEffect, useState } from "react";
import { ArrowLeft, ArrowRight, Bookmark, Check, Volume2 } from "lucide-react";
import {
  getCurriculum,
  getImmersionDigest,
  getStages,
  getTtsUrl,
  promoteImmersionWords,
} from "../api/client";
import type {
  CurriculumResponse,
  ImmersionDigestResponse,
  ImmersionVocabWord,
  PracticeSource,
  StageSummary,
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

type StudyView = "grammar" | "vocab" | "videos";

interface LearnStudioProps {
  activeStage: string;
  onStageChange: (stage: string) => void;
  onStartPractice: (stage: string, source?: PracticeSource) => void;
}

function playTts(text: string): void {
  if (typeof Audio === "undefined" || !text.trim()) return;
  const audio = new Audio(getTtsUrl(text));
  void audio.play().catch(() => {
    // ignore autoplay or offline audio failures gracefully
  });
}

export function LearnStudio({
  activeStage,
  onStageChange,
  onStartPractice,
}: LearnStudioProps) {
  const [view, setView] = useState<StudyView>("grammar");
  const [curriculum, setCurriculum] = useState<CurriculumResponse | null>(null);
  const [stages, setStages] = useState<StageSummary[]>([]);
  const [lessonIndex, setLessonIndex] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [digest, setDigest] = useState<ImmersionDigestResponse | null>(null);
  const [digestLoading, setDigestLoading] = useState(false);
  const [digestError, setDigestError] = useState<string | null>(null);
  const [selectedVideoId, setSelectedVideoId] = useState<string>("");
  const [promotingTop, setPromotingTop] = useState(false);
  const [savingWordKey, setSavingWordKey] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void getStages()
      .then((list) => {
        if (!cancelled) setStages(list);
      })
      .catch(() => {
        // progress metadata is optional
      });
    return () => {
      cancelled = true;
    };
  }, [activeStage]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setLessonIndex(0);
    void getCurriculum(activeStage)
      .then((data) => {
        if (!cancelled) setCurriculum(data);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(
            err instanceof Error
              ? err.message
              : "Could not load stage lessons.",
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeStage]);

  useEffect(() => {
    if (view !== "videos") return;
    let cancelled = false;
    setDigestLoading(true);
    setDigestError(null);
    void getImmersionDigest(30, selectedVideoId || undefined)
      .then((data) => {
        if (!cancelled) setDigest(data);
      })
      .catch((err) => {
        if (!cancelled) {
          setDigestError(
            err instanceof Error
              ? err.message
              : "Could not load watched video vocabulary.",
          );
        }
      })
      .finally(() => {
        if (!cancelled) setDigestLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [view, selectedVideoId]);

  async function handleSaveVideoWord(word: ImmersionVocabWord) {
    const key = `${word.lemma}:${word.article}`;
    setSavingWordKey(key);
    setDigestError(null);
    try {
      const res = await promoteImmersionWords({
        words: [{ lemma: word.lemma, article: word.article }],
        stage_code: activeStage,
      });
      const vocabId = res.vocab_ids[0] ?? word.vocab_id;
      setDigest((prev) => {
        if (!prev) return prev;
        let savedDelta = 0;
        const words = prev.words.map((w) => {
          if (w.id !== word.id) return w;
          if (!w.already_saved) savedDelta = 1;
          return { ...w, already_saved: true, vocab_id: vocabId };
        });
        return {
          ...prev,
          saved_count: prev.saved_count + savedDelta,
          words,
        };
      });
    } catch (err) {
      setDigestError(
        err instanceof Error ? err.message : "Could not save this word.",
      );
    } finally {
      setSavingWordKey(null);
    }
  }

  async function handlePromoteTopAndPractice() {
    setPromotingTop(true);
    setDigestError(null);
    try {
      await promoteImmersionWords({ top_n: 10, stage_code: activeStage });
      onStartPractice(activeStage, "youtube");
    } catch (err) {
      setDigestError(
        err instanceof Error
          ? err.message
          : "Could not add top video words to practice.",
      );
    } finally {
      setPromotingTop(false);
    }
  }

  const stageSummary = stages.find((s) => s.code === activeStage);
  const concepts = curriculum?.concepts ?? [];
  const vocab = curriculum?.vocab ?? [];
  const activeLesson =
    concepts.length > 0
      ? concepts[Math.min(lessonIndex, concepts.length - 1)]
      : null;

  return (
    <div className="space-y-6">
      <div
        className="flex flex-wrap items-center justify-between gap-3 border-b pb-4"
        style={{ borderColor: "var(--border)" }}
      >
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <label
              htmlFor="learn-stage-select"
              className="text-type-sm font-medium"
              style={{ color: "var(--muted)" }}
            >
              Stage
            </label>
            <select
              id="learn-stage-select"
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

          <div
            className="inline-flex items-center gap-1 rounded-md border p-1"
            role="group"
            aria-label="Study view"
            style={{
              backgroundColor: "var(--surface-subtle)",
              borderColor: "var(--border)",
            }}
          >
            <button
              type="button"
              className={`ui-transition min-h-9 shrink-0 cursor-pointer whitespace-nowrap rounded px-3 text-type-sm font-medium ${view === "grammar" ? "bauhaus-btn-primary" : "border border-transparent"}`}
              aria-pressed={view === "grammar"}
              onClick={() => setView("grammar")}
              style={view === "grammar" ? undefined : { color: "var(--text)" }}
            >
              Grammar lessons
            </button>
            <button
              type="button"
              className={`ui-transition min-h-9 shrink-0 cursor-pointer whitespace-nowrap rounded px-3 text-type-sm font-medium ${view === "vocab" ? "bauhaus-btn-primary" : "border border-transparent"}`}
              aria-pressed={view === "vocab"}
              onClick={() => setView("vocab")}
              style={view === "vocab" ? undefined : { color: "var(--text)" }}
            >
              Vocabulary
            </button>
            <button
              type="button"
              className={`ui-transition min-h-9 shrink-0 cursor-pointer whitespace-nowrap rounded px-3 text-type-sm font-medium ${view === "videos" ? "bauhaus-btn-primary" : "border border-transparent"}`}
              aria-pressed={view === "videos"}
              onClick={() => setView("videos")}
              style={view === "videos" ? undefined : { color: "var(--text)" }}
            >
              From your videos
            </button>
          </div>
        </div>

        {view !== "videos" && (
          <button
            type="button"
            className="bauhaus-btn-primary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-md px-4 text-type-sm font-semibold"
            onClick={() => onStartPractice(activeStage)}
          >
            <span>Practice {activeStage}</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
      </div>

      {curriculum && view !== "videos" && (
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div className="space-y-0.5">
            <h1 className="text-type-heading font-semibold">
              {curriculum.stage.code}: {curriculum.stage.title_de}
            </h1>
            <p className="text-type-sm m-0" style={{ color: "var(--muted)" }}>
              {curriculum.stage.title_en} · {curriculum.stage.title_vi}
            </p>
          </div>
          {stageSummary && (
            <p
              className="text-type-sm m-0 tabular-nums"
              style={{ color: "var(--muted)" }}
            >
              {stageSummary.mastered_concepts}/{stageSummary.concept_count}{" "}
              mastered
            </p>
          )}
        </div>
      )}

      {error && view !== "videos" && (
        <p
          role="alert"
          className="status-err m-0 rounded-md border px-4 py-3 text-type-sm"
        >
          {error}
        </p>
      )}

      {loading && view !== "videos" && (
        <p className="text-type-body m-0" style={{ color: "var(--muted)" }}>
          Loading lessons for {activeStage}...
        </p>
      )}

      {!loading && !error && view === "grammar" && (
        <>
          {concepts.length === 0 ? (
            <p className="text-type-body m-0" style={{ color: "var(--muted)" }}>
              No grammar lessons found for {activeStage}.
            </p>
          ) : (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-[260px_1fr]">
              <nav aria-label="Lesson list" className="space-y-1">
                {concepts.map((concept, idx) => {
                  const selected = idx === lessonIndex;
                  return (
                    <button
                      className="ui-transition flex min-h-11 w-full shrink-0 cursor-pointer flex-col items-start gap-0.5 whitespace-nowrap rounded-md border-l-2 px-3 py-2 text-left"
                      key={concept.id}
                      type="button"
                      onClick={() => setLessonIndex(idx)}
                      aria-current={selected ? "true" : undefined}
                      style={{
                        borderLeftColor: selected
                          ? "var(--accent)"
                          : "var(--border)",
                        backgroundColor: selected
                          ? "var(--surface-subtle)"
                          : "transparent",
                        color: "var(--text)",
                      }}
                    >
                      <span className="max-w-full truncate text-type-sm font-semibold">
                        {concept.title_de}
                      </span>
                      <span
                        className="max-w-full truncate text-type-sm"
                        style={{ color: "var(--muted)" }}
                      >
                        {concept.title_en}
                      </span>
                    </button>
                  );
                })}
              </nav>

              {activeLesson && (
                <article
                  className="space-y-5 rounded-xl border p-5 sm:p-6"
                  style={{
                    backgroundColor: "var(--surface)",
                    borderColor: "var(--border)",
                  }}
                >
                  <div className="space-y-1">
                    <h2 className="text-type-heading font-semibold">
                      {activeLesson.title_de}
                    </h2>
                    <p className="text-type-body m-0 font-medium">
                      {activeLesson.title_en}
                    </p>
                    <p
                      className="text-type-sm m-0"
                      style={{ color: "var(--muted)" }}
                    >
                      {activeLesson.title_vi}
                    </p>
                  </div>

                  {activeLesson.formula && (
                    <div
                      className="rounded-lg border-l-2 px-4 py-3 text-type-body font-semibold"
                      style={{
                        backgroundColor: "var(--surface-subtle)",
                        borderLeftColor: "var(--accent)",
                        color: "var(--text)",
                      }}
                    >
                      {activeLesson.formula}
                    </div>
                  )}

                  <div className="space-y-2">
                    <p className="text-type-body m-0 max-w-[65ch]">
                      {activeLesson.explanation_en}
                    </p>
                    <p
                      className="text-type-sm m-0 max-w-[65ch]"
                      style={{ color: "var(--muted)" }}
                    >
                      {activeLesson.explanation_vi}
                    </p>
                  </div>

                  {activeLesson.examples.length > 0 && (
                    <div
                      className="space-y-2.5 border-t pt-4"
                      style={{ borderColor: "var(--border)" }}
                    >
                      <h3 className="text-type-sm font-semibold">Examples</h3>
                      <ul className="m-0 list-none space-y-2 p-0">
                        {activeLesson.examples.map((example, idx) => (
                          <li
                            key={`${activeLesson.id}-ex-${idx}`}
                            className="flex flex-wrap items-center justify-between gap-3 rounded-lg px-3.5 py-2.5"
                            style={{ backgroundColor: "var(--surface-subtle)" }}
                          >
                            <span className="text-type-body font-medium">
                              {example}
                            </span>
                            <button
                              className="bauhaus-btn-secondary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md px-3 text-type-sm font-medium"
                              type="button"
                              onClick={() => playTts(example)}
                              aria-label={`Listen to ${example}`}
                            >
                              <Volume2 className="h-4 w-4" aria-hidden="true" />
                              <span>Listen</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <div
                    className="flex flex-wrap items-center justify-between gap-3 border-t pt-4"
                    style={{ borderColor: "var(--border)" }}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        className="bauhaus-btn-secondary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md px-3.5 text-type-sm font-medium disabled:cursor-not-allowed disabled:opacity-50"
                        type="button"
                        onClick={() =>
                          setLessonIndex((i) => Math.max(0, i - 1))
                        }
                        disabled={lessonIndex === 0}
                      >
                        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                        <span>Previous lesson</span>
                      </button>
                      <button
                        className="bauhaus-btn-secondary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md px-3.5 text-type-sm font-medium disabled:cursor-not-allowed disabled:opacity-50"
                        type="button"
                        onClick={() =>
                          setLessonIndex((i) =>
                            Math.min(concepts.length - 1, i + 1),
                          )
                        }
                        disabled={lessonIndex >= concepts.length - 1}
                      >
                        <span>Next lesson</span>
                        <ArrowRight className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>

                    <button
                      className="bauhaus-btn-secondary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md px-4 text-type-sm font-semibold"
                      type="button"
                      onClick={() => onStartPractice(activeStage)}
                    >
                      <span>Practice this stage</span>
                    </button>
                  </div>
                </article>
              )}
            </div>
          )}
        </>
      )}

      {!loading && !error && view === "vocab" && (
        <>
          {vocab.length === 0 ? (
            <p className="text-type-body m-0" style={{ color: "var(--muted)" }}>
              No vocabulary items found for {activeStage}.
            </p>
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {vocab.map((item) => {
                const speakText = item.article
                  ? `${item.article} ${item.lemma}`
                  : item.lemma;
                return (
                  <article
                    key={item.id}
                    className="flex flex-col justify-between gap-3 rounded-xl border p-4"
                    style={{
                      backgroundColor: "var(--surface)",
                      borderColor: "var(--border)",
                    }}
                  >
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-baseline gap-2">
                            {item.article && (
                              <span
                                className={`rounded border px-1.5 py-0.5 text-type-sm font-semibold gender-${item.article}`}
                              >
                                {item.article}
                              </span>
                            )}
                            <span className="font-display text-type-body font-semibold">
                              {item.lemma}
                            </span>
                          </div>
                          {item.plural && (
                            <p
                              className="text-type-sm m-0"
                              style={{ color: "var(--muted)" }}
                            >
                              Plural: {item.plural}
                            </p>
                          )}
                        </div>
                        <button
                          className="bauhaus-btn-secondary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md px-3 text-type-sm font-medium"
                          type="button"
                          onClick={() => playTts(speakText)}
                          aria-label={`Listen to ${item.lemma}`}
                        >
                          <Volume2 className="h-4 w-4" aria-hidden="true" />
                          <span>Listen</span>
                        </button>
                      </div>

                      <div className="space-y-0.5">
                        <p className="text-type-body m-0">{item.en}</p>
                        <p
                          className="text-type-sm m-0"
                          style={{ color: "var(--muted)" }}
                        >
                          {item.vi}
                        </p>
                      </div>
                    </div>

                    {item.example_de && (
                      <div
                        className="space-y-0.5 border-t pt-2.5"
                        style={{ borderColor: "var(--border)" }}
                      >
                        <p className="text-type-sm m-0 font-medium">
                          {item.example_de}
                        </p>
                        {item.example_en && (
                          <p
                            className="text-type-sm m-0"
                            style={{ color: "var(--muted)" }}
                          >
                            {item.example_en}
                          </p>
                        )}
                        {item.example_vi && (
                          <p
                            className="text-type-sm m-0"
                            style={{ color: "var(--muted)" }}
                          >
                            {item.example_vi}
                          </p>
                        )}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </>
      )}

      {view === "videos" && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <h1 className="text-type-heading font-semibold">
                From your videos
              </h1>
              {digest && (
                <p
                  className="text-type-sm m-0 tabular-nums"
                  style={{ color: "var(--muted)" }}
                >
                  {digest.total_videos} videos watched ·{" "}
                  {digest.total_mined_words} words mined
                </p>
              )}
            </div>

            {digest && digest.total_mined_words > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                {digest.saved_count > 0 && (
                  <button
                    type="button"
                    className="bauhaus-btn-secondary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md px-3.5 text-type-sm font-medium"
                    onClick={() => onStartPractice(activeStage, "youtube")}
                  >
                    <span>Practice saved</span>
                  </button>
                )}
                <button
                  type="button"
                  className="bauhaus-btn-primary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-md px-4 text-type-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50"
                  onClick={() => void handlePromoteTopAndPractice()}
                  disabled={promotingTop}
                >
                  <span>
                    {promotingTop ? "Adding..." : "Add top 10 & practice"}
                  </span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            )}
          </div>

          {digestError && (
            <p
              role="alert"
              className="status-err m-0 rounded-md border px-4 py-3 text-type-sm"
            >
              {digestError}
            </p>
          )}

          {digest && digest.videos.length > 0 && (
            <div
              className="flex flex-wrap items-center gap-2"
              role="group"
              aria-label="Filter by video"
            >
              <button
                type="button"
                className={`ui-transition min-h-11 shrink-0 cursor-pointer whitespace-nowrap rounded-md border px-3 text-type-sm font-medium ${selectedVideoId === "" ? "bauhaus-btn-primary" : "bauhaus-btn-secondary"}`}
                aria-pressed={selectedVideoId === ""}
                onClick={() => setSelectedVideoId("")}
              >
                All videos
              </button>
              {digest.videos.map((vid) => {
                const label = vid.title.trim() || vid.video_id;
                const active = selectedVideoId === vid.video_id;
                return (
                  <button
                    key={vid.video_id}
                    type="button"
                    className={`ui-transition min-h-11 max-w-60 shrink-0 cursor-pointer truncate whitespace-nowrap rounded-md border px-3 text-type-sm font-medium ${active ? "bauhaus-btn-primary" : "bauhaus-btn-secondary"}`}
                    aria-pressed={active}
                    onClick={() => setSelectedVideoId(vid.video_id)}
                    title={label}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          )}

          {digestLoading && (
            <p className="text-type-body m-0" style={{ color: "var(--muted)" }}>
              Loading mined vocabulary...
            </p>
          )}

          {!digestLoading && digest && digest.total_mined_words === 0 && (
            <div
              className="rounded-xl border p-6"
              style={{
                backgroundColor: "var(--surface)",
                borderColor: "var(--border)",
              }}
            >
              <p
                className="text-type-body m-0 max-w-[65ch]"
                style={{ color: "var(--muted)" }}
              >
                Watch any German or English YouTube video with the
                DeutschCompanion extension enabled, and your encountered German
                vocabulary will appear here automatically.
              </p>
            </div>
          )}

          {!digestLoading && digest && digest.words.length > 0 && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {digest.words.map((word) => {
                const speakText = word.article
                  ? `${word.article} ${word.lemma}`
                  : word.lemma;
                const wordKey = `${word.lemma}:${word.article}`;
                const isSaving = savingWordKey === wordKey;
                return (
                  <article
                    key={`${word.id}-${word.lemma}-${word.article}`}
                    className="flex flex-col justify-between gap-3 rounded-xl border p-4"
                    style={{
                      backgroundColor: "var(--surface)",
                      borderColor: "var(--border)",
                    }}
                  >
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-baseline gap-2">
                            {word.article && (
                              <span
                                className={`rounded border px-1.5 py-0.5 text-type-sm font-semibold gender-${word.article}`}
                              >
                                {word.article}
                              </span>
                            )}
                            <span className="font-display text-type-body font-semibold">
                              {word.lemma}
                            </span>
                          </div>
                          {word.plural && (
                            <p
                              className="text-type-sm m-0"
                              style={{ color: "var(--muted)" }}
                            >
                              Plural: {word.plural}
                            </p>
                          )}
                          <p
                            className="text-type-sm m-0 tabular-nums"
                            style={{ color: "var(--muted)" }}
                          >
                            Seen {word.hit_count}× · {word.distinct_videos}{" "}
                            {word.distinct_videos === 1 ? "video" : "videos"}
                          </p>
                        </div>

                        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
                          <button
                            className="bauhaus-btn-secondary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md px-3 text-type-sm font-medium"
                            type="button"
                            onClick={() => playTts(speakText)}
                            aria-label={`Listen to ${word.lemma}`}
                          >
                            <Volume2 className="h-4 w-4" aria-hidden="true" />
                            <span>Listen</span>
                          </button>
                          <button
                            className={`ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md px-3 text-type-sm font-medium disabled:cursor-not-allowed disabled:opacity-60 ${word.already_saved ? "status-ok border" : "bauhaus-btn-secondary"}`}
                            type="button"
                            onClick={() => void handleSaveVideoWord(word)}
                            disabled={word.already_saved || isSaving}
                            aria-label={
                              word.already_saved
                                ? `Saved ${word.lemma}`
                                : `Save word ${word.lemma}`
                            }
                          >
                            {word.already_saved ? (
                              <>
                                <Check className="h-4 w-4" aria-hidden="true" />
                                <span>Saved</span>
                              </>
                            ) : (
                              <>
                                <Bookmark
                                  className="h-4 w-4"
                                  aria-hidden="true"
                                />
                                <span>
                                  {isSaving ? "Saving..." : "Save word"}
                                </span>
                              </>
                            )}
                          </button>
                        </div>
                      </div>

                      <div className="space-y-0.5">
                        {word.en && (
                          <p className="text-type-body m-0">{word.en}</p>
                        )}
                        {word.vi && (
                          <p
                            className="text-type-sm m-0"
                            style={{ color: "var(--muted)" }}
                          >
                            {word.vi}
                          </p>
                        )}
                      </div>
                    </div>

                    {word.example_de && (
                      <div
                        className="space-y-0.5 border-t pt-2.5"
                        style={{ borderColor: "var(--border)" }}
                      >
                        <p className="text-type-sm m-0 font-medium">
                          {word.example_de}
                        </p>
                        {word.example_en && (
                          <p
                            className="text-type-sm m-0"
                            style={{ color: "var(--muted)" }}
                          >
                            {word.example_en}
                          </p>
                        )}
                        {word.example_vi && (
                          <p
                            className="text-type-sm m-0"
                            style={{ color: "var(--muted)" }}
                          >
                            {word.example_vi}
                          </p>
                        )}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
