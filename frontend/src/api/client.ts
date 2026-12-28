import type {
  AnnotateResponse,
  CurriculumResponse,
  ExamAnswerItem,
  ExamMode,
  ExamStartResponse,
  ExamSubmitResponse,
  ExerciseResponse,
  ExerciseSubmitRequest,
  ExerciseSubmitResponse,
  ExerciseType,
  HealthResponse,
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

export function getNextExercise(
  stage = "A1.1",
  mode = "practice",
  types?: ExerciseType[],
): Promise<ExerciseResponse> {
  const params = new URLSearchParams({ stage, mode });
  if (types && types.length > 0) {
    params.set("types", types.join(","));
  }
  return requestJson<ExerciseResponse>(`/exercises/next?${params.toString()}`);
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

export function getTtsUrl(text: string, rate = 1.0): string {
  const params = new URLSearchParams({ text, rate: String(rate) });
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

export function getStats(): Promise<StatsResponse> {
  return requestJson<StatsResponse>("/stats");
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
