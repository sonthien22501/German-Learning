import {
  buildOfflineQuizCards,
  getOfflineWordlist,
} from "../data/survivalPack";
import {
  DEFAULT_SETTINGS,
  isValidLocalBackendUrl,
  normalizeBackendUrl,
  type AlignedCue,
  type BackgroundRequest,
  type BackgroundResponse,
  type EnrichResponse,
  type EnrichedCue,
  type HabitCompleteResponse,
  type HabitQuizCard,
  type HabitQuizResponse,
  type HabitWordlistEntry,
  type HabitWordlistResponse,
  type HealthResponse,
  type SaveVocabResponse,
  type WordLookupResponse,
} from "../types";

const MAX_CACHE_ENTRIES = 500;
const ENRICH_CHUNK_SIZE = 20;
const REQUEST_TIMEOUT_MS = 15_000;
const ENRICH_TIMEOUT_MS = 25_000;
const HEALTH_PROBE_TIMEOUT_MS = 3_000;

const enrichCache = new Map<string, EnrichedCue>();
const lookupCache = new Map<string, WordLookupResponse>();

export function clearEnrichCache(): void {
  enrichCache.clear();
  lookupCache.clear();
}

function getCachedLookup(key: string): WordLookupResponse | undefined {
  const hit = lookupCache.get(key);
  if (!hit) return undefined;
  lookupCache.delete(key);
  lookupCache.set(key, hit);
  return hit;
}

function setCachedLookup(key: string, value: WordLookupResponse): void {
  if (lookupCache.has(key)) {
    lookupCache.delete(key);
  } else if (lookupCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = lookupCache.keys().next().value;
    if (oldestKey !== undefined) lookupCache.delete(oldestKey);
  }
  lookupCache.set(key, value);
}

function makeCueCacheKey(
  cue: AlignedCue,
  includeTranslations: boolean,
): string {
  return `${includeTranslations ? "1" : "0"}\u0000${cue.source_lang ?? "auto"}\u0000${cue.text_de}\u0000${cue.text_en}\u0000${cue.text_vi}`;
}

function getCachedCue(key: string): EnrichedCue | undefined {
  const hit = enrichCache.get(key);
  if (!hit) return undefined;
  // Refresh LRU order
  enrichCache.delete(key);
  enrichCache.set(key, hit);
  return hit;
}

function setCachedCue(key: string, value: EnrichedCue): void {
  if (enrichCache.has(key)) {
    enrichCache.delete(key);
  } else if (enrichCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = enrichCache.keys().next().value;
    if (oldestKey !== undefined) enrichCache.delete(oldestKey);
  }
  enrichCache.set(key, value);
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    parts.push(String.fromCharCode(...slice));
  }
  return btoa(parts.join(""));
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  fetchImpl: typeof fetch,
  timeoutMs = REQUEST_TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const rec = err as { name?: unknown; message?: unknown };
  if (rec.name === "AbortError") return true;
  return typeof rec.message === "string" && /aborted/i.test(rec.message);
}

async function isBackendReachable(
  baseUrl: string,
  fetchImpl: typeof fetch,
): Promise<boolean> {
  try {
    const res = await fetchWithTimeout(
      `${baseUrl}/api/health`,
      { method: "GET" },
      fetchImpl,
      HEALTH_PROBE_TIMEOUT_MS,
    );
    return res.ok;
  } catch {
    return false;
  }
}

function normalizeQuizCards(
  raw: unknown,
  fallbackLimit: number,
): HabitQuizCard[] {
  const list = Array.isArray(raw)
    ? raw
    : raw &&
        typeof raw === "object" &&
        Array.isArray((raw as { cards?: unknown }).cards)
      ? (raw as { cards: unknown[] }).cards
      : raw &&
          typeof raw === "object" &&
          Array.isArray((raw as { items?: unknown }).items)
        ? (raw as { items: unknown[] }).items
        : [];

  const cards: HabitQuizCard[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const lemma = typeof rec.lemma === "string" ? rec.lemma.trim() : "";
    const en = typeof rec.en === "string" ? rec.en.trim() : "";
    const options = Array.isArray(rec.options)
      ? rec.options.filter(
          (o): o is string => typeof o === "string" && Boolean(o.trim()),
        )
      : [];
    const correct =
      typeof rec.expected_answer === "string" && rec.expected_answer.trim()
        ? rec.expected_answer.trim()
        : typeof rec.correct_answer === "string" && rec.correct_answer.trim()
          ? rec.correct_answer.trim()
          : typeof rec.answer === "string" && rec.answer.trim()
            ? rec.answer.trim()
            : en;
    if (!lemma || options.length < 2 || !correct) continue;
    const article =
      rec.article === "der" || rec.article === "die" || rec.article === "das"
        ? rec.article
        : "";
    cards.push({
      id: typeof rec.id === "string" ? rec.id : `q-${lemma}`,
      vocab_id:
        typeof rec.vocab_id === "string" && rec.vocab_id.trim()
          ? rec.vocab_id.trim()
          : undefined,
      prompt_type:
        typeof rec.prompt_type === "string" && rec.prompt_type.trim()
          ? rec.prompt_type.trim()
          : undefined,
      lemma,
      article,
      plural: typeof rec.plural === "string" ? rec.plural : "",
      en,
      vi: typeof rec.vi === "string" ? rec.vi : "",
      example_de: typeof rec.example_de === "string" ? rec.example_de : "",
      example_en: typeof rec.example_en === "string" ? rec.example_en : "",
      example_vi: typeof rec.example_vi === "string" ? rec.example_vi : "",
      prompt:
        typeof rec.question_en === "string" && rec.question_en.trim()
          ? rec.question_en.trim()
          : typeof rec.prompt === "string" && rec.prompt.trim()
            ? rec.prompt.trim()
            : `What does "${article ? `${article} ` : ""}${lemma}" mean?`,
      prompt_de:
        typeof rec.prompt_de === "string" && rec.prompt_de.trim()
          ? rec.prompt_de.trim()
          : undefined,
      explanation_en:
        typeof rec.explanation_en === "string" && rec.explanation_en.trim()
          ? rec.explanation_en.trim()
          : undefined,
      explanation_vi:
        typeof rec.explanation_vi === "string" && rec.explanation_vi.trim()
          ? rec.explanation_vi.trim()
          : undefined,
      options,
      correct_answer: correct,
      stage_code:
        typeof rec.stage_code === "string" ? rec.stage_code : undefined,
    });
  }
  return cards.length > 0 ? cards : buildOfflineQuizCards(fallbackLimit);
}

function normalizeWordlist(raw: unknown): HabitWordlistEntry[] {
  const list = Array.isArray(raw)
    ? raw
    : raw &&
        typeof raw === "object" &&
        Array.isArray((raw as { words?: unknown }).words)
      ? (raw as { words: unknown[] }).words
      : raw &&
          typeof raw === "object" &&
          Array.isArray((raw as { items?: unknown }).items)
        ? (raw as { items: unknown[] }).items
        : [];
  const words: HabitWordlistEntry[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const lemma = typeof rec.lemma === "string" ? rec.lemma.trim() : "";
    if (!lemma) continue;
    const article =
      rec.article === "der" || rec.article === "die" || rec.article === "das"
        ? rec.article
        : "";
    words.push({
      lemma,
      article,
      plural: typeof rec.plural === "string" ? rec.plural : "",
      en: typeof rec.en === "string" ? rec.en.trim() : "",
      vi: typeof rec.vi === "string" ? rec.vi.trim() : "",
      example_de: typeof rec.example_de === "string" ? rec.example_de : "",
      example_en: typeof rec.example_en === "string" ? rec.example_en : "",
      example_vi: typeof rec.example_vi === "string" ? rec.example_vi : "",
    });
  }
  return words.length > 0 ? words : getOfflineWordlist();
}

export async function handleBackgroundMessage(
  msg: BackgroundRequest,
  fetchImpl: typeof fetch = fetch,
): Promise<BackgroundResponse> {
  const rawUrl = msg.backendUrl ?? DEFAULT_SETTINGS.backendUrl;
  if (!isValidLocalBackendUrl(rawUrl)) {
    return { ok: false, error: "Invalid backend URL: localhost only" };
  }
  const baseUrl = normalizeBackendUrl(rawUrl);

  try {
    if (msg.type === "HEALTH_CHECK") {
      const res = await fetchWithTimeout(
        `${baseUrl}/api/health`,
        { method: "GET" },
        fetchImpl,
      );
      if (!res.ok) {
        return { ok: false, error: `Health check failed (${res.status})` };
      }
      const data = (await res.json()) as HealthResponse;
      return { ok: true, data };
    }

    if (msg.type === "ENRICH_CUES") {
      const includeTranslations = msg.includeTranslations ?? true;
      const results = new Array<EnrichedCue>(msg.cues.length);
      const missing: { pos: number; cue: AlignedCue; key: string }[] = [];

      msg.cues.forEach((cue, pos) => {
        const key = makeCueCacheKey(cue, includeTranslations);
        const cached = getCachedCue(key);
        if (cached) {
          results[pos] = {
            ...cached,
            index: cue.index,
            start_ms: cue.start_ms,
            end_ms: cue.end_ms,
          };
        } else {
          missing.push({ pos, cue, key });
        }
      });

      let geminiEnabled = false;
      let completedAny = results.some(Boolean);
      for (let i = 0; i < missing.length; i += ENRICH_CHUNK_SIZE) {
        const chunk = missing.slice(i, i + ENRICH_CHUNK_SIZE);
        try {
          const res = await fetchWithTimeout(
            `${baseUrl}/api/subtitles/enrich`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                video_id: msg.videoId ?? null,
                video_title: msg.videoTitle ?? null,
                include_translations: includeTranslations,
                cues: chunk.map((entry) => entry.cue),
              }),
            },
            fetchImpl,
            ENRICH_TIMEOUT_MS,
          );
          if (!res.ok) {
            if (completedAny) break;
            return {
              ok: false,
              error: `Subtitle enrich failed (${res.status})`,
            };
          }
          const data = (await res.json()) as EnrichResponse;
          geminiEnabled = geminiEnabled || Boolean(data.gemini_enabled);

          chunk.forEach((entry, idx) => {
            const enriched = data.cues[idx];
            if (enriched) {
              setCachedCue(entry.key, enriched);
              results[entry.pos] = enriched;
              completedAny = true;
            }
          });
        } catch (err) {
          if (completedAny) {
            break;
          }
          if (isAbortError(err)) {
            const reachable = await isBackendReachable(baseUrl, fetchImpl);
            return {
              ok: false,
              offline: !reachable,
              error: reachable
                ? "Subtitle enrich timed out"
                : "Local Brain offline",
            };
          }
          throw err;
        }
      }

      const payload: EnrichResponse = {
        video_id: msg.videoId ?? null,
        gemini_enabled: geminiEnabled,
        cues: results.filter(Boolean),
      };
      return { ok: true, data: payload };
    }

    if (msg.type === "SAVE_VOCAB") {
      const res = await fetchWithTimeout(
        `${baseUrl}/api/vocab/save`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(msg.payload),
        },
        fetchImpl,
      );
      if (!res.ok) {
        const detail = await res.text().catch(() => "");
        return {
          ok: false,
          error: detail || `Save vocab failed (${res.status})`,
        };
      }
      const data = (await res.json()) as SaveVocabResponse;
      return { ok: true, data };
    }

    if (msg.type === "SPEAK_TTS") {
      const params = new URLSearchParams({
        text: msg.text,
        rate: String(msg.rate ?? 1.0),
      });
      const res = await fetchWithTimeout(
        `${baseUrl}/api/tts?${params.toString()}`,
        { method: "GET" },
        fetchImpl,
      );
      if (!res.ok) {
        return { ok: false, error: `TTS failed (${res.status})` };
      }
      const buffer = await res.arrayBuffer();
      return {
        ok: true,
        data: {
          audioBase64: arrayBufferToBase64(buffer),
          mimeType: res.headers.get("Content-Type") || "audio/wav",
        },
      };
    }

    if (msg.type === "LOOKUP_WORD") {
      // Case-sensitive cache key so German nouns (Essen) != verbs (essen)
      const cacheKey = msg.word.trim();
      if (!cacheKey) {
        return { ok: false, error: "Word must not be empty" };
      }
      const cached = getCachedLookup(cacheKey);
      if (cached) {
        return { ok: true, data: cached };
      }
      const res = await fetchWithTimeout(
        `${baseUrl}/api/lookup`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            word: cacheKey,
            sentence_de: msg.sentence_de ?? "",
            sentence_en: msg.sentence_en ?? "",
            sentence_vi: msg.sentence_vi ?? "",
          }),
        },
        fetchImpl,
      );
      if (!res.ok) {
        const detail = await res.text().catch(() => "");
        return {
          ok: false,
          error: detail || `Lookup failed (${res.status})`,
        };
      }
      const data = (await res.json()) as WordLookupResponse;
      if (
        data.source === "gemini" ||
        Boolean(data.en?.trim() || data.vi?.trim())
      ) {
        setCachedLookup(cacheKey, data);
      }
      return { ok: true, data };
    }

    if (msg.type === "FETCH_HABIT_QUIZ") {
      const limit = Math.max(1, Math.min(20, msg.limit ?? 2));
      try {
        const res = await fetchWithTimeout(
          `${baseUrl}/api/habit/quiz?limit=${limit}`,
          { method: "GET" },
          fetchImpl,
        );
        if (res.ok) {
          const raw = await res.json();
          const cards = normalizeQuizCards(raw, limit);
          const hasBackendCards =
            Array.isArray((raw as { cards?: unknown })?.cards) &&
            (raw as { cards: unknown[] }).cards.length > 0;
          const hasBackendItems =
            Array.isArray((raw as { items?: unknown })?.items) &&
            (raw as { items: unknown[] }).items.length > 0;
          const payload: HabitQuizResponse = {
            cards: cards.slice(0, limit),
            source: hasBackendCards || hasBackendItems ? "backend" : "offline",
          };
          return { ok: true, data: payload };
        }
      } catch {
        // Fall back to offline survival pack
      }
      return {
        ok: true,
        data: {
          cards: buildOfflineQuizCards(limit),
          source: "offline",
        } satisfies HabitQuizResponse,
      };
    }

    if (msg.type === "COMPLETE_HABIT_QUIZ") {
      try {
        const res = await fetchWithTimeout(
          `${baseUrl}/api/habit/complete`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(msg.payload),
          },
          fetchImpl,
        );
        if (res.ok) {
          const data = (await res.json().catch(() => ({}))) as Record<
            string,
            unknown
          >;
          return {
            ok: true,
            data: {
              recorded: true,
              pass_until:
                typeof data.pass_until === "number"
                  ? data.pass_until
                  : undefined,
            } satisfies HabitCompleteResponse,
          };
        }
      } catch {
        // Still allow gate unlock when offline
      }
      return {
        ok: true,
        data: { recorded: false } satisfies HabitCompleteResponse,
      };
    }

    if (msg.type === "FETCH_WORDLIST") {
      const limit = Math.max(1, Math.min(200, msg.limit ?? 50));
      try {
        const res = await fetchWithTimeout(
          `${baseUrl}/api/habit/wordlist?limit=${limit}`,
          { method: "GET" },
          fetchImpl,
        );
        if (res.ok) {
          const raw = await res.json();
          const words = normalizeWordlist(raw);
          const payload: HabitWordlistResponse = {
            words,
            source: "backend",
          };
          return { ok: true, data: payload };
        }
      } catch {
        // Fall back to offline survival pack
      }
      return {
        ok: true,
        data: {
          words: getOfflineWordlist(limit),
          source: "offline",
        } satisfies HabitWordlistResponse,
      };
    }

    return { ok: false, error: "Unsupported message type" };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, offline: true, error: message };
  }
}

if (typeof chrome !== "undefined" && chrome?.runtime?.onMessage) {
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    void handleBackgroundMessage(message as BackgroundRequest).then(
      sendResponse,
    );
    return true;
  });
}
