import type { AlignedCue, RawCue } from "../types";

export interface CaptionTrackInfo {
  baseUrl: string;
  languageCode: string;
  kind?: string;
  name?: string;
  isTranslatable?: boolean;
}

export function buildTranslatedTrackUrl(
  baseUrl: string,
  targetLang: "de" | "vi" | "en",
): string {
  try {
    const u = new URL(baseUrl);
    if (!u.searchParams.has("fmt")) {
      u.searchParams.set("fmt", "json3");
    }
    u.searchParams.set("tlang", targetLang);
    return u.toString();
  } catch {
    const sep = baseUrl.includes("?") ? "&" : "?";
    return `${baseUrl}${sep}fmt=json3&tlang=${encodeURIComponent(targetLang)}`;
  }
}

const DEFAULT_DURATION_MS = 2500;
const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

function decodeXmlEntities(input: string): string {
  return input.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (full, entity) => {
    if (entity.startsWith("#x") || entity.startsWith("#X")) {
      const code = Number.parseInt(entity.slice(2), 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : full;
    }
    if (entity.startsWith("#")) {
      const code = Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : full;
    }
    return NAMED_ENTITIES[entity] ?? full;
  });
}

function normalizeText(text: string): string {
  return text
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function scanJsonArray(
  source: string,
  openBracketIndex: number,
): string | null {
  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = openBracketIndex; i < source.length; i += 1) {
    const ch = source[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === "[") {
      depth += 1;
    } else if (ch === "]") {
      depth -= 1;
      if (depth === 0) {
        return source.slice(openBracketIndex, i + 1);
      }
    }
  }
  return null;
}

export function extractCaptionTracksFromHtml(html: string): CaptionTrackInfo[] {
  const marker = '"captionTracks"';
  let searchFrom = 0;

  while (searchFrom < html.length) {
    const keyIdx = html.indexOf(marker, searchFrom);
    if (keyIdx === -1) return [];
    const colonIdx = html.indexOf(":", keyIdx + marker.length);
    if (colonIdx === -1) return [];
    let arrStart = colonIdx + 1;
    while (arrStart < html.length && /\s/.test(html[arrStart])) {
      arrStart += 1;
    }
    if (html[arrStart] !== "[") {
      searchFrom = colonIdx + 1;
      continue;
    }

    const rawArray = scanJsonArray(html, arrStart);
    if (!rawArray) return [];

    try {
      const parsed = JSON.parse(rawArray);
      if (!Array.isArray(parsed)) return [];
      const tracks: CaptionTrackInfo[] = [];
      for (const item of parsed) {
        if (
          item &&
          typeof item === "object" &&
          typeof item.baseUrl === "string" &&
          typeof item.languageCode === "string"
        ) {
          const nameObj = item.name as
            { simpleText?: unknown } | string | undefined;
          const name =
            typeof nameObj === "string"
              ? nameObj
              : typeof nameObj?.simpleText === "string"
                ? nameObj.simpleText
                : undefined;
          tracks.push({
            baseUrl: item.baseUrl,
            languageCode: item.languageCode,
            kind: typeof item.kind === "string" ? item.kind : undefined,
            name,
            isTranslatable:
              typeof item.isTranslatable === "boolean"
                ? item.isTranslatable
                : undefined,
          });
        }
      }
      return tracks;
    } catch {
      searchFrom = arrStart + 1;
    }
  }

  return [];
}

function pickTrack(
  tracks: CaptionTrackInfo[],
  langPrefix: string,
): CaptionTrackInfo | undefined {
  const prefix = langPrefix.toLowerCase();
  const candidates = tracks.filter((track) => {
    const code = track.languageCode.toLowerCase();
    return code === prefix || code.startsWith(`${prefix}-`);
  });
  if (candidates.length === 0) return undefined;

  const exactManual = candidates.find(
    (t) => t.kind !== "asr" && t.languageCode.toLowerCase() === prefix,
  );
  if (exactManual) return exactManual;
  const anyManual = candidates.find((t) => t.kind !== "asr");
  if (anyManual) return anyManual;
  return candidates[0];
}

export function selectPreferredTracks(tracks: CaptionTrackInfo[]): {
  de?: CaptionTrackInfo;
  vi?: CaptionTrackInfo;
  en?: CaptionTrackInfo;
} {
  return {
    de: pickTrack(tracks, "de"),
    vi: pickTrack(tracks, "vi"),
    en: pickTrack(tracks, "en"),
  };
}

export function parseJson3Captions(payload: unknown): RawCue[] {
  if (!payload || typeof payload !== "object") return [];
  const events = (payload as { events?: unknown }).events;
  if (!Array.isArray(events)) return [];

  const cues: RawCue[] = [];
  for (const ev of events) {
    if (!ev || typeof ev !== "object") continue;
    const record = ev as {
      tStartMs?: unknown;
      dDurationMs?: unknown;
      segs?: unknown;
    };
    if (typeof record.tStartMs !== "number" || !Array.isArray(record.segs)) {
      continue;
    }
    const rawText = record.segs
      .map((seg) =>
        seg &&
        typeof seg === "object" &&
        typeof (seg as { utf8?: unknown }).utf8 === "string"
          ? (seg as { utf8: string }).utf8
          : "",
      )
      .join("");
    const text = normalizeText(rawText);
    if (!text) continue;

    const start_ms = Math.round(record.tStartMs);
    const duration =
      typeof record.dDurationMs === "number" && record.dDurationMs > 0
        ? Math.round(record.dDurationMs)
        : DEFAULT_DURATION_MS;
    cues.push({ start_ms, end_ms: start_ms + duration, text });
  }
  return cues;
}

export function parseXmlCaptions(xml: string): RawCue[] {
  const cues: RawCue[] = [];
  const tagRe = /<text\b([^>]*)>([\s\S]*?)<\/text>/gi;
  let match: RegExpExecArray | null;

  while ((match = tagRe.exec(xml)) !== null) {
    const attrs = match[1];
    const body = match[2];
    const startMatch = /\bstart="([^"]+)"/i.exec(attrs);
    if (!startMatch) continue;
    const startSec = Number.parseFloat(startMatch[1]);
    if (!Number.isFinite(startSec)) continue;

    const durMatch = /\bdur="([^"]+)"/i.exec(attrs);
    const durSec = durMatch ? Number.parseFloat(durMatch[1]) : NaN;
    const start_ms = Math.round(startSec * 1000);
    const durationMs =
      Number.isFinite(durSec) && durSec > 0
        ? Math.round(durSec * 1000)
        : DEFAULT_DURATION_MS;

    const text = normalizeText(decodeXmlEntities(body));
    if (!text) continue;

    cues.push({ start_ms, end_ms: start_ms + durationMs, text });
  }

  return cues;
}

function collectOverlappingText(
  candidates: RawCue[],
  startMs: number,
  endMs: number,
  toleranceMs: number,
): string {
  const winStart = startMs - toleranceMs;
  const winEnd = endMs + toleranceMs;
  const parts: string[] = [];

  for (const cue of candidates) {
    if (cue.end_ms <= winStart) continue;
    if (cue.start_ms >= winEnd) break;
    // Require meaningful overlap with the target cue or start proximity inside tolerance
    const overlapsCore = cue.end_ms > startMs && cue.start_ms < endMs;
    const closeStart = Math.abs(cue.start_ms - startMs) <= toleranceMs;
    if (overlapsCore || closeStart) {
      parts.push(cue.text);
    }
  }

  return normalizeText(parts.join(" "));
}

export function normalizeLiveCaptionText(raw: string): string {
  return normalizeText(raw.replace(/\s+['’]\s*(m|s|t|re|ve|ll|d)\b/gi, "'$1"));
}

function sortByStartMs(cues: RawCue[]): RawCue[] {
  return [...cues].sort((a, b) => a.start_ms - b.start_ms);
}

export function alignParallelTracks(
  deCues: RawCue[],
  viCues: RawCue[],
  enCues: RawCue[],
  toleranceMs = 400,
): AlignedCue[] {
  const sortedDe = sortByStartMs(deCues);
  const sortedVi = sortByStartMs(viCues);
  const sortedEn = sortByStartMs(enCues);

  return sortedDe.map((de, index) => ({
    index,
    start_ms: de.start_ms,
    end_ms: de.end_ms,
    text_de: de.text,
    text_en: collectOverlappingText(
      sortedEn,
      de.start_ms,
      de.end_ms,
      toleranceMs,
    ),
    text_vi: collectOverlappingText(
      sortedVi,
      de.start_ms,
      de.end_ms,
      toleranceMs,
    ),
  }));
}

export function alignAnyPrimaryTrack(
  deCues: RawCue[],
  viCues: RawCue[],
  enCues: RawCue[],
  toleranceMs = 400,
): AlignedCue[] {
  if (deCues.length > 0) {
    return alignParallelTracks(deCues, viCues, enCues, toleranceMs).map(
      (cue) => ({ ...cue, source_lang: "de" }),
    );
  }
  if (enCues.length > 0) {
    const sortedEn = sortByStartMs(enCues);
    const sortedVi = sortByStartMs(viCues);
    return sortedEn.map((en, index) => ({
      index,
      start_ms: en.start_ms,
      end_ms: en.end_ms,
      text_de: "",
      text_en: en.text,
      text_vi: collectOverlappingText(
        sortedVi,
        en.start_ms,
        en.end_ms,
        toleranceMs,
      ),
      source_lang: "en",
    }));
  }
  if (viCues.length > 0) {
    const sortedVi = sortByStartMs(viCues);
    const sortedEn = sortByStartMs(enCues);
    return sortedVi.map((vi, index) => ({
      index,
      start_ms: vi.start_ms,
      end_ms: vi.end_ms,
      text_de: "",
      text_en: collectOverlappingText(
        sortedEn,
        vi.start_ms,
        vi.end_ms,
        toleranceMs,
      ),
      text_vi: vi.text,
      source_lang: "vi",
    }));
  }
  return [];
}

export function findActiveCue(
  cues: readonly { start_ms: number; end_ms: number }[],
  timeMs: number,
): number {
  if (cues.length === 0) return -1;

  // Binary search for the rightmost cue with start_ms <= timeMs
  let lo = 0;
  let hi = cues.length - 1;
  let rightmost = -1;

  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (cues[mid].start_ms <= timeMs) {
      rightmost = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  if (rightmost === -1) return -1;

  // Scan backward up to 4 cues to handle overlapping YouTube ASR windows
  const floor = Math.max(0, rightmost - 4);
  for (let i = rightmost; i >= floor; i -= 1) {
    if (timeMs >= cues[i].start_ms && timeMs < cues[i].end_ms) {
      return i;
    }
  }

  return -1;
}
