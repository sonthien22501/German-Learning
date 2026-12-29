import { useEffect, useMemo, useRef, useState } from "react";
import { BookmarkCheck, BookmarkPlus, Volume2, X } from "lucide-react";
import { lookupWord, saveVocabWord } from "../api/client";
import { playGermanTts } from "../utils/tts";
import type {
  AnnotatedToken,
  GermanArticle,
  WordLookupResponse,
} from "../types";

interface GermanAnnotatedTextProps {
  tokens: AnnotatedToken[];
  showAllArticles?: boolean;
  hideArticles?: boolean;
  sentenceDe?: string;
  className?: string;
}

const BLANK_TOKEN_RE = /^_{2,}$/;
const WORD_TOKEN_RE = /[A-Za-zÄÖÜäöüß]/;

const NO_SPACE_BEFORE = new Set([".", ",", "!", "?", ";", ":", ")", "]", '"']);
const NO_SPACE_AFTER = new Set(["(", "[", '"']);

function getGenderClass(article: GermanArticle): string {
  if (article === "der") return "gender-der";
  if (article === "die") return "gender-die";
  return "gender-das";
}

function getArticleForCaseToken(text: string): GermanArticle | null {
  const lower = text.toLowerCase();
  if (lower === "der" || lower === "die" || lower === "das") {
    return lower;
  }
  return null;
}

function buildSentence(tokens: AnnotatedToken[]): string {
  let out = "";
  for (let i = 0; i < tokens.length; i += 1) {
    const t = tokens[i].text;
    if (!t) continue;
    const prev = i > 0 ? tokens[i - 1].text : "";
    const noSpace =
      i === 0 || NO_SPACE_BEFORE.has(t) || NO_SPACE_AFTER.has(prev);
    out += noSpace ? t : ` ${t}`;
  }
  return out;
}

function roleLabelForToken(token: AnnotatedToken): string {
  if (token.is_noun) return "noun";
  if (token.grammar_role === "connector") return "conjunction";
  if (token.grammar_role === "modal_verb") return "verb";
  if (token.grammar_role === "case_article") return "article";
  if (token.grammar_role === "separable_prefix") return "particle";
  return "";
}

export function GermanAnnotatedText({
  tokens,
  showAllArticles = false,
  hideArticles = false,
  sentenceDe,
  className = "",
}: GermanAnnotatedTextProps) {
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupResult, setLookupResult] = useState<WordLookupResponse | null>(
    null,
  );
  const [lookupFailed, setLookupFailed] = useState(false);
  const [playingRate, setPlayingRate] = useState<1.0 | 0.75 | null>(null);
  const [saveState, setSaveState] = useState<
    "idle" | "saving" | "saved" | "error"
  >("idle");
  const [audioError, setAudioError] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const lookupCacheRef = useRef<Map<string, WordLookupResponse>>(new Map());
  const lookupSeqRef = useRef(0);
  const activeTokensRef = useRef<AnnotatedToken[]>(tokens);

  const effectiveSentenceDe = useMemo(
    () => sentenceDe ?? buildSentence(tokens),
    [sentenceDe, tokens],
  );

  useEffect(() => {
    activeTokensRef.current = tokens;
    setActiveIndex(null);
  }, [tokens]);

  useEffect(() => {
    if (activeIndex === null) return;
    function handleOutsideClick(event: MouseEvent) {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setActiveIndex(null);
      }
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setActiveIndex(null);
      }
    }
    document.addEventListener("mousedown", handleOutsideClick);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [activeIndex]);

  const activeToken =
    activeIndex !== null && activeTokensRef.current === tokens
      ? tokens[activeIndex]
      : null;

  useEffect(() => {
    lookupSeqRef.current += 1;
    const seq = lookupSeqRef.current;
    setSaveState("idle");
    setAudioError(null);
    setPlayingRate(null);
    setLookupFailed(false);

    if (hideArticles || !activeToken) {
      setLookupLoading(false);
      setLookupResult(null);
      return;
    }

    const needsLookup = !activeToken.en || !activeToken.vi;
    if (!needsLookup) {
      setLookupLoading(false);
      setLookupResult(null);
      return;
    }

    const queryWord = activeToken.is_noun
      ? activeToken.lemma || activeToken.text
      : activeToken.text;
    const cacheKey = `${queryWord.trim()}::${sentenceDe ?? ""}`;
    const cached = lookupCacheRef.current.get(cacheKey);
    if (cached) {
      setLookupLoading(false);
      setLookupResult(cached);
      return;
    }

    setLookupLoading(true);
    setLookupResult(null);
    void lookupWord({
      word: queryWord,
      sentence_de: effectiveSentenceDe,
    })
      .then((res) => {
        if (seq !== lookupSeqRef.current) return;
        lookupCacheRef.current.set(cacheKey, res);
        setLookupResult(res);
        setLookupLoading(false);
      })
      .catch(() => {
        if (seq !== lookupSeqRef.current) return;
        setLookupFailed(true);
        setLookupLoading(false);
      });
  }, [activeIndex, activeToken, effectiveSentenceDe, hideArticles]);

  const resolvedArticle: GermanArticle | "" =
    (lookupResult?.article as GermanArticle | "") || activeToken?.article || "";
  const resolvedLemma =
    lookupResult?.lemma || activeToken?.lemma || activeToken?.text || "";
  const resolvedPos =
    lookupResult?.pos || (activeToken ? roleLabelForToken(activeToken) : "");
  const resolvedPlural = lookupResult?.plural || activeToken?.plural || "";
  const resolvedEn = lookupResult?.en || activeToken?.en || "";
  const resolvedVi = lookupResult?.vi || activeToken?.vi || "";
  const resolvedNoteEn = lookupResult?.note_en || "";
  const resolvedNoteVi = lookupResult?.note_vi || "";

  const speakPhrase = [resolvedArticle, resolvedLemma]
    .filter(Boolean)
    .join(" ");

  function playPhrase(rate: 1.0 | 0.75) {
    if (!speakPhrase) return;
    setAudioError(null);
    setPlayingRate(rate);
    playGermanTts(speakPhrase, rate, {
      onEnd: () => setPlayingRate(null),
      onError: (msg) => {
        setPlayingRate(null);
        setAudioError(msg);
      },
    });
  }

  async function handleSaveWord() {
    if (!resolvedLemma || saveState === "saving" || saveState === "saved") {
      return;
    }
    setSaveState("saving");
    try {
      await saveVocabWord({
        lemma: resolvedLemma,
        article: resolvedArticle,
        plural: resolvedPlural,
        en: resolvedEn,
        vi: resolvedVi,
        example_de: effectiveSentenceDe,
      });
      setSaveState("saved");
    } catch {
      setSaveState("error");
    }
  }

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      <div className="flex flex-wrap items-baseline gap-y-2">
        {tokens.map((token, idx) => {
          const prev = idx > 0 ? tokens[idx - 1] : null;
          const attachToPrev =
            prev !== null &&
            (NO_SPACE_BEFORE.has(token.text) || NO_SPACE_AFTER.has(prev.text));
          const spacingClass = idx === 0 || attachToPrev ? "" : "ml-1.5";

          if (BLANK_TOKEN_RE.test(token.text)) {
            return (
              <span
                key={`${token.text}-${idx}`}
                className={`${spacingClass} inline-block min-w-14 border-b-2 border-dashed px-2 text-center font-semibold`}
                style={{ borderColor: "var(--accent)", color: "var(--accent)" }}
                aria-label="blank"
              >
                {token.text}
              </span>
            );
          }

          if (hideArticles) {
            return (
              <span key={`${token.text}-${idx}`} className={spacingClass}>
                {token.text}
              </span>
            );
          }

          const isOpen = activeIndex === idx;

          if (token.is_noun && token.article) {
            const showPrefix = token.omitted_article || showAllArticles;
            const barePlural = (token.plural ?? "")
              .replace(/^(die|der|das)\s+/i, "")
              .trim()
              .toLowerCase();
            const isPluralForm =
              Boolean(barePlural) &&
              Boolean(token.lemma) &&
              token.text.toLowerCase() !== token.lemma!.toLowerCase() &&
              (token.text.toLowerCase() === barePlural ||
                token.text.toLowerCase() === `${barePlural}n`);
            const displayArticle = isPluralForm ? "die" : token.article;
            const badgeText =
              isPluralForm && token.article !== "die"
                ? `die · Pl. (${token.article})`
                : displayArticle;
            const genderClass = getGenderClass(displayArticle);

            return (
              <span key={`${token.text}-${idx}`} className={spacingClass}>
                <button
                  className={`ui-transition inline-flex shrink-0 cursor-pointer items-baseline gap-1 whitespace-nowrap rounded-md border px-1.5 py-0.5 font-medium ${genderClass}`}
                  type="button"
                  onClick={() => setActiveIndex(isOpen ? null : idx)}
                  aria-expanded={isOpen}
                  aria-label={`${displayArticle} ${token.text}${token.en ? `, ${token.en}` : ""}`}
                >
                  {showPrefix && (
                    <span className="text-type-sm font-semibold">
                      [{badgeText}]
                    </span>
                  )}
                  <span>{token.text}</span>
                </button>
              </span>
            );
          }

          const isWord = WORD_TOKEN_RE.test(token.text);

          if (token.grammar_role === "case_article") {
            const art = getArticleForCaseToken(token.text);
            const cls = art
              ? `${getGenderClass(art)} rounded px-1 py-0.5 font-medium`
              : "font-medium underline decoration-2 underline-offset-4";
            if (isWord) {
              return (
                <span key={`${token.text}-${idx}`} className={spacingClass}>
                  <button
                    className={`ui-transition inline shrink-0 cursor-pointer whitespace-nowrap border-0 bg-transparent hover:bg-black/5 dark:hover:bg-white/10 ${cls}`}
                    type="button"
                    onClick={() => setActiveIndex(isOpen ? null : idx)}
                    aria-expanded={isOpen}
                    style={
                      art ? undefined : { textDecorationColor: "var(--accent)" }
                    }
                    title="Case article"
                  >
                    {token.text}
                  </button>
                </span>
              );
            }
          }

          if (token.grammar_role === "connector") {
            return (
              <span key={`${token.text}-${idx}`} className={spacingClass}>
                <button
                  className="ui-transition role-connector inline shrink-0 cursor-pointer whitespace-nowrap rounded border-0 px-1 py-0.5 font-medium hover:bg-black/5 dark:hover:bg-white/10"
                  type="button"
                  onClick={() => setActiveIndex(isOpen ? null : idx)}
                  aria-expanded={isOpen}
                  title="Connector"
                >
                  {token.text}
                </button>
              </span>
            );
          }

          if (token.grammar_role === "modal_verb") {
            return (
              <span key={`${token.text}-${idx}`} className={spacingClass}>
                <button
                  className="ui-transition role-modal inline shrink-0 cursor-pointer whitespace-nowrap rounded border-0 px-1 py-0.5 font-medium hover:bg-black/5 dark:hover:bg-white/10"
                  type="button"
                  onClick={() => setActiveIndex(isOpen ? null : idx)}
                  aria-expanded={isOpen}
                  title="Modal verb"
                >
                  {token.text}
                </button>
              </span>
            );
          }

          if (token.grammar_role === "separable_prefix") {
            return (
              <span key={`${token.text}-${idx}`} className={spacingClass}>
                <button
                  className="ui-transition role-separable-prefix inline shrink-0 cursor-pointer whitespace-nowrap rounded border-0 px-1 py-0.5 font-medium hover:bg-black/5 dark:hover:bg-white/10"
                  type="button"
                  onClick={() => setActiveIndex(isOpen ? null : idx)}
                  aria-expanded={isOpen}
                  title="Separable prefix"
                >
                  {token.text}
                </button>
              </span>
            );
          }

          if (isWord) {
            return (
              <span key={`${token.text}-${idx}`} className={spacingClass}>
                <button
                  className="ui-transition inline shrink-0 cursor-pointer whitespace-nowrap rounded border-0 bg-transparent px-0.5 font-inherit text-inherit hover:bg-black/5 dark:hover:bg-white/10"
                  type="button"
                  onClick={() => setActiveIndex(isOpen ? null : idx)}
                  aria-expanded={isOpen}
                >
                  {token.text}
                </button>
              </span>
            );
          }

          return (
            <span key={`${token.text}-${idx}`} className={spacingClass}>
              {token.text}
            </span>
          );
        })}
      </div>

      {!hideArticles && activeToken && (
        <div
          role="dialog"
          aria-label={`Details for ${resolvedLemma}`}
          className="noun-popover mt-3 w-full max-w-md rounded-lg p-3.5"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 space-y-1.5">
              <div className="flex flex-wrap items-baseline gap-2">
                {resolvedArticle ? (
                  <span
                    className={`rounded border px-1.5 py-0.5 text-type-sm font-semibold ${getGenderClass(resolvedArticle)}`}
                  >
                    {resolvedArticle}
                  </span>
                ) : (
                  resolvedPos && (
                    <span
                      className="text-type-sm font-medium"
                      style={{ color: "var(--muted)" }}
                    >
                      {resolvedPos}
                    </span>
                  )
                )}
                <span className="font-display font-semibold">
                  {resolvedLemma}
                </span>
              </div>

              {resolvedPlural && (
                <p
                  className="text-type-sm m-0"
                  style={{ color: "var(--muted)" }}
                >
                  Plural:{" "}
                  <strong style={{ color: "var(--text)" }}>
                    {resolvedPlural}
                  </strong>
                </p>
              )}

              {lookupLoading ? (
                <p
                  className="text-type-sm m-0"
                  style={{ color: "var(--muted)" }}
                >
                  Looking up meaning...
                </p>
              ) : (
                <>
                  {resolvedEn && (
                    <p className="text-type-sm m-0">
                      <span style={{ color: "var(--muted)" }}>EN:</span>{" "}
                      <span>{resolvedEn}</span>
                    </p>
                  )}
                  {resolvedVi && (
                    <p className="text-type-sm m-0">
                      <span style={{ color: "var(--muted)" }}>VI:</span>{" "}
                      <span>{resolvedVi}</span>
                    </p>
                  )}
                  {resolvedNoteEn && (
                    <p
                      className="text-type-sm m-0"
                      style={{ color: "var(--muted)" }}
                    >
                      {resolvedNoteEn}
                    </p>
                  )}
                  {resolvedNoteVi && (
                    <p
                      className="text-type-sm m-0"
                      style={{ color: "var(--muted)" }}
                    >
                      {resolvedNoteVi}
                    </p>
                  )}
                  {!resolvedPlural &&
                    !resolvedEn &&
                    !resolvedVi &&
                    lookupFailed && (
                      <p
                        className="text-type-sm m-0"
                        style={{ color: "var(--muted)" }}
                      >
                        Dictionary lookup is unavailable right now.
                      </p>
                    )}
                </>
              )}
            </div>

            <button
              className="bauhaus-btn-secondary ui-transition inline-flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center whitespace-nowrap rounded-md text-type-sm font-medium"
              type="button"
              onClick={() => setActiveIndex(null)}
              aria-label="Close word details"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <div className="mt-3 flex flex-wrap gap-2">
            <button
              className="bauhaus-btn-secondary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md px-3 text-type-sm font-medium"
              type="button"
              onClick={() => playPhrase(1.0)}
            >
              <Volume2 className="h-4 w-4" aria-hidden="true" />
              <span>{playingRate === 1.0 ? "Playing..." : "Listen"}</span>
            </button>

            <button
              className="bauhaus-btn-secondary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md px-3 text-type-sm font-medium"
              type="button"
              onClick={() => playPhrase(0.75)}
            >
              <Volume2 className="h-4 w-4" aria-hidden="true" />
              <span>{playingRate === 0.75 ? "Playing..." : "Slow"}</span>
            </button>

            <button
              className={`ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md px-3 text-type-sm font-medium disabled:cursor-default ${saveState === "saved" ? "status-ok border" : "bauhaus-btn-primary"}`}
              type="button"
              disabled={saveState === "saving" || saveState === "saved"}
              onClick={() => void handleSaveWord()}
            >
              {saveState === "saved" ? (
                <BookmarkCheck className="h-4 w-4" aria-hidden="true" />
              ) : (
                <BookmarkPlus className="h-4 w-4" aria-hidden="true" />
              )}
              <span>
                {saveState === "saved"
                  ? "Saved"
                  : saveState === "saving"
                    ? "Saving..."
                    : saveState === "error"
                      ? "Retry save"
                      : "Save word"}
              </span>
            </button>
          </div>

          {audioError && (
            <p
              className="text-type-sm mt-2 m-0"
              style={{ color: "var(--muted)" }}
            >
              {audioError}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
