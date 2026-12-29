export type GermanArticle = "der" | "die" | "das" | "";

export type GrammarRole =
  | "noun"
  | "case_article"
  | "connector"
  | "modal_verb"
  | "separable_prefix"
  | "case"
  | "subord"
  | "modal"
  | "sep"
  | null;

export interface AnnotatedToken {
  text: string;
  is_noun: boolean;
  lemma: string | null;
  article: GermanArticle | null;
  plural: string | null;
  omitted_article: boolean;
  grammar_role: GrammarRole;
  en: string | null;
  vi: string | null;
}

export interface RawCue {
  start_ms: number;
  end_ms: number;
  text: string;
}

export type CaptionSourceLang = "de" | "en" | "vi" | "auto";

export interface AlignedCue {
  index: number;
  start_ms: number;
  end_ms: number;
  text_de: string;
  text_en: string;
  text_vi: string;
  source_lang?: CaptionSourceLang;
}

export interface EnrichedCue extends AlignedCue {
  translation_source?: string;
  tokens: AnnotatedToken[];
}

export interface EnrichResponse {
  video_id: string | null;
  gemini_enabled: boolean;
  cues: EnrichedCue[];
}

export interface HealthResponse {
  status: string;
  stages: number;
  gemini_enabled: boolean;
  whisper_enabled: boolean;
}

export interface SaveVocabRequest {
  lemma: string;
  article?: GermanArticle;
  plural?: string;
  en?: string;
  vi?: string;
  example_de?: string;
  example_en?: string;
  example_vi?: string;
  stage_code?: string;
}

export interface SaveVocabResponse {
  vocab_id: string;
  already_saved: boolean;
  stage_code: string;
  lemma: string;
  article: string;
  plural: string;
  en: string;
  vi: string;
  example_de: string;
  example_en: string;
  example_vi: string;
}

export interface WordLookupResponse {
  word: string;
  lemma: string;
  pos: string;
  article: GermanArticle | "";
  plural: string;
  en: string;
  vi: string;
  note_en: string;
  note_vi: string;
  source: string;
}

export type OverlayFontSize = "sm" | "md" | "lg" | "xl";

export function isOverlayFontSize(value: unknown): value is OverlayFontSize {
  return value === "sm" || value === "md" || value === "lg" || value === "xl";
}

export type SubtitlePlacement = "below" | "side" | "overlay";

export function isSubtitlePlacement(
  value: unknown,
): value is SubtitlePlacement {
  return value === "below" || value === "side" || value === "overlay";
}

export interface ExtensionSettings {
  enabled: boolean;
  backendUrl: string;
  showDE: boolean;
  showVI: boolean;
  showEN: boolean;
  showAllArticles: boolean;
  showGrammarHighlights: boolean;
  autoPauseOnLookup: boolean;
  hideNativeCaptions: boolean;
  fontSize: OverlayFontSize;
  placement: SubtitlePlacement;
  opacity: number;
  distractionGateEnabled: boolean;
  distractionPassMinutes: number;
  readingImmersionEnabled: boolean;
}

export const DEFAULT_SETTINGS: ExtensionSettings = {
  enabled: true,
  backendUrl: "http://127.0.0.1:8765",
  showDE: true,
  showVI: true,
  showEN: true,
  showAllArticles: false,
  showGrammarHighlights: true,
  autoPauseOnLookup: true,
  hideNativeCaptions: true,
  fontSize: "md",
  placement: "below",
  opacity: 0.88,
  distractionGateEnabled: true,
  distractionPassMinutes: 15,
  readingImmersionEnabled: true,
};

export interface HabitQuizCard {
  id: string;
  vocab_id?: string;
  prompt_type?: string;
  lemma: string;
  article: GermanArticle;
  plural: string;
  en: string;
  vi: string;
  example_de: string;
  example_en: string;
  example_vi: string;
  prompt: string;
  prompt_de?: string;
  explanation_en?: string;
  explanation_vi?: string;
  options: string[];
  correct_answer: string;
  stage_code?: string;
}

export interface HabitQuizResponse {
  cards: HabitQuizCard[];
  source: "backend" | "offline";
}

export interface HabitWordlistEntry {
  lemma: string;
  article: GermanArticle;
  plural: string;
  en: string;
  vi: string;
  example_de: string;
  example_en?: string;
  example_vi?: string;
}

export interface HabitWordlistResponse {
  words: HabitWordlistEntry[];
  source: "backend" | "offline";
}

export interface HabitCompleteRequest {
  vocab_ids?: string[];
  completed_count: number;
  correct_count: number;
  source?: string;
  host: string;
  pass_minutes: number;
}

export interface HabitCompleteResponse {
  recorded: boolean;
  pass_until?: number;
}

export type BackgroundRequest =
  | { type: "HEALTH_CHECK"; backendUrl?: string }
  | {
      type: "ENRICH_CUES";
      backendUrl?: string;
      videoId?: string | null;
      videoTitle?: string | null;
      includeTranslations?: boolean;
      cues: AlignedCue[];
    }
  | {
      type: "SAVE_VOCAB";
      backendUrl?: string;
      payload: SaveVocabRequest;
    }
  | {
      type: "SPEAK_TTS";
      backendUrl?: string;
      text: string;
      rate?: number;
    }
  | {
      type: "LOOKUP_WORD";
      backendUrl?: string;
      word: string;
      sentence_de?: string;
      sentence_en?: string;
      sentence_vi?: string;
    }
  | {
      type: "FETCH_HABIT_QUIZ";
      backendUrl?: string;
      limit?: number;
    }
  | {
      type: "COMPLETE_HABIT_QUIZ";
      backendUrl?: string;
      payload: HabitCompleteRequest;
    }
  | {
      type: "FETCH_WORDLIST";
      backendUrl?: string;
      limit?: number;
    };

export type BackgroundResponse<T = unknown> =
  { ok: true; data: T } | { ok: false; error: string; offline?: boolean };

const LOCAL_BACKEND_RE =
  /^http:\/\/(127\.0\.0\.1|localhost)(?::(\d{1,5}))?\/?$/;

export function isValidLocalBackendUrl(url: string): boolean {
  if (typeof url !== "string") return false;
  const trimmed = url.trim();
  const match = LOCAL_BACKEND_RE.exec(trimmed);
  if (!match) return false;
  if (match[2] !== undefined) {
    const port = Number(match[2]);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return false;
  }
  return true;
}

export function normalizeBackendUrl(url: string): string {
  return url.trim().replace(/\/+$/, "");
}
