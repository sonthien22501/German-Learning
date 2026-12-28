import {
  DEFAULT_SETTINGS,
  isValidLocalBackendUrl,
  normalizeBackendUrl,
  type AlignedCue,
  type BackgroundRequest,
  type BackgroundResponse,
  type EnrichResponse,
  type EnrichedCue,
  type HealthResponse,
  type SaveVocabResponse,
  type WordLookupResponse,
} from "../types";

const MAX_CACHE_ENTRIES = 500;
const ENRICH_CHUNK_SIZE = 40;
const REQUEST_TIMEOUT_MS = 15_000;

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
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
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
      for (let i = 0; i < missing.length; i += ENRICH_CHUNK_SIZE) {
        const chunk = missing.slice(i, i + ENRICH_CHUNK_SIZE);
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
        );
        if (!res.ok) {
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
          }
        });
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
      const cacheKey = msg.word.trim().toLowerCase();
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
            word: msg.word.trim(),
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
