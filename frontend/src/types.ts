export type GermanArticle = "der" | "die" | "das";

export type GrammarRole =
  | "case_article"
  | "connector"
  | "modal_verb"
  | "separable_prefix"
  | "noun"
  | null;

export type ExerciseType =
  | "article_gender"
  | "grammar_cloze"
  | "sentence_order"
  | "trilingual_translate"
  | "speaking_repeat";

export type ExamMode = "revision" | "mock_exam" | "limit_test";

export type ThemeMode = "light" | "dark";

export interface HealthResponse {
  status: string;
  stages: number;
  gemini_enabled: boolean;
  whisper_enabled: boolean;
}

export interface StageSummary {
  code: string;
  title_de: string;
  title_en: string;
  title_vi: string;
  order_index: number;
  unlocked: boolean;
  mastered: boolean;
  concept_count: number;
  mastered_concepts: number;
  vocab_count: number;
}

export interface StageDetail {
  code: string;
  title_de: string;
  title_en: string;
  title_vi: string;
  order_index: number;
  unlocked: boolean;
  mastered: boolean;
  learned_vocab_count?: number;
}

export interface GrammarConcept {
  id: string;
  stage_code: string;
  title_de: string;
  title_en: string;
  title_vi: string;
  explanation_en: string;
  explanation_vi: string;
  formula: string;
  examples: string[];
  order_index: number;
}

export interface VocabItem {
  id: string;
  stage_code: string;
  lemma: string;
  article: GermanArticle | null;
  plural: string;
  pos: string;
  en: string;
  vi: string;
  example_de: string;
  example_en: string;
  example_vi: string;
  learned?: boolean;
  attempts?: number;
  mastery_score?: number;
  next_review_at?: string | null;
}

export interface UserPrefsResponse {
  write_rep_target: number;
}

export interface CurriculumResponse {
  stage: StageDetail;
  concepts: GrammarConcept[];
  vocab: VocabItem[];
}

export interface AnnotatedToken {
  text: string;
  is_noun: boolean;
  lemma: string;
  article: GermanArticle | null;
  plural: string;
  omitted_article: boolean;
  grammar_role: GrammarRole;
  en: string;
  vi: string;
}

export interface AnnotateResponse {
  text: string;
  tokens: AnnotatedToken[];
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

export interface VocabExpandResponse {
  stage_code: string;
  topic: string;
  gemini_enabled: boolean;
  added_count: number;
  skipped_duplicates: number;
  total_stage_vocab: number;
  items: VocabItem[];
}

export interface GrammarRule {
  title_de: string;
  title_en: string;
  title_vi: string;
  explanation_en: string;
  explanation_vi: string;
}

export interface ExerciseResponse {
  exercise_id: string;
  question_hash: string;
  stage: string;
  concept_id: string;
  vocab_id: string | null;
  exercise_type: ExerciseType;
  prompt_de: string;
  prompt_en: string;
  prompt_vi: string;
  annotated_tokens: AnnotatedToken[];
  options: string[];
  expected_hint: string;
  grammar_rule: GrammarRule;
}

export interface ExerciseSubmitRequest {
  exercise_id: string;
  question_hash: string;
  concept_id: string | null;
  vocab_id: string | null;
  answer: string;
}

export interface ExerciseSubmitResponse {
  correct: boolean;
  expected_answer: string;
  user_answer: string;
  explanation_en: string;
  explanation_vi: string;
  annotated_solution: AnnotatedToken[];
  next_review_days: number;
  variant_queued: boolean;
}

export interface ExamQuestion {
  question_id: string;
  question_hash: string;
  stage: string;
  concept_id: string;
  exercise_type: ExerciseType;
  prompt_de: string;
  prompt_en: string;
  prompt_vi: string;
  annotated_tokens: AnnotatedToken[];
  options: string[];
  expected_hint: string;
}

export interface ExamStartResponse {
  exam_id: string;
  stage: string;
  mode: ExamMode;
  pass_threshold: number;
  questions: ExamQuestion[];
}

export interface ExamAnswerItem {
  question_id: string;
  answer: string;
}

export interface ExamQuestionResult {
  question_id: string;
  concept_id: string;
  correct: boolean;
  user_answer: string;
  expected_answer: string;
  explanation_en: string;
  explanation_vi: string;
}

export interface ExamSubmitResponse {
  exam_id: string;
  score_pct: number;
  passed: boolean;
  unlocked_next_stage: string | null;
  results: ExamQuestionResult[];
}

export type WordPronunciationStatus = "exact" | "close" | "wrong" | "missed";

export interface SpeakingWordResult {
  target: string;
  spoken: string;
  status: WordPronunciationStatus;
  tip_en: string;
  tip_vi: string;
}

export interface SpeakingResult {
  overall_score: number;
  transcript: string;
  words: SpeakingWordResult[];
  summary_en: string;
  summary_vi: string;
}

export interface SpeakingEvaluateRequest {
  target_text: string;
  spoken_text?: string;
  audio?: Blob;
  filename?: string;
}

export interface TickerTip {
  id: string;
  category: KnowledgeCategory;
  title_en: string;
  title_vi: string;
  body_en: string;
  body_vi: string;
  example_de: string;
}

export interface TickerItem {
  vocab_id: string;
  article: GermanArticle | "";
  lemma: string;
  plural: string;
  en: string;
  vi: string;
  stage: string;
  example_de: string;
  example_en: string;
  example_vi: string;
  tip?: TickerTip | null;
  words_completed_since_snooze?: number;
}

export interface SnoozeResponse {
  snoozed_until: string | null;
  accepted: boolean;
  required_words: number;
}

export interface HabitCompleteResponse {
  updated_count: number;
  words_completed_since_snooze: number;
  required_snooze_words: number;
  source: string;
}

export interface WeakConcept {
  concept_id: string;
  stage_code: string;
  title_de: string;
  title_en: string;
  title_vi: string;
  mastery_score: number;
  attempts: number;
  correct_count: number;
}

export interface StatsResponse {
  today_completed: number;
  total_completed: number;
  mastered_concepts: number;
  total_concepts: number;
  active_stage: string;
  weak_concepts: WeakConcept[];
}

export type TextbookPageStatus =
  "pending" | "extracted" | "no_content" | "failed";

export interface TextbookSummary {
  book_id: string;
  filename: string;
  default_stage_code: string;
  book_kind: string;
  total_pages: number;
  pending_pages: number;
  extracted_pages: number;
  no_content_pages: number;
  failed_pages: number;
  coverage_pct: number;
  missing_gaps: number;
  concepts_count: number;
  vocab_count: number;
  exercises_count: number;
  registered_at: string;
  updated_at: string;
}

export interface TextbooksSummaryResponse {
  books_dir: string;
  total_books: number;
  total_pages: number;
  completed_pages: number;
  coverage_pct: number;
  books: TextbookSummary[];
}

export interface TextbookLedgerPage {
  page_number: number;
  status: TextbookPageStatus;
  extraction_method: string;
  detected_stage_code: string;
  chapter_label: string;
  concepts_count: number;
  vocab_count: number;
  exercises_count: number;
  error_message: string;
  processed_at: string | null;
}

export interface TextbookLedgerResponse {
  book: TextbookSummary;
  status_filter: TextbookPageStatus | null;
  offset: number;
  limit: number;
  total_matching: number;
  pages: TextbookLedgerPage[];
}

export interface TextbookExerciseItem {
  id: string;
  stage_code: string;
  concept_id: string;
  vocab_id: string | null;
  exercise_type: ExerciseType | string;
  prompt_de: string;
  prompt_en: string;
  prompt_vi: string;
  expected_answer: string;
  expected_hint: string;
  options: string[];
}

export interface TextbookPageDetail {
  book_id: string;
  page_number: number;
  status: TextbookPageStatus;
  extraction_method: string;
  detected_stage_code: string;
  chapter_label: string;
  raw_text: string;
  page_hash: string;
  concepts_count: number;
  vocab_count: number;
  exercises_count: number;
  error_message: string;
  processed_at: string | null;
  concepts: GrammarConcept[];
  vocab: VocabItem[];
  exercises: TextbookExerciseItem[];
}

export interface TextbookIngestRequest {
  start_page?: number;
  end_page?: number;
  max_pages?: number;
  force?: boolean;
  retry_failed?: boolean;
  use_gemini?: boolean;
}

export interface TextbookIngestResponse {
  book_id: string;
  processed: number;
  results: Array<Omit<TextbookPageDetail, "concepts" | "vocab" | "exercises">>;
  book_summary: TextbookSummary;
}

export type KnowledgeCategory =
  | "efficiency_tip"
  | "grammar_hack"
  | "false_friend"
  | "fun_fact"
  | "culture_note"
  | "personal_note";

export interface KnowledgeItem {
  id: string;
  category: KnowledgeCategory;
  stage_code: string;
  title_en: string;
  title_vi: string;
  body_en: string;
  body_vi: string;
  example_de: string;
  example_en: string;
  example_vi: string;
  tags: string[];
  is_builtin: boolean;
  is_pinned: boolean;
  created_at: string;
  updated_at: string;
  annotated_example?: AnnotatedToken[];
}

export interface KnowledgeListResponse {
  total: number;
  counts_by_category: Record<string, number>;
  items: KnowledgeItem[];
}

export interface KnowledgeCreateRequest {
  category?: KnowledgeCategory;
  stage_code?: string;
  title_en: string;
  title_vi?: string;
  body_en: string;
  body_vi?: string;
  example_de?: string;
  example_en?: string;
  example_vi?: string;
  tags?: string[];
  is_pinned?: boolean;
}

export interface KnowledgeUpdateRequest {
  category?: KnowledgeCategory;
  stage_code?: string;
  title_en?: string;
  title_vi?: string;
  body_en?: string;
  body_vi?: string;
  example_de?: string;
  example_en?: string;
  example_vi?: string;
  tags?: string[];
  is_pinned?: boolean;
}

export type ResourceCategory =
  "grammar" | "vocab" | "dictionary" | "listening" | "reading" | "exam";

export interface LearningResource {
  id: string;
  category: ResourceCategory;
  level_range: string;
  title: string;
  url: string;
  description_en: string;
  description_vi: string;
  how_to_use_en: string;
  how_to_use_vi: string;
  is_free: boolean;
  is_builtin: boolean;
  is_bookmarked: boolean;
  created_at: string;
}

export interface ResourceListResponse {
  total: number;
  counts_by_category: Record<string, number>;
  resources: LearningResource[];
}

export interface ResourceCreateRequest {
  category: ResourceCategory;
  level_range?: string;
  title: string;
  url: string;
  description_en: string;
  description_vi?: string;
  how_to_use_en?: string;
  how_to_use_vi?: string;
  is_free?: boolean;
  is_bookmarked?: boolean;
}

export interface ResourceUpdateRequest {
  category?: ResourceCategory;
  level_range?: string;
  title?: string;
  url?: string;
  description_en?: string;
  description_vi?: string;
  how_to_use_en?: string;
  how_to_use_vi?: string;
  is_free?: boolean;
  is_bookmarked?: boolean;
}

export interface DeleteResponse {
  deleted: boolean;
  id: string;
}

export type PracticeSource = "stage" | "youtube";

export interface WatchedVideoSummary {
  video_id: string;
  title: string;
  cue_count: number;
  first_watched_at: string;
  last_watched_at: string;
}

export interface ImmersionVocabWord {
  id: number;
  lemma: string;
  article: GermanArticle | "";
  plural: string;
  en: string;
  vi: string;
  example_de: string;
  example_en: string;
  example_vi: string;
  video_id: string;
  video_title: string;
  hit_count: number;
  distinct_videos: number;
  last_seen_at: string;
  already_saved: boolean;
  vocab_id: string | null;
}

export interface ImmersionDigestResponse {
  total_videos: number;
  total_mined_words: number;
  saved_count: number;
  videos: WatchedVideoSummary[];
  words: ImmersionVocabWord[];
}

export interface ImmersionPromoteRequest {
  words?: Array<{ lemma: string; article?: string }>;
  top_n?: number;
  stage_code?: string;
  video_id?: string;
}

export interface ImmersionPromoteResponse {
  promoted_count: number;
  already_saved_count: number;
  vocab_ids: string[];
  items: Array<Record<string, unknown>>;
}

export type EncounteredWordFilter =
  "all" | "weak" | "learned" | "media" | "lookup";

export type EncounteredWordStatus = "mastered" | "learning" | "seen";

export interface EncounteredWordItem {
  word_key: string;
  vocab_id: string | null;
  lemma: string;
  article: GermanArticle | "";
  plural: string;
  pos: string;
  stage_code: string;
  en: string;
  vi: string;
  example_de: string;
  example_en: string;
  example_vi: string;
  sources: string[];
  seen_count: number;
  attempts: number;
  correct_count: number;
  mastery_score: number;
  status: EncounteredWordStatus;
  last_seen_at: string;
}

export interface EncounteredWordsCounts {
  all: number;
  weak: number;
  mastered: number;
  media: number;
  lookup: number;
}

export interface EncounteredWordsResponse {
  total: number;
  counts: EncounteredWordsCounts;
  items: EncounteredWordItem[];
}

export interface VocabEncounterResponse {
  recorded_count: number;
  word_keys: string[];
}
