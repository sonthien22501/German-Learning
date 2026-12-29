import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  Check,
  CheckCircle2,
  Eye,
  Plus,
  RotateCcw,
  Search,
  Volume2,
} from "lucide-react";
import {
  annotateText,
  completeHabitQuiz,
  expandStageVocab,
  getCurriculum,
  getEncounteredWords,
  getImmersionDigest,
  getPrefs,
  getStages,
  promoteImmersionWords,
  recordWordEncounter,
  saveVocabWord,
  updatePrefs,
} from "../api/client";
import { GermanAnnotatedText } from "../components/GermanAnnotatedText";
import { UmlautBar } from "../components/UmlautBar";
import { playGermanThenVietnameseTts, playGermanTts } from "../utils/tts";
import type {
  AnnotatedToken,
  CurriculumResponse,
  EncounteredWordFilter,
  EncounteredWordItem,
  EncounteredWordsResponse,
  ImmersionDigestResponse,
  ImmersionVocabWord,
  PracticeSource,
  StageSummary,
  VocabItem,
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

const ROUND_SIZES = [3, 5, 8, 10] as const;

const WRITE_REP_STORAGE_KEY = "dc_write_rep_target";
const WRITE_REP_OPTIONS: ReadonlyArray<{ value: number; label: string }> = [
  { value: 1, label: "1x" },
  { value: 3, label: "3x" },
  { value: 5, label: "5x" },
  { value: 10, label: "10x" },
  { value: 0, label: "Unlimited" },
];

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

const EXPAND_TOPICS = [
  "Everyday life",
  "Food & dining",
  "Travel & city",
  "Work & study",
  "Feelings & opinions",
  "Conversation",
] as const;

type StudyView = "guided" | "seen" | "grammar" | "vocab" | "videos" | "reader";
type GuidedStep = "teach" | "remember" | "exercise";

const ENCOUNTER_SOURCE_LABELS: Record<string, string> = {
  youtube: "Video",
  learn: "Learn",
  practice: "Practice",
  lookup: "Lookup",
  saved: "Saved",
  habit: "Habit",
  popup: "Popup",
  ticker: "Ticker",
};

function formatEncounterFooter(item: EncounteredWordItem): string {
  const parts = [item.stage_code || "A1.1", `Seen ${item.seen_count}x`];
  if (item.sources.length > 0) {
    parts.push(
      item.sources.map((s) => ENCOUNTER_SOURCE_LABELS[s] ?? s).join(", "),
    );
  }
  if (item.attempts > 0) {
    const pct = Math.round((item.correct_count / item.attempts) * 100);
    parts.push(`${pct}% accuracy`);
  } else {
    parts.push("Not practiced yet");
  }
  return parts.join(" · ");
}

function isWeakEncounter(item: EncounteredWordItem): boolean {
  if (
    item.attempts > 0 &&
    (item.mastery_score < 0.65 || item.correct_count < item.attempts)
  ) {
    return true;
  }
  return item.attempts === 0 && item.seen_count >= 2;
}

const SURVIVAL_SCENARIOS: Array<{
  id: string;
  label: string;
  level: string;
  text: string;
}> = [
  {
    id: "supermarket",
    label: "Supermarket checkout",
    level: "A1",
    text: "Guten Tag! Brauchen Sie eine Tüte? Nein danke, ich habe einen Rucksack. Das macht zusammen 14,80 Euro. Kann ich mit Karte zahlen? Ja, natürlich. Möchten Sie den Kassenbon? Nein, vielen Dank. Schönen Tag noch!",
  },
  {
    id: "landlord",
    label: "Landlord email",
    level: "A2",
    text: "Sehr geehrte Damen und Herren, seit gestern funktioniert die Heizung in meiner Wohnung nicht mehr. Es ist sehr kalt im Wohnzimmer. Könnten Sie bitte bald einen Techniker schicken? Ich bin morgen ab 15 Uhr zu Hause. Mit freundlichen Grüßen, Minh",
  },
  {
    id: "krankmeldung",
    label: "Krankmeldung message",
    level: "A2/B1",
    text: "Hallo Team, ich bin heute leider krank und habe Fieber. Ich gehe gleich zum Arzt und schicke euch die Arbeitsunfähigkeitsbescheinigung bis zum Mittag. Wichtige Aufgaben kann ich ab Donnerstag wieder übernehmen. Danke für euer Verständnis!",
  },
  {
    id: "behoerdenbrief",
    label: "Behördenbrief notice",
    level: "B1",
    text: "Sehr geehrte Antragstellerin, sehr geehrter Antragsteller, zu Ihrem Bescheid fehlen noch zwei Unterlagen: die Meldebescheinigung und der aktuelle Mietvertrag. Bitte reichen Sie diese Dokumente innerhalb der Frist von 14 Tagen ein. Gegen diesen Bescheid können Sie innerhalb eines Monats Widerspruch einlegen.",
  },
  {
    id: "interview",
    label: "Job interview email",
    level: "B1/B2",
    text: "Guten Tag, vielen Dank für Ihre Bewerbung und den ausführlichen Lebenslauf. Wir möchten Sie herzlich zu einem Vorstellungsgespräch am Dienstag um 10 Uhr einladen. Bitte geben Sie uns bis Freitag eine kurze Rückmeldung, ob der Termin für Sie passt. Wir freuen uns auf das Gespräch!",
  },
];

interface LearnStudioProps {
  activeStage: string;
  initialBatchAdvance?: number;
  onStageChange: (stage: string) => void;
  onStartPractice: (
    stage: string,
    source?: PracticeSource,
    vocabIds?: string[],
  ) => void;
}

function playTts(text: string, rate = 1.0): void {
  playGermanTts(text, rate);
}

function getPosHint(pos: string): string {
  const normalized = (pos || "noun").toLowerCase();
  if (normalized === "noun") return "Noun: include der/die/das";
  if (normalized === "verb") return "Verb";
  if (normalized === "adjective") return "Adjective";
  if (normalized === "adverb") return "Adverb";
  return normalized;
}

type TypedMatchStatus =
  "exact" | "missing_article" | "case_mismatch" | "mismatch";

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

export function LearnStudio({
  activeStage,
  initialBatchAdvance = 0,
  onStageChange,
  onStartPractice,
}: LearnStudioProps) {
  const [view, setView] = useState<StudyView>("guided");
  const [curriculum, setCurriculum] = useState<CurriculumResponse | null>(null);
  const [stages, setStages] = useState<StageSummary[]>([]);
  const [lessonIndex, setLessonIndex] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Guided Teach -> Remember -> Exercise state
  const [batchSize, setBatchSize] = useState<number>(5);
  const [batchOffset, setBatchOffset] = useState<number>(
    () => Math.max(0, initialBatchAdvance) * 5,
  );
  const prevStageRef = useRef<string>(activeStage);
  const [guidedStep, setGuidedStep] = useState<GuidedStep>("teach");
  const [teachIndex, setTeachIndex] = useState<number>(0);
  const [recallQueue, setRecallQueue] = useState<VocabItem[]>([]);
  const [rememberedIds, setRememberedIds] = useState<string[]>([]);
  const [revealed, setRevealed] = useState<boolean>(false);
  const [customBatchIds, setCustomBatchIds] = useState<string[] | null>(null);
  const [teachTyped, setTeachTyped] = useState<string>("");
  const [rememberTyped, setRememberTyped] = useState<string>("");
  const [rememberPostTyped, setRememberPostTyped] = useState<string>("");
  const [repTarget, setRepTarget] = useState<number>(() =>
    loadWriteRepTarget(),
  );
  const [teachRepCount, setTeachRepCount] = useState<number>(0);
  const [rememberRepCount, setRememberRepCount] = useState<number>(0);
  const [rememberHint, setRememberHint] = useState<string | null>(null);
  const [rememberBanner, setRememberBanner] = useState<{
    kind: "ok" | "warn";
    text: string;
  } | null>(null);
  const teachInputRef = useRef<HTMLInputElement | null>(null);
  const rememberInputRef = useRef<HTMLInputElement | null>(null);
  const rememberPostInputRef = useRef<HTMLInputElement | null>(null);
  const recordedTeachIdsRef = useRef<Set<string>>(new Set());
  const repTargetDirtyRef = useRef(false);

  // Seen words personal wordbook state
  const [seenData, setSeenData] = useState<EncounteredWordsResponse | null>(
    null,
  );
  const [seenLoading, setSeenLoading] = useState(false);
  const [seenError, setSeenError] = useState<string | null>(null);
  const [seenSearch, setSeenSearch] = useState("");
  const [seenFilter, setSeenFilter] = useState<EncounteredWordFilter>("all");
  const [drillingWeak, setDrillingWeak] = useState(false);
  const [practiceWordKey, setPracticeWordKey] = useState<string | null>(null);
  const [practiceWordTyped, setPracticeWordTyped] = useState("");
  const [practiceWordRevealed, setPracticeWordRevealed] = useState(false);
  const practiceWordInputRef = useRef<HTMLInputElement | null>(null);

  // Vocab expansion state
  const [expandTopic, setExpandTopic] = useState<string>(EXPAND_TOPICS[0]);
  const [expanding, setExpanding] = useState<boolean>(false);
  const [expandMessage, setExpandMessage] = useState<string | null>(null);
  const [expandError, setExpandError] = useState<string | null>(null);

  // YouTube immersion digest state
  const [digest, setDigest] = useState<ImmersionDigestResponse | null>(null);
  const [digestLoading, setDigestLoading] = useState(false);
  const [digestError, setDigestError] = useState<string | null>(null);
  const [selectedVideoId, setSelectedVideoId] = useState<string>("");
  const [promotingTop, setPromotingTop] = useState(false);
  const [savingWordKey, setSavingWordKey] = useState<string | null>(null);

  // Daily Survival & Email Reader state
  const [readerText, setReaderText] = useState<string>(
    SURVIVAL_SCENARIOS[0].text,
  );
  const [readerTokens, setReaderTokens] = useState<AnnotatedToken[] | null>(
    null,
  );
  const [readerShowAll, setReaderShowAll] = useState(true);
  const [readerLoading, setReaderLoading] = useState(false);
  const [readerError, setReaderError] = useState<string | null>(null);
  const [readerPlayingRate, setReaderPlayingRate] = useState<1.0 | 0.8 | null>(
    null,
  );

  async function handleAnalyzeReader(textOverride?: string) {
    const target = (textOverride ?? readerText).trim();
    if (!target) {
      setReaderError("Paste a German email, message, or dialogue first.");
      return;
    }
    setReaderLoading(true);
    setReaderError(null);
    try {
      const res = await annotateText(target);
      setReaderTokens(res.tokens);
    } catch (err) {
      setReaderError(
        err instanceof Error ? err.message : "Could not analyze German text.",
      );
    } finally {
      setReaderLoading(false);
    }
  }

  function handlePlayReader(rate: 1.0 | 0.8) {
    const target = readerText.trim();
    if (!target) return;
    setReaderError(null);
    setReaderPlayingRate(rate);
    playGermanTts(target, rate, {
      onEnd: () => setReaderPlayingRate(null),
      onError: (msg) => {
        setReaderPlayingRate(null);
        setReaderError(msg);
      },
    });
  }

  const resetGuidedRound = useCallback(() => {
    setGuidedStep("teach");
    setTeachIndex(0);
    setRecallQueue([]);
    setRememberedIds([]);
    setRevealed(false);
    setTeachTyped("");
    setRememberTyped("");
    setRememberPostTyped("");
    setTeachRepCount(0);
    setRememberRepCount(0);
    setRememberHint(null);
    setRememberBanner(null);
  }, []);

  const refreshStages = useCallback(() => {
    void getStages()
      .then((list) => setStages(list))
      .catch(() => {
        // progress metadata is optional
      });
  }, []);

  const loadStageCurriculum = useCallback(
    async (stage: string, signal?: { cancelled: boolean }) => {
      setLoading(true);
      setError(null);
      try {
        const data = await getCurriculum(stage);
        if (!signal?.cancelled) setCurriculum(data);
        return data;
      } catch (err) {
        if (!signal?.cancelled) {
          setError(
            err instanceof Error
              ? err.message
              : "Could not load stage lessons.",
          );
        }
        return null;
      } finally {
        if (!signal?.cancelled) setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    refreshStages();
  }, [activeStage, refreshStages]);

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
    const signal = { cancelled: false };
    setLessonIndex(0);
    if (prevStageRef.current !== activeStage) {
      prevStageRef.current = activeStage;
      setBatchOffset(0);
    }
    setCustomBatchIds(null);
    setExpandMessage(null);
    setExpandError(null);
    resetGuidedRound();
    void loadStageCurriculum(activeStage, signal);
    return () => {
      signal.cancelled = true;
    };
  }, [activeStage, loadStageCurriculum, resetGuidedRound]);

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

  const stageSummary = stages.find((s) => s.code === activeStage);
  const concepts = curriculum?.concepts ?? [];
  const vocab = curriculum?.vocab ?? [];

  const batch: VocabItem[] = (() => {
    if (vocab.length === 0) return [];
    if (customBatchIds && customBatchIds.length > 0) {
      const selected = vocab.filter((v) => customBatchIds.includes(v.id));
      if (selected.length > 0) return selected.slice(0, batchSize);
    }
    const start = batchOffset % vocab.length;
    const out: VocabItem[] = [];
    const target = Math.min(batchSize, vocab.length);
    for (let i = 0; i < target; i++) {
      out.push(vocab[(start + i) % vocab.length]);
    }
    return out;
  })();

  const activeTeachWord =
    batch.length > 0 ? batch[Math.min(teachIndex, batch.length - 1)] : null;
  const activeRecallWord = recallQueue.length > 0 ? recallQueue[0] : null;
  const recallComplete =
    guidedStep === "exercise" ||
    (guidedStep === "remember" && batch.length > 0 && recallQueue.length === 0);

  useEffect(() => {
    setTeachTyped("");
    setTeachRepCount(0);
  }, [activeTeachWord?.id]);

  useEffect(() => {
    if (view !== "guided" || guidedStep !== "teach" || !activeTeachWord) return;
    if (recordedTeachIdsRef.current.has(activeTeachWord.id)) return;
    recordedTeachIdsRef.current.add(activeTeachWord.id);
    void recordWordEncounter({
      vocab_ids: [activeTeachWord.id],
      source: "learn",
    }).catch(() => undefined);
  }, [view, guidedStep, activeTeachWord]);

  useEffect(() => {
    if (view !== "seen") return;
    let cancelled = false;
    setSeenLoading(true);
    setSeenError(null);
    void getEncounteredWords({
      search: seenSearch,
      filter: seenFilter,
    })
      .then((data) => {
        if (!cancelled) setSeenData(data);
      })
      .catch((err) => {
        if (!cancelled) {
          setSeenError(
            err instanceof Error
              ? err.message
              : "Could not load your seen words.",
          );
        }
      })
      .finally(() => {
        if (!cancelled) setSeenLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [view, seenSearch, seenFilter]);

  async function handleDrillWeakWords() {
    const items = seenData?.items ?? [];
    if (items.length === 0) return;
    const weakItems = items.filter(isWeakEncounter);
    const candidates = (
      weakItems.length > 0
        ? weakItems
        : items.filter((item) => item.status !== "mastered")
    ).slice(0, 10);
    const pool = (candidates.length > 0 ? candidates : items).slice(0, 10);

    const existingIds = pool
      .map((item) => item.vocab_id)
      .filter((id): id is string => Boolean(id));
    const unsavedItems = pool.filter((item) => !item.vocab_id);

    if (unsavedItems.length === 0) {
      if (existingIds.length > 0) {
        onStartPractice(activeStage, "stage", existingIds.slice(0, 10));
      }
      return;
    }

    setDrillingWeak(true);
    setSeenError(null);
    try {
      const saved = await Promise.all(
        unsavedItems.map((item) =>
          saveVocabWord({
            lemma: item.lemma,
            article: item.article,
            plural: item.plural,
            en: item.en,
            vi: item.vi,
            example_de: item.example_de,
            example_en: item.example_en,
            example_vi: item.example_vi,
          }),
        ),
      );
      const savedIds = saved.map((res) => res.vocab_id).filter(Boolean);
      const focusIds = Array.from(new Set([...existingIds, ...savedIds])).slice(
        0,
        10,
      );
      if (focusIds.length > 0) {
        onStartPractice(activeStage, "stage", focusIds);
      }
    } catch (err) {
      setSeenError(
        err instanceof Error
          ? err.message
          : "Could not prepare weak words for practice.",
      );
    } finally {
      setDrillingWeak(false);
    }
  }

  function insertUmlaut(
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

  function renderRepTargetSelect(id: string) {
    return (
      <div className="flex shrink-0 items-center gap-2">
        <label
          htmlFor={id}
          className="text-type-sm font-medium whitespace-nowrap"
          style={{ color: "var(--muted)" }}
        >
          Writing reps
        </label>
        <select
          id={id}
          value={repTarget}
          onChange={(e) => handleChangeRepTarget(Number(e.target.value))}
          className="min-h-11 cursor-pointer rounded-md border px-3 text-type-sm font-medium"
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
    );
  }

  function handleCheckRememberAnswer() {
    if (!activeRecallWord) return;
    const expected = getExpectedVocabText(activeRecallWord);
    const trimmed = rememberTyped.trim().replace(/\s+/g, " ");
    if (!trimmed) {
      setRememberHint("Type the German word first, or click Reveal answer.");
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
        `Good — now include the article too: ${activeRecallWord.article} ${activeRecallWord.lemma}`,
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
      text: `You typed '${trimmed}' — answer: ${expected}`,
    });
    setRevealed(true);
  }

  function handleChangeBatchSize(nextSize: number) {
    setBatchSize(nextSize);
    setCustomBatchIds(null);
    resetGuidedRound();
  }

  function handleNextBatch() {
    if (vocab.length === 0) return;
    setCustomBatchIds(null);
    setBatchOffset((prev) => (prev + batchSize) % vocab.length);
    resetGuidedRound();
  }

  function handleStartMemoryCheck() {
    if (batch.length === 0) return;
    setRecallQueue([...batch]);
    setRememberedIds([]);
    setRevealed(false);
    setRememberTyped("");
    setRememberPostTyped("");
    setRememberRepCount(0);
    setRememberHint(null);
    setRememberBanner(null);
    setGuidedStep("remember");
  }

  function handleStillLearning() {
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

  function handleRemembered() {
    if (recallQueue.length === 0) return;
    const [current, ...rest] = recallQueue;
    setRememberedIds((prev) =>
      prev.includes(current.id) ? prev : [...prev, current.id],
    );
    void completeHabitQuiz({
      vocab_ids: [current.id],
      correct_count: 1,
      source: "learn",
    }).catch(() => undefined);
    if (!current.learned) {
      setCurriculum((prev) => {
        if (!prev) return prev;
        const prevLearned =
          prev.stage.learned_vocab_count ??
          prev.vocab.filter((v) => v.learned).length;
        return {
          ...prev,
          stage: {
            ...prev.stage,
            learned_vocab_count: prevLearned + 1,
          },
          vocab: prev.vocab.map((v) =>
            v.id === current.id ? { ...v, learned: true } : v,
          ),
        };
      });
    }
    setRecallQueue(rest);
    setRevealed(false);
    setRememberTyped("");
    setRememberPostTyped("");
    setRememberRepCount(0);
    setRememberHint(null);
    setRememberBanner(null);
    if (rest.length === 0) {
      setGuidedStep("exercise");
    }
  }

  async function handleExpandVocab() {
    setExpanding(true);
    setExpandMessage(null);
    setExpandError(null);
    try {
      const res = await expandStageVocab({
        stage_code: activeStage,
        topic: expandTopic,
        count: 15,
      });
      if (!res.gemini_enabled) {
        setExpandMessage(
          "Gemini is offline. Add a GEMINI_API_KEY to generate custom topic packs.",
        );
        return;
      }
      await loadStageCurriculum(activeStage);
      refreshStages();
      if (res.added_count > 0) {
        setExpandMessage(`Added ${res.added_count} new words.`);
        const newIds = res.items.map((w) => w.id);
        if (newIds.length > 0) {
          setCustomBatchIds(newIds);
        }
        resetGuidedRound();
      } else {
        setExpandMessage("No new unique words returned. Try another topic.");
      }
    } catch (err) {
      setExpandError(
        err instanceof Error ? err.message : "Could not load new words.",
      );
    } finally {
      setExpanding(false);
    }
  }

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
      const payload: {
        top_n: number;
        stage_code: string;
        video_id?: string;
      } = { top_n: 10, stage_code: activeStage };
      if (selectedVideoId) {
        payload.video_id = selectedVideoId;
      }
      const res = await promoteImmersionWords(payload);
      onStartPractice(
        activeStage,
        "youtube",
        res.vocab_ids && res.vocab_ids.length > 0 ? res.vocab_ids : undefined,
      );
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

  const activeLesson =
    concepts.length > 0
      ? concepts[Math.min(lessonIndex, concepts.length - 1)]
      : null;

  const renderExpandControls = (idPrefix: string) => (
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex items-center gap-2">
        <label
          htmlFor={`${idPrefix}-topic-select`}
          className="text-type-sm font-medium"
          style={{ color: "var(--muted)" }}
        >
          Topic
        </label>
        <select
          id={`${idPrefix}-topic-select`}
          value={expandTopic}
          onChange={(e) => setExpandTopic(e.target.value)}
          className="min-h-11 cursor-pointer rounded-md border px-3 text-type-sm font-medium"
          style={{
            backgroundColor: "var(--surface)",
            borderColor: "var(--border-strong)",
            color: "var(--text)",
          }}
        >
          {EXPAND_TOPICS.map((topic) => (
            <option key={topic} value={topic}>
              {topic}
            </option>
          ))}
        </select>
      </div>
      <button
        type="button"
        className="bauhaus-btn-secondary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md px-3.5 text-type-sm font-medium disabled:cursor-not-allowed disabled:opacity-50"
        onClick={() => void handleExpandVocab()}
        disabled={expanding}
      >
        <Plus className="h-4 w-4" aria-hidden="true" />
        <span>{expanding ? "Loading..." : "Load +15 new words"}</span>
      </button>
    </div>
  );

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
            className="inline-flex flex-wrap items-center gap-0.5 rounded-md border p-1"
            role="group"
            aria-label="Study view"
            style={{
              backgroundColor: "var(--surface-subtle)",
              borderColor: "var(--border)",
            }}
          >
            <button
              type="button"
              className={`ui-transition min-h-9 shrink-0 cursor-pointer whitespace-nowrap rounded px-2.5 text-type-sm font-medium ${view === "guided" ? "bauhaus-btn-primary" : "border border-transparent"}`}
              aria-pressed={view === "guided"}
              onClick={() => setView("guided")}
              style={view === "guided" ? undefined : { color: "var(--text)" }}
            >
              Guided session
            </button>
            <button
              type="button"
              className={`ui-transition min-h-9 shrink-0 cursor-pointer whitespace-nowrap rounded px-2.5 text-type-sm font-medium ${view === "seen" ? "bauhaus-btn-primary" : "border border-transparent"}`}
              aria-pressed={view === "seen"}
              onClick={() => setView("seen")}
              style={view === "seen" ? undefined : { color: "var(--text)" }}
            >
              Seen words
            </button>
            <button
              type="button"
              className={`ui-transition min-h-9 shrink-0 cursor-pointer whitespace-nowrap rounded px-2.5 text-type-sm font-medium ${view === "grammar" ? "bauhaus-btn-primary" : "border border-transparent"}`}
              aria-pressed={view === "grammar"}
              onClick={() => setView("grammar")}
              style={view === "grammar" ? undefined : { color: "var(--text)" }}
            >
              Grammar lessons
            </button>
            <button
              type="button"
              className={`ui-transition min-h-9 shrink-0 cursor-pointer whitespace-nowrap rounded px-2.5 text-type-sm font-medium ${view === "vocab" ? "bauhaus-btn-primary" : "border border-transparent"}`}
              aria-pressed={view === "vocab"}
              onClick={() => setView("vocab")}
              style={view === "vocab" ? undefined : { color: "var(--text)" }}
            >
              Vocabulary
            </button>
            <button
              type="button"
              className={`ui-transition min-h-9 shrink-0 cursor-pointer whitespace-nowrap rounded px-2.5 text-type-sm font-medium ${view === "videos" ? "bauhaus-btn-primary" : "border border-transparent"}`}
              aria-pressed={view === "videos"}
              onClick={() => setView("videos")}
              style={view === "videos" ? undefined : { color: "var(--text)" }}
            >
              From your videos
            </button>
            <button
              type="button"
              className={`ui-transition min-h-9 shrink-0 cursor-pointer whitespace-nowrap rounded px-2.5 text-type-sm font-medium ${view === "reader" ? "bauhaus-btn-primary" : "border border-transparent"}`}
              aria-pressed={view === "reader"}
              onClick={() => setView("reader")}
              style={view === "reader" ? undefined : { color: "var(--text)" }}
            >
              Survival & Email Reader
            </button>
          </div>
        </div>

        {view !== "seen" && view !== "videos" && view !== "reader" && (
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

      {curriculum &&
        view !== "seen" &&
        view !== "videos" &&
        view !== "reader" && (
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div className="space-y-0.5">
              <h1 className="text-type-heading font-semibold">
                {curriculum.stage.code}: {curriculum.stage.title_de}
              </h1>
              <p className="text-type-sm m-0" style={{ color: "var(--muted)" }}>
                {curriculum.stage.title_en} · {curriculum.stage.title_vi}
              </p>
            </div>
            <p
              className="text-type-sm m-0 tabular-nums"
              style={{ color: "var(--muted)" }}
            >
              {vocab.length} words ·{" "}
              {curriculum.stage.learned_vocab_count ??
                vocab.filter((v) => v.learned).length}{" "}
              learned
              {stageSummary
                ? ` · ${stageSummary.mastered_concepts}/${stageSummary.concept_count} mastered`
                : ""}
            </p>
          </div>
        )}

      {error && view !== "seen" && view !== "videos" && view !== "reader" && (
        <p
          role="alert"
          className="status-err m-0 rounded-md border px-4 py-3 text-type-sm"
        >
          {error}
        </p>
      )}

      {loading && view !== "seen" && view !== "videos" && view !== "reader" && (
        <p className="text-type-body m-0" style={{ color: "var(--muted)" }}>
          Loading lessons for {activeStage}...
        </p>
      )}

      {view === "seen" && (
        <div className="space-y-5">
          <h1 className="text-type-heading font-semibold">Seen words</h1>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[220px] flex-1">
              <Search
                className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2"
                aria-hidden="true"
                style={{ color: "var(--muted)" }}
              />
              <input
                type="search"
                aria-label="Search encountered words"
                value={seenSearch}
                onChange={(e) => setSeenSearch(e.target.value)}
                placeholder="Search German, English, or Tiếng Việt..."
                className="min-h-11 w-full rounded-md border py-2 pr-3 pl-9 text-type-sm"
                style={{
                  backgroundColor: "var(--surface)",
                  borderColor: "var(--border-strong)",
                  color: "var(--text)",
                }}
              />
            </div>

            <select
              aria-label="Filter encountered words"
              value={seenFilter}
              onChange={(e) =>
                setSeenFilter(e.target.value as EncounteredWordFilter)
              }
              className="min-h-11 shrink-0 cursor-pointer rounded-md border px-3 text-type-sm font-medium"
              style={{
                backgroundColor: "var(--surface)",
                borderColor: "var(--border-strong)",
                color: "var(--text)",
              }}
            >
              <option value="all">
                All encountered ({seenData?.counts.all ?? 0})
              </option>
              <option value="weak">
                Needs review ({seenData?.counts.weak ?? 0})
              </option>
              <option value="learned">Studied & practiced</option>
              <option value="media">
                From videos ({seenData?.counts.media ?? 0})
              </option>
              <option value="lookup">
                Looked up ({seenData?.counts.lookup ?? 0})
              </option>
            </select>

            <button
              type="button"
              className="bauhaus-btn-primary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-md px-4 text-type-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50"
              disabled={drillingWeak || (seenData?.items.length ?? 0) === 0}
              onClick={() => void handleDrillWeakWords()}
            >
              <span>{drillingWeak ? "Preparing..." : "Drill weak words"}</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          {seenError && (
            <p
              role="alert"
              className="status-err m-0 rounded-md border px-4 py-3 text-type-sm"
            >
              {seenError}
            </p>
          )}

          {seenLoading && !seenData && (
            <p className="text-type-body m-0" style={{ color: "var(--muted)" }}>
              Loading your encountered words...
            </p>
          )}

          {!seenLoading && seenData && seenData.items.length === 0 && (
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
                {seenSearch.trim() || seenFilter !== "all"
                  ? "No encountered words match your current search or filter."
                  : "Words you view in Guided session, practice in exercises, look up, or hear in YouTube videos will appear here automatically."}
              </p>
            </div>
          )}

          {seenData && seenData.items.length > 0 && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {seenData.items.map((item) => {
                const speakText = item.article
                  ? `${item.article} ${item.lemma}`
                  : item.lemma;
                const isPracticing = practiceWordKey === item.word_key;
                const hideGermanSpoiler = isPracticing && !practiceWordRevealed;
                const practiceVocab: VocabItem = {
                  id: item.vocab_id ?? item.word_key,
                  stage_code: item.stage_code,
                  lemma: item.lemma,
                  article: item.article || null,
                  plural: item.plural,
                  pos: item.pos || "noun",
                  en: item.en,
                  vi: item.vi,
                  example_de: item.example_de,
                  example_en: item.example_en,
                  example_vi: item.example_vi,
                };
                const matchStatus =
                  isPracticing && practiceWordTyped.trim()
                    ? checkTypedVocabMatch(practiceWordTyped, practiceVocab)
                    : null;
                const expectedText = getExpectedVocabText(practiceVocab);

                return (
                  <article
                    key={item.word_key}
                    className="flex flex-col justify-between gap-3 rounded-xl border p-4"
                    style={{
                      backgroundColor: "var(--surface)",
                      borderColor: "var(--border)",
                    }}
                  >
                    <div className="space-y-2.5">
                      {!hideGermanSpoiler ? (
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex flex-wrap items-baseline gap-2">
                              {item.article ? (
                                <span
                                  className={`rounded border px-1.5 py-0.5 text-type-sm font-semibold gender-${item.article}`}
                                >
                                  {item.article}
                                </span>
                              ) : item.pos ? (
                                <span
                                  className="text-type-sm font-medium"
                                  style={{ color: "var(--muted)" }}
                                >
                                  {item.pos}
                                </span>
                              ) : null}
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

                          <div className="flex shrink-0 items-center gap-2">
                            <button
                              className="bauhaus-btn-secondary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md px-3 text-type-sm font-medium"
                              type="button"
                              onClick={() => playTts(speakText, 1.0)}
                              aria-label={`Listen to ${item.lemma}`}
                            >
                              <Volume2 className="h-4 w-4" aria-hidden="true" />
                              <span>Listen</span>
                            </button>
                            <button
                              className="bauhaus-btn-secondary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center whitespace-nowrap rounded-md px-3 text-type-sm font-medium"
                              type="button"
                              onClick={() => playTts(speakText, 0.75)}
                              aria-label={`Slow audio for ${item.lemma}`}
                            >
                              <span>Slow</span>
                            </button>
                          </div>
                        </div>
                      ) : (
                        <p
                          className="text-type-sm m-0 font-medium"
                          style={{ color: "var(--muted)" }}
                        >
                          {getPosHint(item.pos)}
                        </p>
                      )}

                      <div className="space-y-0.5">
                        {item.en && (
                          <p className="text-type-body m-0 font-medium">
                            {item.en}
                          </p>
                        )}
                        {item.vi && (
                          <p
                            className="text-type-sm m-0"
                            style={{ color: "var(--muted)" }}
                          >
                            {item.vi}
                          </p>
                        )}
                      </div>

                      {!hideGermanSpoiler && item.example_de && (
                        <div
                          className="space-y-0.5 rounded-lg px-3 py-2.5"
                          style={{ backgroundColor: "var(--surface-subtle)" }}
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
                    </div>

                    <div
                      className="space-y-2.5 border-t pt-2.5"
                      style={{ borderColor: "var(--border)" }}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p
                          className="text-type-sm m-0 tabular-nums"
                          style={{ color: "var(--muted)" }}
                        >
                          {formatEncounterFooter(item)}
                        </p>
                        <button
                          type="button"
                          className="bauhaus-btn-secondary ui-transition min-h-11 shrink-0 cursor-pointer whitespace-nowrap rounded-md px-3 text-type-sm font-medium"
                          aria-label={
                            isPracticing
                              ? `Close writing practice for ${item.lemma}`
                              : `Practice writing ${item.lemma}`
                          }
                          aria-expanded={isPracticing}
                          onClick={() => {
                            if (isPracticing) {
                              setPracticeWordKey(null);
                              setPracticeWordTyped("");
                              setPracticeWordRevealed(false);
                            } else {
                              setPracticeWordKey(item.word_key);
                              setPracticeWordTyped("");
                              setPracticeWordRevealed(false);
                            }
                          }}
                        >
                          {isPracticing ? "Hide input" : "Practice writing"}
                        </button>
                      </div>

                      {isPracticing && (
                        <div className="space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <label
                              htmlFor={`seen-write-${item.word_key}`}
                              className="block text-type-sm font-medium"
                              style={{ color: "var(--muted)" }}
                            >
                              Type the German word from memory
                            </label>
                            {!practiceWordRevealed && (
                              <button
                                type="button"
                                className="bauhaus-btn-secondary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md px-3 text-type-sm font-medium"
                                onClick={() => setPracticeWordRevealed(true)}
                              >
                                <Eye className="h-4 w-4" aria-hidden="true" />
                                <span>Reveal</span>
                              </button>
                            )}
                          </div>
                          <input
                            ref={practiceWordInputRef}
                            id={`seen-write-${item.word_key}`}
                            type="text"
                            value={practiceWordTyped}
                            onChange={(e) =>
                              setPracticeWordTyped(e.target.value)
                            }
                            onKeyDown={(e) => {
                              if (e.key !== "Enter") return;
                              if (matchStatus === "exact") {
                                e.preventDefault();
                                setPracticeWordRevealed(true);
                                playGermanThenVietnameseTts(
                                  expectedText,
                                  item.vi,
                                  1.0,
                                );
                              }
                            }}
                            placeholder="Type the German word..."
                            autoComplete="off"
                            className="min-h-11 w-full rounded-md border px-3 text-type-sm"
                            style={{
                              backgroundColor: "var(--surface)",
                              borderColor: "var(--border-strong)",
                              color: "var(--text)",
                            }}
                          />
                          <UmlautBar
                            onInsert={(char) =>
                              insertUmlaut(
                                char,
                                practiceWordTyped,
                                setPracticeWordTyped,
                                practiceWordInputRef.current,
                              )
                            }
                          />
                          {matchStatus === "exact" && (
                            <p
                              role="status"
                              className="status-ok m-0 rounded-md border px-3 py-2 text-type-sm"
                            >
                              Matched: {expectedText}
                            </p>
                          )}
                          {matchStatus === "missing_article" && (
                            <p
                              role="status"
                              className="m-0 text-type-sm"
                              style={{ color: "var(--muted)" }}
                            >
                              Good: now include the article too: {expectedText}
                            </p>
                          )}
                          {matchStatus === "case_mismatch" && (
                            <p
                              role="status"
                              className="m-0 text-type-sm"
                              style={{ color: "var(--muted)" }}
                            >
                              Almost! Capitalize German nouns: {expectedText}
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {!loading && !error && view === "guided" && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-2">
                <label
                  htmlFor="round-size-select"
                  className="text-type-sm font-medium"
                  style={{ color: "var(--muted)" }}
                >
                  Round
                </label>
                <select
                  id="round-size-select"
                  value={batchSize}
                  onChange={(e) =>
                    handleChangeBatchSize(Number(e.target.value))
                  }
                  className="min-h-11 cursor-pointer rounded-md border px-3 text-type-sm font-medium"
                  style={{
                    backgroundColor: "var(--surface)",
                    borderColor: "var(--border-strong)",
                    color: "var(--text)",
                  }}
                >
                  {ROUND_SIZES.map((size) => (
                    <option key={size} value={size}>
                      {size} words
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="button"
                className="bauhaus-btn-secondary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md px-3.5 text-type-sm font-medium disabled:cursor-not-allowed disabled:opacity-50"
                onClick={handleNextBatch}
                disabled={vocab.length <= batchSize}
              >
                <RotateCcw className="h-4 w-4" aria-hidden="true" />
                <span>Next batch</span>
              </button>
            </div>

            {renderExpandControls("guided")}
          </div>

          {expandMessage && (
            <p
              role="status"
              className="status-ok m-0 rounded-md border px-4 py-2.5 text-type-sm"
            >
              {expandMessage}
            </p>
          )}
          {expandError && (
            <p
              role="alert"
              className="status-err m-0 rounded-md border px-4 py-2.5 text-type-sm"
            >
              {expandError}
            </p>
          )}

          <ol
            aria-label="Study session steps"
            className="m-0 flex list-none flex-wrap items-center gap-2 border-b p-0 pb-3"
            style={{ borderColor: "var(--border)" }}
          >
            {(
              [
                { id: "teach", label: "1. Teach" },
                { id: "remember", label: "2. Remember" },
                { id: "exercise", label: "3. Exercise" },
              ] as const
            ).map((step) => {
              const active =
                step.id === guidedStep ||
                (step.id === "exercise" && recallComplete);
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
                      className="mr-2"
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

          {vocab.length === 0 ? (
            <p className="text-type-body m-0" style={{ color: "var(--muted)" }}>
              No vocabulary items found for {activeStage}.
            </p>
          ) : guidedStep === "teach" && activeTeachWord ? (
            <article
              className="space-y-6 rounded-xl border p-5 sm:p-7"
              style={{
                backgroundColor: "var(--surface)",
                borderColor: "var(--border)",
              }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p
                  className="text-type-sm m-0 font-medium tabular-nums"
                  style={{ color: "var(--muted)" }}
                >
                  Word {teachIndex + 1} of {batch.length}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    className="bauhaus-btn-secondary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md px-3.5 text-type-sm font-medium"
                    onClick={() =>
                      playTts(
                        activeTeachWord.article
                          ? `${activeTeachWord.article} ${activeTeachWord.lemma}`
                          : activeTeachWord.lemma,
                        1.0,
                      )
                    }
                  >
                    <Volume2 className="h-4 w-4" aria-hidden="true" />
                    <span>Listen</span>
                  </button>
                  <button
                    type="button"
                    className="bauhaus-btn-secondary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md px-3.5 text-type-sm font-medium"
                    onClick={() =>
                      playTts(
                        activeTeachWord.article
                          ? `${activeTeachWord.article} ${activeTeachWord.lemma}`
                          : activeTeachWord.lemma,
                        0.75,
                      )
                    }
                  >
                    <span>Slow</span>
                  </button>
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex flex-wrap items-baseline gap-2.5">
                  {activeTeachWord.article ? (
                    <span
                      className={`rounded border px-2 py-0.5 text-type-body font-semibold gender-${activeTeachWord.article}`}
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
                  <h2 className="font-display text-2xl font-bold tracking-tight">
                    {activeTeachWord.lemma}
                  </h2>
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
                className="space-y-1 border-t pt-4"
                style={{ borderColor: "var(--border)" }}
              >
                <p className="text-type-heading m-0 font-semibold">
                  {activeTeachWord.en}
                </p>
                <p
                  className="text-type-body m-0"
                  style={{ color: "var(--muted)" }}
                >
                  {activeTeachWord.vi}
                </p>
              </div>

              {activeTeachWord.example_de && (
                <div
                  className="space-y-1 rounded-lg px-4 py-3.5"
                  style={{ backgroundColor: "var(--surface-subtle)" }}
                >
                  <p className="text-type-body m-0 font-medium">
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

              {(() => {
                const expected = getExpectedVocabText(activeTeachWord);
                const status = teachTyped.trim()
                  ? checkTypedVocabMatch(teachTyped, activeTeachWord)
                  : null;
                const nextLabel =
                  teachIndex < batch.length - 1 ? "next word" : "memory check";
                const goalReached = repTarget > 0 && teachRepCount >= repTarget;
                const isSingleDefault = repTarget === 1 && teachRepCount === 0;
                const advanceTeach = () => {
                  if (teachIndex < batch.length - 1) {
                    setTeachIndex((i) => i + 1);
                  } else {
                    handleStartMemoryCheck();
                  }
                };
                return (
                  <div
                    className="space-y-2.5 border-t pt-4"
                    style={{ borderColor: "var(--border)" }}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label
                        htmlFor="teach-write-input"
                        className="block text-type-sm font-medium"
                        style={{ color: "var(--muted)" }}
                      >
                        {repTarget === 1
                          ? "Type it once to lock it into memory"
                          : "Type it to lock it into memory"}
                      </label>
                      {renderRepTargetSelect("teach-rep-target")}
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        ref={teachInputRef}
                        id="teach-write-input"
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
                        placeholder={`Type "${expected}" (press Enter to log rep)`}
                        autoComplete="off"
                        className="min-h-11 min-w-0 flex-1 rounded-md border px-3.5 text-type-body"
                        style={{
                          backgroundColor: "var(--surface)",
                          borderColor: "var(--border-strong)",
                          color: "var(--text)",
                        }}
                      />
                      <button
                        type="button"
                        className="bauhaus-btn-secondary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center whitespace-nowrap rounded-md px-3.5 text-type-sm font-medium disabled:cursor-not-allowed disabled:opacity-50"
                        disabled={status !== "exact"}
                        onClick={() => handleLogTeachRep(expected)}
                      >
                        Log rep
                      </button>
                    </div>
                    <UmlautBar
                      onInsert={(char) =>
                        insertUmlaut(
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
                          color: goalReached ? "var(--accent)" : "var(--muted)",
                        }}
                      >
                        {repTarget === 0
                          ? `${teachRepCount} reps typed`
                          : goalReached
                            ? `Goal reached (${teachRepCount} / ${repTarget} reps) — keep typing more reps, or press Enter on empty box for ${nextLabel}`
                            : `${teachRepCount} / ${repTarget} reps`}
                      </p>
                    )}
                    {status === "exact" && (
                      <p
                        role="status"
                        className="status-ok m-0 rounded-md border px-3 py-2 text-type-sm"
                      >
                        {isSingleDefault
                          ? `Matched: ${expected} — press Enter for ${nextLabel}`
                          : `Matched: ${expected} — press Enter to log rep`}
                      </p>
                    )}
                    {status === "missing_article" && (
                      <p
                        role="status"
                        className="m-0 text-type-sm"
                        style={{ color: "var(--muted)" }}
                      >
                        Good — now include the article too:{" "}
                        {activeTeachWord.article} {activeTeachWord.lemma}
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
                );
              })()}

              <div
                className="flex flex-wrap items-center justify-between gap-3 border-t pt-4"
                style={{ borderColor: "var(--border)" }}
              >
                <button
                  type="button"
                  className="bauhaus-btn-secondary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md px-4 text-type-sm font-medium disabled:cursor-not-allowed disabled:opacity-50"
                  onClick={() => setTeachIndex((i) => Math.max(0, i - 1))}
                  disabled={teachIndex === 0}
                >
                  <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                  <span>Previous</span>
                </button>

                {teachIndex < batch.length - 1 ? (
                  <button
                    type="button"
                    className="bauhaus-btn-primary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md px-5 text-type-sm font-semibold"
                    onClick={() => setTeachIndex((i) => i + 1)}
                  >
                    <span>Next word</span>
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </button>
                ) : (
                  <button
                    type="button"
                    className="bauhaus-btn-primary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md px-5 text-type-sm font-semibold"
                    onClick={handleStartMemoryCheck}
                  >
                    <span>Start memory check</span>
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </button>
                )}
              </div>
            </article>
          ) : !recallComplete && activeRecallWord ? (
            <article
              className="space-y-6 rounded-xl border p-5 sm:p-7"
              style={{
                backgroundColor: "var(--surface)",
                borderColor: "var(--border)",
              }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p
                  className="text-type-sm m-0 font-medium tabular-nums"
                  style={{ color: "var(--muted)" }}
                >
                  {rememberedIds.length} of {batch.length} remembered ·{" "}
                  {recallQueue.length} left
                </p>
                <span
                  className="text-type-sm font-medium"
                  style={{ color: "var(--muted)" }}
                >
                  {getPosHint(activeRecallWord.pos)}
                </span>
              </div>

              <div className="space-y-1">
                <h2 className="text-2xl font-bold tracking-tight">
                  {activeRecallWord.en}
                </h2>
                <p
                  className="text-type-body m-0"
                  style={{ color: "var(--muted)" }}
                >
                  {activeRecallWord.vi}
                </p>
              </div>

              {revealed ? (
                <div
                  className="space-y-4 border-t pt-5"
                  style={{ borderColor: "var(--border)" }}
                >
                  {rememberBanner && (
                    <p
                      role="status"
                      className={`${rememberBanner.kind === "ok" ? "status-ok" : "status-err"} m-0 rounded-md border px-3.5 py-2 text-type-sm`}
                    >
                      {rememberBanner.text}
                    </p>
                  )}
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-baseline gap-2.5">
                        {activeRecallWord.article && (
                          <span
                            className={`rounded border px-2 py-0.5 text-type-body font-semibold gender-${activeRecallWord.article}`}
                          >
                            {activeRecallWord.article}
                          </span>
                        )}
                        <span className="font-display text-2xl font-bold">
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

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        className="bauhaus-btn-secondary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md px-3 text-type-sm font-medium"
                        onClick={() =>
                          playTts(
                            activeRecallWord.article
                              ? `${activeRecallWord.article} ${activeRecallWord.lemma}`
                              : activeRecallWord.lemma,
                            1.0,
                          )
                        }
                      >
                        <Volume2 className="h-4 w-4" aria-hidden="true" />
                        <span>Listen</span>
                      </button>
                      <button
                        type="button"
                        className="bauhaus-btn-secondary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center whitespace-nowrap rounded-md px-3 text-type-sm font-medium"
                        onClick={() =>
                          playTts(
                            activeRecallWord.article
                              ? `${activeRecallWord.article} ${activeRecallWord.lemma}`
                              : activeRecallWord.lemma,
                            0.75,
                          )
                        }
                      >
                        <span>Slow</span>
                      </button>
                    </div>
                  </div>

                  {activeRecallWord.example_de && (
                    <div
                      className="space-y-1 rounded-lg px-4 py-3"
                      style={{ backgroundColor: "var(--surface-subtle)" }}
                    >
                      <p className="text-type-body m-0 font-medium">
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
                      {activeRecallWord.example_vi && (
                        <p
                          className="text-type-sm m-0"
                          style={{ color: "var(--muted)" }}
                        >
                          {activeRecallWord.example_vi}
                        </p>
                      )}
                    </div>
                  )}

                  {(() => {
                    const expected = getExpectedVocabText(activeRecallWord);
                    const postStatus = rememberPostTyped.trim()
                      ? checkTypedVocabMatch(
                          rememberPostTyped,
                          activeRecallWord,
                        )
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
                      <>
                        {showPostInput && (
                          <div
                            className="space-y-2.5 border-t pt-4"
                            style={{ borderColor: "var(--border)" }}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <label
                                htmlFor="remember-post-write-input"
                                className="block text-type-sm font-medium"
                                style={{ color: "var(--muted)" }}
                              >
                                {repTarget === 1
                                  ? `Write it down once (${expected}) to unlock “I remember it”`
                                  : `Write reps (${expected}) to lock it in`}
                              </label>
                              {renderRepTargetSelect("remember-rep-target")}
                            </div>
                            <div className="flex items-center gap-2">
                              <input
                                ref={rememberPostInputRef}
                                id="remember-post-write-input"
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
                                      handleRemembered();
                                    } else {
                                      handleLogRememberRep(expected);
                                    }
                                  } else if (
                                    !rememberPostTyped.trim() &&
                                    goalReached
                                  ) {
                                    e.preventDefault();
                                    handleRemembered();
                                  }
                                }}
                                placeholder={`Type "${expected}"`}
                                autoComplete="off"
                                className="min-h-11 min-w-0 flex-1 rounded-md border px-3.5 text-type-body"
                                style={{
                                  backgroundColor: "var(--surface)",
                                  borderColor: "var(--border-strong)",
                                  color: "var(--text)",
                                }}
                              />
                              <button
                                type="button"
                                className="bauhaus-btn-secondary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center whitespace-nowrap rounded-md px-3.5 text-type-sm font-medium disabled:cursor-not-allowed disabled:opacity-50"
                                disabled={postStatus !== "exact"}
                                onClick={() => handleLogRememberRep(expected)}
                              >
                                Log rep
                              </button>
                            </div>
                            <UmlautBar
                              onInsert={(char) =>
                                insertUmlaut(
                                  char,
                                  rememberPostTyped,
                                  setRememberPostTyped,
                                  rememberPostInputRef.current,
                                )
                              }
                            />
                            {(repTarget !== 1 || rememberRepCount > 0) && (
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
                                  ? `${rememberRepCount} reps typed`
                                  : goalReached
                                    ? `Goal reached (${rememberRepCount} / ${repTarget} reps) — keep typing more reps, or press Enter on empty box for I remember it`
                                    : `${rememberRepCount} / ${repTarget} reps`}
                              </p>
                            )}
                            {postStatus === "exact" && (
                              <p
                                role="status"
                                className="status-ok m-0 rounded-md border px-3 py-2 text-type-sm"
                              >
                                {repTarget === 1 && rememberRepCount === 0
                                  ? `Matched: ${expected} — press Enter or click I remember it`
                                  : `Matched: ${expected} — press Enter to log rep`}
                              </p>
                            )}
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

                        <div className="flex flex-wrap items-center gap-3 pt-2">
                          <button
                            type="button"
                            className="bauhaus-btn-secondary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center whitespace-nowrap rounded-md px-4 text-type-sm font-medium"
                            onClick={handleStillLearning}
                          >
                            Still learning (ask again)
                          </button>
                          <button
                            type="button"
                            disabled={!canMarkRemembered}
                            className="bauhaus-btn-primary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md px-5 text-type-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50"
                            onClick={handleRemembered}
                          >
                            <Check className="h-4 w-4" aria-hidden="true" />
                            <span>I remember it</span>
                          </button>
                        </div>
                      </>
                    );
                  })()}
                </div>
              ) : (
                <div
                  className="space-y-3 border-t pt-5"
                  style={{ borderColor: "var(--border)" }}
                >
                  <label
                    htmlFor="remember-write-input"
                    className="block text-type-sm font-medium"
                    style={{ color: "var(--muted)" }}
                  >
                    Type the German word from memory (include der/die/das for
                    nouns)
                  </label>
                  <input
                    ref={rememberInputRef}
                    id="remember-write-input"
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
                    className="min-h-11 w-full rounded-md border px-3.5 text-type-body"
                    style={{
                      backgroundColor: "var(--surface)",
                      borderColor: "var(--border-strong)",
                      color: "var(--text)",
                    }}
                  />
                  <UmlautBar
                    onInsert={(char) =>
                      insertUmlaut(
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
                  <div className="flex flex-wrap items-center gap-3 pt-1">
                    <button
                      type="button"
                      className="bauhaus-btn-primary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-md px-5 text-type-sm font-semibold"
                      onClick={handleCheckRememberAnswer}
                    >
                      <Check className="h-4 w-4" aria-hidden="true" />
                      <span>Check written answer</span>
                    </button>
                    <button
                      type="button"
                      className="bauhaus-btn-secondary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-md px-4 text-type-sm font-medium"
                      onClick={() => {
                        setRememberHint(null);
                        setRememberBanner(null);
                        setRevealed(true);
                      }}
                    >
                      <Eye className="h-4 w-4" aria-hidden="true" />
                      <span>Reveal answer</span>
                    </button>
                  </div>
                </div>
              )}
            </article>
          ) : (
            <article
              className="space-y-5 rounded-xl border p-5 sm:p-7"
              style={{
                backgroundColor: "var(--surface)",
                borderColor: "var(--border)",
              }}
            >
              <div className="flex items-center gap-2.5">
                <CheckCircle2
                  className="h-6 w-6 shrink-0"
                  aria-hidden="true"
                  style={{ color: "var(--accent)" }}
                />
                <h2 className="text-type-heading font-semibold">
                  Memory check complete ({batch.length} words)
                </h2>
              </div>

              <ul className="m-0 grid list-none grid-cols-1 gap-2 p-0 sm:grid-cols-2">
                {batch.map((item) => (
                  <li
                    key={item.id}
                    className="flex flex-wrap items-baseline gap-2 rounded-lg px-3.5 py-2.5"
                    style={{ backgroundColor: "var(--surface-subtle)" }}
                  >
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
                    <span
                      className="text-type-sm"
                      style={{ color: "var(--muted)" }}
                    >
                      {item.en}
                    </span>
                  </li>
                ))}
              </ul>

              <div
                className="flex flex-wrap items-center gap-3 border-t pt-4"
                style={{ borderColor: "var(--border)" }}
              >
                <button
                  type="button"
                  className="bauhaus-btn-primary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-md px-5 text-type-sm font-semibold"
                  onClick={() =>
                    onStartPractice(
                      activeStage,
                      "stage",
                      batch.map((w) => w.id),
                    )
                  }
                >
                  <span>Exercise these {batch.length} words</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="bauhaus-btn-secondary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center whitespace-nowrap rounded-md px-4 text-type-sm font-medium disabled:cursor-not-allowed disabled:opacity-50"
                  onClick={handleNextBatch}
                  disabled={vocab.length <= batchSize}
                >
                  Next batch of words
                </button>
              </div>
            </article>
          )}
        </div>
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
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p
              className="text-type-sm m-0 tabular-nums"
              style={{ color: "var(--muted)" }}
            >
              {vocab.length} words in {activeStage}
            </p>
            {renderExpandControls("vocab")}
          </div>

          {expandMessage && (
            <p
              role="status"
              className="status-ok m-0 rounded-md border px-4 py-2.5 text-type-sm"
            >
              {expandMessage}
            </p>
          )}
          {expandError && (
            <p
              role="alert"
              className="status-err m-0 rounded-md border px-4 py-2.5 text-type-sm"
            >
              {expandError}
            </p>
          )}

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
                            {item.article ? (
                              <span
                                className={`rounded border px-1.5 py-0.5 text-type-sm font-semibold gender-${item.article}`}
                              >
                                {item.article}
                              </span>
                            ) : (
                              <span
                                className="text-type-sm"
                                style={{ color: "var(--muted)" }}
                              >
                                {item.pos}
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
        </div>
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
      {view === "reader" && (
        <div className="space-y-5">
          <div className="space-y-1">
            <h1 className="text-type-heading font-semibold">
              Survival & Email Reader
            </h1>
            <p
              className="text-type-sm m-0 max-w-[65ch]"
              style={{ color: "var(--muted)" }}
            >
              Decode German emails, messages, and daily dialogues with noun
              genders, EN + VI lookup, audio playback, and one-click deck save.
            </p>
          </div>

          <div
            className="flex flex-wrap gap-2"
            role="group"
            aria-label="Real-world German scenarios"
          >
            {SURVIVAL_SCENARIOS.map((scenario) => {
              const active = readerText.trim() === scenario.text.trim();
              return (
                <button
                  key={scenario.id}
                  className={`ui-transition min-h-11 shrink-0 cursor-pointer whitespace-nowrap rounded-md px-3 text-type-sm font-medium ${active ? "bauhaus-btn-primary" : "bauhaus-btn-secondary"}`}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    setReaderText(scenario.text);
                    setReaderTokens(null);
                    setReaderError(null);
                  }}
                >
                  {scenario.label} ({scenario.level})
                </button>
              );
            })}
          </div>

          <div
            className="space-y-4 rounded-xl border p-5"
            style={{
              backgroundColor: "var(--surface)",
              borderColor: "var(--border)",
            }}
          >
            <div className="space-y-2">
              <label
                htmlFor="survival-reader-input"
                className="text-type-sm block font-medium"
                style={{ color: "var(--muted)" }}
              >
                Paste any German email, message, or text
              </label>
              <textarea
                id="survival-reader-input"
                rows={4}
                value={readerText}
                onChange={(e) => {
                  setReaderText(e.target.value);
                  setReaderTokens(null);
                }}
                placeholder="Paste a German email, WhatsApp message, or letter..."
                className="w-full rounded-md border px-3.5 py-2.5 text-type-body"
                style={{
                  backgroundColor: "var(--surface)",
                  borderColor: "var(--border-strong)",
                  color: "var(--text)",
                }}
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                className="bauhaus-btn-primary ui-transition min-h-11 shrink-0 cursor-pointer whitespace-nowrap rounded-md px-5 text-type-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50"
                disabled={readerLoading}
                onClick={() => void handleAnalyzeReader()}
              >
                {readerLoading ? "Analyzing..." : "Analyze & Read"}
              </button>
              <button
                type="button"
                className="bauhaus-btn-secondary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md px-3.5 text-type-sm font-medium"
                onClick={() => handlePlayReader(1.0)}
              >
                <Volume2 className="h-4 w-4" aria-hidden="true" />
                <span>
                  {readerPlayingRate === 1.0 ? "Playing 1.0x" : "Listen 1.0x"}
                </span>
              </button>
              <button
                type="button"
                className="bauhaus-btn-secondary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md px-3.5 text-type-sm font-medium"
                onClick={() => handlePlayReader(0.8)}
              >
                <Volume2 className="h-4 w-4" aria-hidden="true" />
                <span>
                  {readerPlayingRate === 0.8 ? "Playing 0.8x" : "Slow 0.8x"}
                </span>
              </button>
              <button
                type="button"
                className="bauhaus-btn-secondary ui-transition min-h-11 shrink-0 cursor-pointer whitespace-nowrap rounded-md px-3.5 text-type-sm font-medium"
                aria-pressed={readerShowAll}
                onClick={() => setReaderShowAll((v) => !v)}
              >
                {readerShowAll ? "Articles: All" : "Articles: Omitted"}
              </button>
            </div>

            {readerError && (
              <p
                role="alert"
                className="status-err m-0 rounded-md border px-3.5 py-2.5 text-type-sm"
              >
                {readerError}
              </p>
            )}

            {readerTokens && (
              <div
                className="space-y-2 border-t pt-4"
                style={{ borderColor: "var(--border)" }}
              >
                <p
                  className="text-type-sm m-0 font-medium"
                  style={{ color: "var(--muted)" }}
                >
                  Click any word for EN + VI meaning, audio, and 1-click Save.
                </p>
                <div
                  className="rounded-lg px-4 py-4 text-type-body"
                  style={{ backgroundColor: "var(--surface-subtle)" }}
                >
                  <GermanAnnotatedText
                    tokens={readerTokens}
                    showAllArticles={readerShowAll}
                    sentenceDe={readerText}
                  />
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
