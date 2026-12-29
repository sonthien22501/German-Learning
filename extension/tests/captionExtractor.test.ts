import { describe, expect, it } from "vitest";
import {
  alignAnyPrimaryTrack,
  alignParallelTracks,
  buildTranslatedTrackUrl,
  extractCaptionTracksFromHtml,
  findActiveCue,
  normalizeLiveCaptionText,
  parseJson3Captions,
  parseXmlCaptions,
  selectPreferredTracks,
} from "../src/youtube/captionExtractor";

describe("extractCaptionTracksFromHtml", () => {
  it("extracts DE, VI, EN tracks from ytInitialPlayerResponse snippet", () => {
    const sampleTracks = [
      {
        baseUrl: "https://www.youtube.com/api/timedtext?v=abc&lang=de&kind=asr",
        languageCode: "de",
        kind: "asr",
        name: { simpleText: "German (auto-generated)" },
      },
      {
        baseUrl: "https://www.youtube.com/api/timedtext?v=abc&lang=de",
        languageCode: "de",
        name: { simpleText: "German" },
      },
      {
        baseUrl: "https://www.youtube.com/api/timedtext?v=abc&lang=vi",
        languageCode: "vi",
        name: { simpleText: "Vietnamese" },
      },
      {
        baseUrl: "https://www.youtube.com/api/timedtext?v=abc&lang=en-US",
        languageCode: "en-US",
        name: { simpleText: "English (US)" },
      },
    ];
    const html = `<script>var ytInitialPlayerResponse = {"captions":{"playerCaptionsTracklistRenderer":{"captionTracks":${JSON.stringify(sampleTracks)},"audioTracks":[]}}};</script>`;

    const tracks = extractCaptionTracksFromHtml(html);
    expect(tracks).toHaveLength(4);
    expect(tracks[0].kind).toBe("asr");

    const selected = selectPreferredTracks(tracks);
    expect(selected.de?.baseUrl).toBe(
      "https://www.youtube.com/api/timedtext?v=abc&lang=de",
    );
    expect(selected.vi?.languageCode).toBe("vi");
    expect(selected.en?.languageCode).toBe("en-US");
  });

  it("handles nested brackets inside track names and returns empty array when missing", () => {
    const html = `<script>var ytInitialPlayerResponse = {"captionTracks":[{"baseUrl":"https://www.youtube.com/api/timedtext?lang=de","languageCode":"de","name":{"simpleText":"Deutsch [CC]"}}]};</script>`;
    const tracks = extractCaptionTracksFromHtml(html);
    expect(tracks).toHaveLength(1);
    expect(tracks[0].name).toBe("Deutsch [CC]");
    expect(
      extractCaptionTracksFromHtml("<html><body>no tracks</body></html>"),
    ).toEqual([]);
  });
});

describe("parseJson3Captions", () => {
  it("merges multi-segment segs, strips newlines, skips empties, and defaults duration", () => {
    const payload = {
      events: [
        { tStartMs: 0, dDurationMs: 1000, segs: [{ utf8: "\n" }] },
        {
          tStartMs: 1200,
          dDurationMs: 2000,
          segs: [{ utf8: "Guten " }, { utf8: "Tag,\n" }, { utf8: "Freunde!" }],
        },
        { tStartMs: 4000, segs: [{ utf8: "   " }] },
        { tStartMs: 5000, segs: [{ utf8: "Wie geht es dir?" }] },
      ],
    };

    const cues = parseJson3Captions(payload);
    expect(cues).toEqual([
      { start_ms: 1200, end_ms: 3200, text: "Guten Tag, Freunde!" },
      { start_ms: 5000, end_ms: 7500, text: "Wie geht es dir?" },
    ]);
  });
});

describe("parseXmlCaptions", () => {
  it("decodes XML entities and converts start/dur seconds to integer milliseconds", () => {
    const xml = `<?xml version="1.0" encoding="utf-8" ?>
      <transcript>
        <text start="1.25" dur="2.5">Tom &amp; Jerry&#39;s &quot;Haus&quot; — it&#x27;s &#65;!</text>
        <text start="5.0" dur="1.0">   </text>
        <text start="7.0">Ende</text>
      </transcript>`;

    const cues = parseXmlCaptions(xml);
    expect(cues).toEqual([
      {
        start_ms: 1250,
        end_ms: 3750,
        text: "Tom & Jerry's \"Haus\" — it's A!",
      },
      { start_ms: 7000, end_ms: 9500, text: "Ende" },
    ]);
  });
});

describe("alignParallelTracks", () => {
  it("aligns offset EN/VI cues within tolerance, concatenates overlapping sub-cues, and leaves missing VI blank", () => {
    const de = [
      { start_ms: 1000, end_ms: 3000, text: "Ich kaufe das Buch." },
      { start_ms: 4000, end_ms: 6000, text: "Danke sehr." },
    ];
    const en = [
      { start_ms: 800, end_ms: 1900, text: "I buy" },
      { start_ms: 1950, end_ms: 3200, text: "the book." },
      { start_ms: 4300, end_ms: 5900, text: "Thank you very much." },
    ];
    const vi = [{ start_ms: 1100, end_ms: 2900, text: "Tôi mua quyển sách." }];

    const aligned = alignParallelTracks(de, vi, en, 400);
    expect(aligned).toEqual([
      {
        index: 0,
        start_ms: 1000,
        end_ms: 3000,
        text_de: "Ich kaufe das Buch.",
        text_en: "I buy the book.",
        text_vi: "Tôi mua quyển sách.",
      },
      {
        index: 1,
        start_ms: 4000,
        end_ms: 6000,
        text_de: "Danke sehr.",
        text_en: "Thank you very much.",
        text_vi: "",
      },
    ]);
  });
});

describe("findActiveCue", () => {
  const cues = [
    { start_ms: 1000, end_ms: 3000 },
    { start_ms: 4000, end_ms: 6500 },
    { start_ms: 8000, end_ms: 10000 },
  ];

  it("finds exact start boundary, middle, silence gaps, and backward seeks", () => {
    expect(findActiveCue(cues, 500)).toBe(-1);
    expect(findActiveCue(cues, 1000)).toBe(0);
    expect(findActiveCue(cues, 2500)).toBe(0);
    expect(findActiveCue(cues, 3000)).toBe(-1);
    expect(findActiveCue(cues, 3500)).toBe(-1);
    expect(findActiveCue(cues, 8500)).toBe(2);
    expect(findActiveCue(cues, 4200)).toBe(1);
    expect(findActiveCue([], 1000)).toBe(-1);
  });

  it("finds enclosing cue when ASR cues overlap (0..5000ms followed by 1000..3000ms at 3500ms)", () => {
    const overlapping = [
      { start_ms: 0, end_ms: 5000 },
      { start_ms: 1000, end_ms: 3000 },
      { start_ms: 1500, end_ms: 2800 },
    ];
    expect(findActiveCue(overlapping, 3500)).toBe(0);
    expect(findActiveCue(overlapping, 2000)).toBe(2);
    expect(findActiveCue(overlapping, 5000)).toBe(-1);
  });
});

describe("normalizeLiveCaptionText", () => {
  it("collapses YouTube ASR spacing around apostrophes and normalizes whitespace", () => {
    expect(
      normalizeLiveCaptionText("So today I ' m taking   Japan ' s food"),
    ).toBe("So today I'm taking Japan's food");
    expect(normalizeLiveCaptionText("We ' re sure you don ' t mind")).toBe(
      "We're sure you don't mind",
    );
  });
});

describe("alignAnyPrimaryTrack", () => {
  it("sorts unsorted primary cues by start_ms ascending", () => {
    const unsortedDe = [
      { start_ms: 5000, end_ms: 7000, text: "Zweiter Satz." },
      { start_ms: 1000, end_ms: 3000, text: "Erster Satz." },
    ];
    const aligned = alignAnyPrimaryTrack(unsortedDe, [], []);
    expect(aligned.map((c) => c.start_ms)).toEqual([1000, 5000]);
    expect(aligned.map((c) => c.index)).toEqual([0, 1]);
    expect(aligned.map((c) => c.text_de)).toEqual([
      "Erster Satz.",
      "Zweiter Satz.",
    ]);
  });

  it("aligns around English track when German track is missing", () => {
    const en = [
      { start_ms: 1000, end_ms: 3000, text: "I drink coffee." },
      { start_ms: 3500, end_ms: 5500, text: "It is warm." },
    ];
    const vi = [{ start_ms: 1100, end_ms: 2900, text: "Tôi uống cà phê." }];

    const aligned = alignAnyPrimaryTrack([], vi, en, 400);
    expect(aligned).toEqual([
      {
        index: 0,
        start_ms: 1000,
        end_ms: 3000,
        text_de: "",
        text_en: "I drink coffee.",
        text_vi: "Tôi uống cà phê.",
        source_lang: "en",
      },
      {
        index: 1,
        start_ms: 3500,
        end_ms: 5500,
        text_de: "",
        text_en: "It is warm.",
        text_vi: "",
        source_lang: "en",
      },
    ]);
  });
});

describe("buildTranslatedTrackUrl", () => {
  it("appends or replaces tlang and sets fmt=json3", () => {
    const url = buildTranslatedTrackUrl(
      "https://www.youtube.com/api/timedtext?v=abc&lang=vi&tlang=fr",
      "de",
    );
    const parsed = new URL(url);
    expect(parsed.searchParams.get("tlang")).toBe("de");
    expect(parsed.searchParams.get("fmt")).toBe("json3");
    expect(parsed.searchParams.get("v")).toBe("abc");
  });
});
