import { useEffect, useState } from "react";
import {
  Award,
  BookMarked,
  BookOpen,
  Compass,
  GraduationCap,
  Lightbulb,
  Mic,
  Moon,
  Sun,
} from "lucide-react";
import {
  applyThemePreference,
  getStats,
  loadThemePreference,
} from "./api/client";
import { SpeakingLab } from "./components/SpeakingLab";
import { ExamCenter } from "./pages/ExamCenter";
import { KnowledgeHub } from "./pages/KnowledgeHub";
import { LearnStudio } from "./pages/LearnStudio";
import { PopupMode } from "./pages/PopupMode";
import { PracticeArena } from "./pages/PracticeArena";
import { Roadmap } from "./pages/Roadmap";
import { Textbooks } from "./pages/Textbooks";
import type {
  ExamMode,
  PracticeSource,
  StatsResponse,
  ThemeMode,
} from "./types";

type ActiveTab =
  "learn" | "practice" | "roadmap" | "exam" | "speaking" | "textbooks" | "hub";

const NAV_ITEMS: Array<{
  id: ActiveTab;
  label: string;
  Icon: typeof BookOpen;
}> = [
  { id: "learn", label: "Learn", Icon: GraduationCap },
  { id: "practice", label: "Practice", Icon: BookOpen },
  { id: "roadmap", label: "Roadmap", Icon: Compass },
  { id: "exam", label: "Exam", Icon: Award },
  { id: "speaking", label: "Speaking", Icon: Mic },
  { id: "textbooks", label: "Textbooks", Icon: BookMarked },
  { id: "hub", label: "Tips & Notes", Icon: Lightbulb },
];

const SPEAKING_SAMPLES = [
  "Die Tür ist offen.",
  "Ich möchte einen Kaffee bestellen.",
  "Der Zug fährt pünktlich um zehn Uhr ab.",
];

const POPUP_STAGES = [
  "A1.1",
  "A1.2",
  "A2.1",
  "A2.2",
  "B1.1",
  "B1.2",
  "B2.1",
  "B2.2",
] as const;

export function App() {
  const searchParams =
    typeof window !== "undefined"
      ? new URLSearchParams(window.location.search)
      : null;
  const isPopup = searchParams?.get("mode") === "popup";
  const stageParam = searchParams?.get("stage")?.trim() ?? "";

  const [theme, setTheme] = useState<ThemeMode>(() => loadThemePreference());
  const [tab, setTab] = useState<ActiveTab>("learn");
  const [activeStage, setActiveStage] = useState(stageParam || "A1.1");
  const [practiceSource, setPracticeSource] = useState<PracticeSource>("stage");
  const [focusVocabIds, setFocusVocabIds] = useState<string[]>([]);
  const [examInitialMode, setExamInitialMode] =
    useState<ExamMode>("limit_test");
  const [stats, setStats] = useState<StatsResponse | null>(null);
  const [roadmapKey, setRoadmapKey] = useState(0);
  const [speakingTarget, setSpeakingTarget] = useState(SPEAKING_SAMPLES[0]);
  const [learnBatchAdvance, setLearnBatchAdvance] = useState(0);
  const [textbooksInitialView, setTextbooksInitialView] = useState<
    "pdfs" | "resources"
  >("pdfs");

  useEffect(() => {
    applyThemePreference(theme);
  }, [theme]);

  useEffect(() => {
    let cancelled = false;
    void getStats()
      .then((data) => {
        if (!cancelled) {
          setStats(data);
          if (!stageParam) {
            setActiveStage(data.active_stage || "A1.1");
          }
        }
      })
      .catch(() => {
        // leave default stage A1.1
      });
    return () => {
      cancelled = true;
    };
  }, [stageParam]);

  function refreshStats() {
    void getStats()
      .then((data) => setStats(data))
      .catch(() => {
        // ignore transient refresh failure
      });
  }

  function toggleTheme() {
    setTheme((prev) => (prev === "light" ? "dark" : "light"));
  }

  if (isPopup) {
    return (
      <div
        className="min-h-screen"
        style={{ backgroundColor: "var(--bg)", color: "var(--text)" }}
      >
        <header
          className="flex items-center justify-between gap-3 border-b px-4 py-2.5"
          style={{
            backgroundColor: "var(--surface)",
            borderColor: "var(--border)",
          }}
        >
          <span className="font-display text-type-body font-bold tracking-tight">
            DeutschCompanion
          </span>
          <div className="flex items-center gap-2">
            <label htmlFor="popup-stage-select" className="sr-only">
              Stage
            </label>
            <select
              id="popup-stage-select"
              value={activeStage}
              onChange={(e) => setActiveStage(e.target.value)}
              className="min-h-11 cursor-pointer rounded-md border px-2.5 text-type-sm font-medium"
              style={{
                backgroundColor: "var(--surface)",
                borderColor: "var(--border-strong)",
                color: "var(--text)",
              }}
            >
              {POPUP_STAGES.map((stage) => (
                <option key={stage} value={stage}>
                  {stage}
                </option>
              ))}
            </select>
            <button
              className="bauhaus-btn-secondary ui-transition inline-flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-md"
              type="button"
              onClick={toggleTheme}
              aria-label={
                theme === "light"
                  ? "Switch to dark theme"
                  : "Switch to light theme"
              }
            >
              {theme === "light" ? (
                <Moon className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Sun className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          </div>
        </header>
        <main>
          <PopupMode activeStage={activeStage} />
        </main>
      </div>
    );
  }

  return (
    <div
      className="flex min-h-screen flex-col"
      style={{ backgroundColor: "var(--bg)", color: "var(--text)" }}
    >
      <header
        className="sticky top-0 z-30 border-b"
        style={{
          backgroundColor: "var(--surface)",
          borderColor: "var(--border)",
        }}
      >
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-2.5 sm:px-6 lg:flex-nowrap">
          <a
            href="#learn"
            onClick={(e) => {
              e.preventDefault();
              setTab("learn");
            }}
            className="font-display shrink-0 text-type-heading font-bold no-underline"
            style={{ color: "var(--text)" }}
          >
            DeutschCompanion
          </a>

          <nav
            aria-label="Primary navigation"
            className="order-3 flex w-full flex-wrap items-center justify-start gap-1 md:order-2 md:w-auto md:flex-nowrap md:gap-1"
          >
            {NAV_ITEMS.map(({ id, label, Icon }) => {
              const active = tab === id;
              return (
                <button
                  key={id}
                  className={`ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-md px-2 text-type-sm font-medium sm:gap-1.5 sm:px-2.5 ${active ? "bauhaus-btn-primary" : "border border-transparent"}`}
                  type="button"
                  onClick={() => {
                    if (id === "textbooks") {
                      setTextbooksInitialView("pdfs");
                    }
                    setTab(id);
                  }}
                  aria-current={active ? "page" : undefined}
                  style={active ? undefined : { color: "var(--muted)" }}
                >
                  <Icon
                    className="hidden h-4 w-4 sm:inline"
                    aria-hidden="true"
                  />
                  <span>{label}</span>
                </button>
              );
            })}
          </nav>

          <button
            className="bauhaus-btn-secondary ui-transition order-2 inline-flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center whitespace-nowrap rounded-md md:order-3"
            type="button"
            onClick={toggleTheme}
            aria-label={
              theme === "light"
                ? "Switch to dark theme"
                : "Switch to light theme"
            }
          >
            {theme === "light" ? (
              <Moon className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Sun className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        </div>
      </header>

      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-6 sm:px-6">
        {tab === "learn" && (
          <LearnStudio
            activeStage={activeStage}
            initialBatchAdvance={learnBatchAdvance}
            onStageChange={(stage) => {
              setActiveStage(stage);
              setLearnBatchAdvance(0);
              setFocusVocabIds([]);
            }}
            onStartPractice={(stage, source, vocabIds) => {
              setActiveStage(stage);
              setPracticeSource(source ?? "stage");
              setFocusVocabIds(vocabIds ?? []);
              setTab("practice");
            }}
          />
        )}

        {tab === "practice" && (
          <PracticeArena
            activeStage={activeStage}
            onStageChange={(stage) => {
              setActiveStage(stage);
              setLearnBatchAdvance(0);
              setFocusVocabIds([]);
            }}
            practiceSource={practiceSource}
            onPracticeSourceChange={(src) => {
              setPracticeSource(src);
              if (src === "youtube") setFocusVocabIds([]);
            }}
            focusVocabIds={focusVocabIds}
            onClearFocusVocab={() => setFocusVocabIds([])}
            onBackToLearn={() => {
              setLearnBatchAdvance((n) => n + 1);
              setTab("learn");
            }}
            onExerciseCompleted={() => refreshStats()}
            onOpenHub={() => setTab("hub")}
          />
        )}

        {tab === "roadmap" && (
          <Roadmap
            activeStage={activeStage}
            refreshKey={roadmapKey}
            onLearnStage={(stage) => {
              setActiveStage(stage);
              setTab("learn");
            }}
            onPracticeStage={(stage) => {
              setActiveStage(stage);
              setPracticeSource("stage");
              setFocusVocabIds([]);
              setTab("practice");
            }}
            onLimitTestStage={(stage) => {
              setActiveStage(stage);
              setExamInitialMode("limit_test");
              setTab("exam");
            }}
          />
        )}

        {tab === "exam" && (
          <ExamCenter
            activeStage={activeStage}
            onStageChange={setActiveStage}
            initialMode={examInitialMode}
            onStageUnlocked={() => {
              setRoadmapKey((k) => k + 1);
              refreshStats();
            }}
          />
        )}

        {tab === "speaking" && (
          <div className="space-y-6">
            <article
              className="space-y-5 rounded-xl border p-5 sm:p-6"
              style={{
                backgroundColor: "var(--surface)",
                borderColor: "var(--border)",
              }}
            >
              <SpeakingLab
                targetText={speakingTarget}
                onTargetChange={setSpeakingTarget}
                editableTarget={true}
              />
              <div
                className="space-y-2 border-t pt-4"
                style={{ borderColor: "var(--border)" }}
              >
                <p
                  className="text-type-sm m-0 font-medium"
                  style={{ color: "var(--muted)" }}
                >
                  Quick German drills
                </p>
                <div className="flex flex-wrap gap-2">
                  {SPEAKING_SAMPLES.map((sample) => (
                    <button
                      className="bauhaus-btn-secondary ui-transition min-h-11 shrink-0 cursor-pointer whitespace-nowrap rounded-md px-3.5 text-type-sm font-medium"
                      key={sample}
                      type="button"
                      onClick={() => setSpeakingTarget(sample)}
                    >
                      {sample}
                    </button>
                  ))}
                </div>
              </div>
            </article>
          </div>
        )}
        {tab === "textbooks" && (
          <Textbooks
            initialView={textbooksInitialView}
            onPracticeStage={(stage) => {
              setActiveStage(stage);
              setPracticeSource("stage");
              setFocusVocabIds([]);
              setTab("practice");
            }}
            onCurriculumUpdated={() => {
              setRoadmapKey((k) => k + 1);
              refreshStats();
            }}
          />
        )}
        {tab === "hub" && (
          <KnowledgeHub
            activeStage={activeStage}
            onOpenResources={() => {
              setTextbooksInitialView("resources");
              setTab("textbooks");
            }}
          />
        )}
      </main>

      <footer
        className="border-t py-4"
        style={{
          borderColor: "var(--border)",
          color: "var(--muted)",
        }}
      >
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-4 text-type-sm sm:px-6">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 tabular-nums">
            <span>Stage: {activeStage}</span>
            {stats && (
              <>
                <span>Today: {stats.today_completed}</span>
                <span>
                  Mastered: {stats.mastered_concepts}/{stats.total_concepts}
                </span>
              </>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-medium" style={{ color: "var(--der-ink)" }}>
              der
            </span>
            <span className="font-medium" style={{ color: "var(--die-ink)" }}>
              die
            </span>
            <span className="font-medium" style={{ color: "var(--das-ink)" }}>
              das
            </span>
          </div>
        </div>
      </footer>
    </div>
  );
}

export default App;
