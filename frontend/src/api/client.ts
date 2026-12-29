import type {
  AnnotateResponse,
  CurriculumResponse,
  DeleteResponse,
  EncounteredWordFilter,
  EncounteredWordsResponse,
  ExamAnswerItem,
  ExamMode,
  ExamStartResponse,
  ExamSubmitResponse,
  ExerciseResponse,
  ExerciseSubmitRequest,
  ExerciseSubmitResponse,
  ExerciseType,
  HabitCompleteResponse,
  HealthResponse,
  ImmersionDigestResponse,
  ImmersionPromoteRequest,
  ImmersionPromoteResponse,
  KnowledgeCategory,
  KnowledgeCreateRequest,
  KnowledgeItem,
  KnowledgeListResponse,
  KnowledgeUpdateRequest,
  LearningResource,
  PracticeSource,
  ResourceCategory,
  ResourceCreateRequest,
  ResourceListResponse,
  ResourceUpdateRequest,
  SaveVocabResponse,
  SnoozeResponse,
  SpeakingEvaluateRequest,
  SpeakingResult,
  StageSummary,
  StatsResponse,
  TextbookIngestRequest,
  TextbookIngestResponse,
  TextbookLedgerResponse,
  TextbookPageDetail,
  TextbookPageStatus,
  TextbooksSummaryResponse,
  ThemeMode,
  TickerItem,
  UserPrefsResponse,
  VocabEncounterResponse,
  VocabExpandResponse,
  WordLookupResponse,
} from "../types";

export class ApiError extends Error {
  status: number;
  detail: string;

  constructor(status: number, detail: string) {
    super(detail);
    this.name = "ApiError";
    this.status = status;
    this.detail = detail;
  }
}

const API_BASE = "/api";

async function requestJson<T>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    method: init.method ?? "GET",
  });
  if (!res.ok) {
    let detail = `Request failed (${res.status})`;
    try {
      const data = (await res.json()) as { detail?: string };
      if (data && typeof data.detail === "string") {
        detail = data.detail;
      }
    } catch {
      // keep HTTP status fallback
    }
    throw new ApiError(res.status, detail);
  }
  return (await res.json()) as T;
}

export function getHealth(): Promise<HealthResponse> {
  return requestJson<HealthResponse>("/health");
}

export function getStages(): Promise<StageSummary[]> {
  return requestJson<StageSummary[]>("/stages");
}

export function getCurriculum(code: string): Promise<CurriculumResponse> {
  return requestJson<CurriculumResponse>(
    `/stages/${encodeURIComponent(code)}/curriculum`,
  );
}

export function annotateText(text: string): Promise<AnnotateResponse> {
  return requestJson<AnnotateResponse>("/annotate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text }),
  });
}

export function lookupWord(payload: {
  word: string;
  sentence_de?: string;
  sentence_en?: string;
  sentence_vi?: string;
}): Promise<WordLookupResponse> {
  return requestJson<WordLookupResponse>("/lookup", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      word: payload.word,
      sentence_de: payload.sentence_de ?? "",
      sentence_en: payload.sentence_en ?? "",
      sentence_vi: payload.sentence_vi ?? "",
    }),
  });
}

export function saveVocabWord(payload: {
  lemma: string;
  article?: string;
  plural?: string;
  en?: string;
  vi?: string;
  example_de?: string;
  example_en?: string;
  example_vi?: string;
}): Promise<SaveVocabResponse> {
  return requestJson<SaveVocabResponse>("/vocab/save", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      lemma: payload.lemma,
      article: payload.article ?? "",
      plural: payload.plural ?? "",
      en: payload.en ?? "",
      vi: payload.vi ?? "",
      example_de: payload.example_de ?? "",
      example_en: payload.example_en ?? "",
      example_vi: payload.example_vi ?? "",
    }),
  });
}

export function recordWordEncounter(payload: {
  vocab_ids?: string[];
  words?: Array<Record<string, unknown>>;
  source?: string;
}): Promise<VocabEncounterResponse> {
  return requestJson<VocabEncounterResponse>("/vocab/encounter", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      vocab_ids: payload.vocab_ids ?? [],
      words: payload.words ?? [],
      source: payload.source ?? "learn",
    }),
  });
}

export function getEncounteredWords(params?: {
  search?: string;
  filter?: EncounteredWordFilter;
  stage?: string;
  limit?: number;
}): Promise<EncounteredWordsResponse> {
  const query = new URLSearchParams();
  if (params?.search?.trim()) {
    query.set("search", params.search.trim());
  }
  if (params?.filter) {
    query.set("filter", params.filter);
  }
  if (params?.stage?.trim()) {
    query.set("stage", params.stage.trim());
  }
  if (typeof params?.limit === "number") {
    query.set("limit", String(params.limit));
  }
  const suffix = query.toString() ? `?${query.toString()}` : "";
  return requestJson<EncounteredWordsResponse>(`/vocab/encountered${suffix}`);
}

export function getNextExercise(
  stage = "A1.1",
  mode = "practice",
  types?: ExerciseType[],
  source?: PracticeSource,
  vocabIds?: string[],
): Promise<ExerciseResponse> {
  const params = new URLSearchParams({ stage, mode });
  if (types && types.length > 0) {
    params.set("types", types.join(","));
  }
  if (source === "youtube") {
    params.set("source", "youtube");
  }
  if (vocabIds && vocabIds.length > 0) {
    params.set("vocab_ids", vocabIds.join(","));
  }
  return requestJson<ExerciseResponse>(`/exercises/next?${params.toString()}`);
}

export function expandStageVocab(payload: {
  stage_code: string;
  topic?: string;
  count?: number;
}): Promise<VocabExpandResponse> {
  return requestJson<VocabExpandResponse>("/vocab/expand", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      stage_code: payload.stage_code,
      topic: payload.topic ?? "Everyday life",
      count: payload.count ?? 15,
    }),
  });
}

export function getImmersionDigest(
  limit = 30,
  videoId?: string,
): Promise<ImmersionDigestResponse> {
  const params = new URLSearchParams({ limit: String(limit) });
  if (videoId && videoId.trim()) {
    params.set("video_id", videoId.trim());
  }
  return requestJson<ImmersionDigestResponse>(
    `/immersion/digest?${params.toString()}`,
  );
}

export function promoteImmersionWords(
  payload: ImmersionPromoteRequest,
): Promise<ImmersionPromoteResponse> {
  return requestJson<ImmersionPromoteResponse>("/immersion/promote", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export function submitExercise(
  payload: ExerciseSubmitRequest,
): Promise<ExerciseSubmitResponse> {
  return requestJson<ExerciseSubmitResponse>("/exercises/submit", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export function startExam(
  stage: string,
  mode: ExamMode,
): Promise<ExamStartResponse> {
  return requestJson<ExamStartResponse>("/exams/start", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ stage, mode }),
  });
}

export function submitExam(
  examId: string,
  answers: ExamAnswerItem[],
): Promise<ExamSubmitResponse> {
  return requestJson<ExamSubmitResponse>(
    `/exams/${encodeURIComponent(examId)}/submit`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ answers }),
    },
  );
}

export function evaluateSpeaking(
  payload: SpeakingEvaluateRequest,
): Promise<SpeakingResult> {
  if (payload.audio) {
    const form = new FormData();
    form.append("target_text", payload.target_text);
    form.append("audio", payload.audio, payload.filename ?? "recording.webm");
    if (payload.spoken_text && payload.spoken_text.trim()) {
      form.append("spoken_text", payload.spoken_text.trim());
    }
    return requestJson<SpeakingResult>("/speaking/evaluate", {
      method: "POST",
      body: form,
    });
  }
  return requestJson<SpeakingResult>("/speaking/evaluate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      target_text: payload.target_text,
      spoken_text: payload.spoken_text ?? "",
    }),
  });
}

export function getTtsUrl(
  text: string,
  rate = 1.0,
  lang: "de" | "vi" = "de",
): string {
  const params = new URLSearchParams({ text, rate: String(rate) });
  if (lang !== "de") {
    params.set("lang", lang);
  }
  return `${API_BASE}/tts?${params.toString()}`;
}

export function getTicker(): Promise<TickerItem> {
  return requestJson<TickerItem>("/daemon/ticker");
}

export function requestSnooze(
  minutes: number,
  wordsCompleted: number,
): Promise<SnoozeResponse> {
  return requestJson<SnoozeResponse>("/daemon/snooze", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ minutes, words_completed: wordsCompleted }),
  });
}

export function completeHabitQuiz(payload: {
  vocab_ids: string[];
  correct_count: number;
  source?: string;
}): Promise<HabitCompleteResponse> {
  return requestJson<HabitCompleteResponse>("/habit/complete", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      vocab_ids: payload.vocab_ids,
      correct_count: payload.correct_count,
      source: payload.source ?? "popup",
    }),
  });
}

export function getStats(): Promise<StatsResponse> {
  return requestJson<StatsResponse>("/stats");
}

export function getPrefs(): Promise<UserPrefsResponse> {
  return requestJson<UserPrefsResponse>("/prefs");
}

export function updatePrefs(payload: {
  write_rep_target: number;
}): Promise<UserPrefsResponse> {
  return requestJson<UserPrefsResponse>("/prefs", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export function getTextbooks(): Promise<TextbooksSummaryResponse> {
  return requestJson<TextbooksSummaryResponse>("/textbooks");
}

export function scanTextbooks(): Promise<TextbooksSummaryResponse> {
  return requestJson<TextbooksSummaryResponse>("/textbooks/scan", {
    method: "POST",
  });
}

export function getTextbookLedger(
  bookId: string,
  params?: {
    status?: TextbookPageStatus | "";
    offset?: number;
    limit?: number;
  },
): Promise<TextbookLedgerResponse> {
  const query = new URLSearchParams();
  if (params?.status) {
    query.set("status", params.status);
  }
  if (typeof params?.offset === "number") {
    query.set("offset", String(params.offset));
  }
  if (typeof params?.limit === "number") {
    query.set("limit", String(params.limit));
  }
  const suffix = query.toString() ? `?${query.toString()}` : "";
  return requestJson<TextbookLedgerResponse>(
    `/textbooks/${encodeURIComponent(bookId)}/ledger${suffix}`,
  );
}

export function getTextbookPageDetail(
  bookId: string,
  pageNumber: number,
): Promise<TextbookPageDetail> {
  return requestJson<TextbookPageDetail>(
    `/textbooks/${encodeURIComponent(bookId)}/pages/${encodeURIComponent(String(pageNumber))}`,
  );
}

export function ingestTextbookPages(
  bookId: string,
  payload: TextbookIngestRequest,
): Promise<TextbookIngestResponse> {
  return requestJson<TextbookIngestResponse>(
    `/textbooks/${encodeURIComponent(bookId)}/ingest`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    },
  );
}

export function listKnowledge(params?: {
  category?: KnowledgeCategory | "";
  stage?: string;
  search?: string;
  pinned_only?: boolean;
}): Promise<KnowledgeListResponse> {
  const query = new URLSearchParams();
  if (params?.category) query.set("category", params.category);
  if (params?.stage && params.stage !== "ALL") query.set("stage", params.stage);
  if (params?.search?.trim()) query.set("search", params.search.trim());
  if (params?.pinned_only) query.set("pinned_only", "true");
  const suffix = query.toString() ? `?${query.toString()}` : "";
  return requestJson<KnowledgeListResponse>(`/knowledge${suffix}`);
}

export function getRandomKnowledge(params?: {
  category?: KnowledgeCategory | "";
  stage?: string;
  exclude_id?: string;
  pinned_only?: boolean;
}): Promise<KnowledgeItem> {
  const query = new URLSearchParams();
  if (params?.category) query.set("category", params.category);
  if (params?.stage && params.stage !== "ALL") query.set("stage", params.stage);
  if (params?.exclude_id) query.set("exclude_id", params.exclude_id);
  if (params?.pinned_only) query.set("pinned_only", "true");
  const suffix = query.toString() ? `?${query.toString()}` : "";
  return requestJson<KnowledgeItem>(`/knowledge/random${suffix}`);
}

export function createKnowledge(
  payload: KnowledgeCreateRequest,
): Promise<KnowledgeItem> {
  return requestJson<KnowledgeItem>("/knowledge", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export function updateKnowledge(
  itemId: string,
  payload: KnowledgeUpdateRequest,
): Promise<KnowledgeItem> {
  return requestJson<KnowledgeItem>(
    `/knowledge/${encodeURIComponent(itemId)}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    },
  );
}

export function deleteKnowledge(itemId: string): Promise<DeleteResponse> {
  return requestJson<DeleteResponse>(
    `/knowledge/${encodeURIComponent(itemId)}`,
    {
      method: "DELETE",
    },
  );
}

export function listResources(params?: {
  category?: ResourceCategory | "";
  level?: string;
  search?: string;
  bookmarked_only?: boolean;
}): Promise<ResourceListResponse> {
  const query = new URLSearchParams();
  if (params?.category) query.set("category", params.category);
  if (params?.level) query.set("level", params.level);
  if (params?.search?.trim()) query.set("search", params.search.trim());
  if (params?.bookmarked_only) query.set("bookmarked_only", "true");
  const suffix = query.toString() ? `?${query.toString()}` : "";
  return requestJson<ResourceListResponse>(`/resources${suffix}`);
}

export function createResource(
  payload: ResourceCreateRequest,
): Promise<LearningResource> {
  return requestJson<LearningResource>("/resources", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export function updateResource(
  resourceId: string,
  payload: ResourceUpdateRequest,
): Promise<LearningResource> {
  return requestJson<LearningResource>(
    `/resources/${encodeURIComponent(resourceId)}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    },
  );
}

export function deleteResource(resourceId: string): Promise<DeleteResponse> {
  return requestJson<DeleteResponse>(
    `/resources/${encodeURIComponent(resourceId)}`,
    {
      method: "DELETE",
    },
  );
}

const THEME_STORAGE_KEY = "dc-theme";

export function loadThemePreference(): ThemeMode {
  if (typeof window === "undefined") return "light";
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === "dark" || saved === "light") return saved;
  } catch {
    // ignore storage errors
  }
  if (
    window.matchMedia &&
    window.matchMedia("(prefers-color-scheme: dark)").matches
  ) {
    return "dark";
  }
  return "light";
}

export function applyThemePreference(theme: ThemeMode): void {
  if (typeof document !== "undefined") {
    document.documentElement.classList.toggle("dark", theme === "dark");
    document.documentElement.setAttribute("data-theme", theme);
  }
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // ignore storage errors
    }
  }
}
