import { useEffect, useRef, useState } from "react";
import { CheckCircle2, Lock, Unlock } from "lucide-react";
import { getCurriculum, getStages } from "../api/client";
import type { CurriculumResponse, StageSummary } from "../types";

interface RoadmapProps {
  activeStage: string;
  onLearnStage?: (stage: string) => void;
  onPracticeStage: (stage: string) => void;
  onLimitTestStage: (stage: string) => void;
  refreshKey?: number;
}

export function Roadmap({
  activeStage,
  onLearnStage,
  onPracticeStage,
  onLimitTestStage,
  refreshKey = 0,
}: RoadmapProps) {
  const [stages, setStages] = useState<StageSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expandedCode, setExpandedCode] = useState<string | null>(null);
  const [curriculum, setCurriculum] = useState<CurriculumResponse | null>(null);
  const [curriculumLoading, setCurriculumLoading] = useState(false);
  const [curriculumError, setCurriculumError] = useState<string | null>(null);
  const curriculumSeqRef = useRef(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    void getStages()
      .then((data) => {
        if (!cancelled) setStages(data);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(
            err instanceof Error ? err.message : "Could not load stages.",
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [refreshKey]);

  async function toggleCurriculum(code: string) {
    if (expandedCode === code) {
      curriculumSeqRef.current += 1;
      setExpandedCode(null);
      setCurriculumError(null);
      setCurriculumLoading(false);
      return;
    }
    const seq = ++curriculumSeqRef.current;
    setExpandedCode(code);
    setCurriculumLoading(true);
    setCurriculum(null);
    setCurriculumError(null);
    try {
      const data = await getCurriculum(code);
      if (seq !== curriculumSeqRef.current) return;
      setCurriculum(data);
    } catch (err) {
      if (seq !== curriculumSeqRef.current) return;
      setCurriculumError(
        err instanceof Error ? err.message : "Could not load curriculum.",
      );
    } finally {
      if (seq === curriculumSeqRef.current) {
        setCurriculumLoading(false);
      }
    }
  }

  return (
    <div className="space-y-5">
      <div className="space-y-1">
        <h1 className="text-type-heading font-semibold">
          Curriculum roadmap (A1.1 to B2.2)
        </h1>
        <p className="text-type-body m-0" style={{ color: "var(--muted)" }}>
          Practice any stage freely, or pass a Limit test at 80% to unlock the
          next level.
        </p>
      </div>

      {error && (
        <p
          role="alert"
          className="status-err m-0 rounded-md border px-4 py-3 text-type-sm"
        >
          {error}
        </p>
      )}

      {loading && (
        <p className="text-type-body m-0" style={{ color: "var(--muted)" }}>
          Loading stages...
        </p>
      )}

      <div
        className="divide-y rounded-xl border"
        style={{
          backgroundColor: "var(--surface)",
          borderColor: "var(--border)",
        }}
      >
        {stages.map((stage) => {
          const isActive = stage.code === activeStage;
          const isExpanded = expandedCode === stage.code;
          const pct =
            stage.concept_count > 0
              ? Math.round(
                  (stage.mastered_concepts / stage.concept_count) * 100,
                )
              : 0;

          return (
            <section
              key={stage.code}
              className="p-4 sm:p-5"
              style={{
                borderColor: "var(--border)",
                backgroundColor: isActive
                  ? "var(--surface-subtle)"
                  : "transparent",
              }}
            >
              <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
                <div className="min-w-0 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="font-display text-type-heading font-bold tabular-nums">
                      {stage.code}
                    </span>
                    <span className="font-display text-type-body font-semibold">
                      {stage.title_de}
                    </span>
                    {stage.mastered ? (
                      <span
                        className="inline-flex items-center gap-1 text-type-sm font-medium"
                        style={{ color: "var(--ok-ink)" }}
                      >
                        <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                        <span>Mastered</span>
                      </span>
                    ) : stage.unlocked ? (
                      <span
                        className="inline-flex items-center gap-1 text-type-sm font-medium"
                        style={{ color: "var(--muted)" }}
                      >
                        <Unlock className="h-4 w-4" aria-hidden="true" />
                        <span>Open</span>
                      </span>
                    ) : (
                      <span
                        className="inline-flex items-center gap-1 text-type-sm font-medium"
                        style={{ color: "var(--muted)" }}
                      >
                        <Lock className="h-4 w-4" aria-hidden="true" />
                        <span>Locked</span>
                      </span>
                    )}
                  </div>
                  <p className="text-type-body m-0">{stage.title_en}</p>
                  <p
                    className="text-type-sm m-0"
                    style={{ color: "var(--muted)" }}
                  >
                    {stage.title_vi}
                  </p>
                  <p
                    className="text-type-sm m-0 tabular-nums"
                    style={{ color: "var(--muted)" }}
                  >
                    {stage.mastered_concepts}/{stage.concept_count} grammar
                    concepts mastered ({pct}%) · {stage.vocab_count} vocabulary
                    items
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {onLearnStage && (
                    <button
                      className="bauhaus-btn-secondary ui-transition min-h-11 shrink-0 cursor-pointer whitespace-nowrap rounded-md px-4 text-type-sm font-medium"
                      type="button"
                      onClick={() => onLearnStage(stage.code)}
                      aria-label={`Learn ${stage.code}`}
                    >
                      Learn
                    </button>
                  )}
                  <button
                    className="bauhaus-btn-primary ui-transition min-h-11 shrink-0 cursor-pointer whitespace-nowrap rounded-md px-4 text-type-sm font-semibold"
                    type="button"
                    onClick={() => onPracticeStage(stage.code)}
                    aria-label={`Practice ${stage.code}`}
                  >
                    Practice
                  </button>
                  <button
                    className="bauhaus-btn-secondary ui-transition min-h-11 shrink-0 cursor-pointer whitespace-nowrap rounded-md px-4 text-type-sm font-medium"
                    type="button"
                    onClick={() => onLimitTestStage(stage.code)}
                    aria-label={`Limit test ${stage.code}`}
                  >
                    Limit test
                  </button>
                  <button
                    className="bauhaus-btn-secondary ui-transition min-h-11 shrink-0 cursor-pointer whitespace-nowrap rounded-md px-3.5 text-type-sm font-medium"
                    type="button"
                    onClick={() => void toggleCurriculum(stage.code)}
                    aria-expanded={isExpanded}
                  >
                    {isExpanded ? "Hide syllabus" : "Syllabus"}
                  </button>
                </div>
              </div>

              {isExpanded && (
                <div
                  className="mt-4 space-y-4 border-t pt-4"
                  style={{ borderColor: "var(--border)" }}
                >
                  {curriculumLoading && (
                    <p
                      className="text-type-sm m-0"
                      style={{ color: "var(--muted)" }}
                    >
                      Loading syllabus...
                    </p>
                  )}
                  {!curriculumLoading && curriculumError && (
                    <p
                      role="alert"
                      className="status-err m-0 rounded-md border px-3 py-2 text-type-sm"
                    >
                      {curriculumError}
                    </p>
                  )}
                  {!curriculumLoading &&
                    curriculum &&
                    curriculum.stage.code === stage.code && (
                      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                        <div className="space-y-3">
                          <h2 className="text-type-body font-semibold">
                            Grammar concepts
                          </h2>
                          <ul className="m-0 list-none space-y-3 p-0">
                            {curriculum.concepts.map((concept) => (
                              <li
                                key={concept.id}
                                className="border-l-2 pl-3"
                                style={{
                                  borderLeftColor: "var(--accent)",
                                }}
                              >
                                <p className="text-type-body m-0 font-medium">
                                  {concept.title_de}
                                </p>
                                <p className="text-type-sm m-0">
                                  {concept.title_en}
                                </p>
                                <p
                                  className="text-type-sm m-0"
                                  style={{ color: "var(--muted)" }}
                                >
                                  {concept.title_vi}
                                </p>
                                {concept.formula && (
                                  <p
                                    className="text-type-sm m-0 mt-1 font-medium"
                                    style={{ color: "var(--text)" }}
                                  >
                                    {concept.formula}
                                  </p>
                                )}
                              </li>
                            ))}
                          </ul>
                        </div>

                        <div className="space-y-3">
                          <h2 className="text-type-body font-semibold">
                            Core vocabulary
                          </h2>
                          <ul className="m-0 list-none space-y-2 p-0">
                            {curriculum.vocab.slice(0, 12).map((item) => (
                              <li
                                key={item.id}
                                className="flex flex-wrap items-baseline justify-between gap-2 border-b pb-1.5 text-type-sm"
                                style={{ borderColor: "var(--border)" }}
                              >
                                <span className="font-medium">
                                  {item.article ? (
                                    <span
                                      className={`mr-1.5 rounded border px-1 py-0.5 font-semibold gender-${item.article}`}
                                    >
                                      {item.article}
                                    </span>
                                  ) : null}
                                  {item.lemma}
                                  {item.plural ? ` (${item.plural})` : ""}
                                </span>
                                <span style={{ color: "var(--muted)" }}>
                                  {item.en} / {item.vi}
                                </span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      </div>
                    )}
                </div>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}
