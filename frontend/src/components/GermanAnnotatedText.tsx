import { useEffect, useRef, useState } from "react";
import type { AnnotatedToken, GermanArticle } from "../types";

interface GermanAnnotatedTextProps {
  tokens: AnnotatedToken[];
  showAllArticles?: boolean;
  hideArticles?: boolean;
  className?: string;
}

const BLANK_TOKEN_RE = /^_{2,}$/;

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

export function GermanAnnotatedText({
  tokens,
  showAllArticles = false,
  hideArticles = false,
  className = "",
}: GermanAnnotatedTextProps) {
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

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

  const activeToken = activeIndex !== null ? tokens[activeIndex] : null;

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

          if (token.is_noun && token.article) {
            if (hideArticles) {
              return (
                <span key={`${token.text}-${idx}`} className={spacingClass}>
                  {token.text}
                </span>
              );
            }

            const showPrefix = token.omitted_article || showAllArticles;
            const genderClass = getGenderClass(token.article);
            const isOpen = activeIndex === idx;

            return (
              <span key={`${token.text}-${idx}`} className={spacingClass}>
                <button
                  className={`ui-transition inline-flex shrink-0 cursor-pointer items-baseline gap-1 whitespace-nowrap rounded-md border px-1.5 py-0.5 font-medium ${genderClass}`}
                  type="button"
                  onClick={() => setActiveIndex(isOpen ? null : idx)}
                  aria-expanded={isOpen}
                  aria-label={`${token.article} ${token.text}${token.en ? `, ${token.en}` : ""}`}
                >
                  {showPrefix && (
                    <span className="text-type-sm font-semibold">
                      [{token.article}]
                    </span>
                  )}
                  <span>{token.text}</span>
                </button>
              </span>
            );
          }

          if (token.grammar_role === "case_article") {
            const art = getArticleForCaseToken(token.text);
            const cls = art
              ? `${getGenderClass(art)} rounded px-1 py-0.5 font-medium`
              : "font-medium underline decoration-2 underline-offset-4";
            return (
              <span
                key={`${token.text}-${idx}`}
                className={`${spacingClass} ${cls}`}
                style={
                  art ? undefined : { textDecorationColor: "var(--accent)" }
                }
                title="Case article"
              >
                {token.text}
              </span>
            );
          }

          if (token.grammar_role === "connector") {
            return (
              <span
                key={`${token.text}-${idx}`}
                className={`${spacingClass} role-connector rounded px-1 py-0.5 font-medium`}
                title="Connector"
              >
                {token.text}
              </span>
            );
          }

          if (token.grammar_role === "modal_verb") {
            return (
              <span
                key={`${token.text}-${idx}`}
                className={`${spacingClass} role-modal rounded px-1 py-0.5 font-medium`}
                title="Modal verb"
              >
                {token.text}
              </span>
            );
          }

          if (token.grammar_role === "separable_prefix") {
            return (
              <span
                key={`${token.text}-${idx}`}
                className={`${spacingClass} role-separable-prefix rounded px-1 py-0.5 font-medium`}
                title="Separable prefix"
              >
                {token.text}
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

      {!hideArticles &&
        activeToken &&
        activeToken.is_noun &&
        activeToken.article && (
          <div
            role="dialog"
            aria-label={`Details for ${activeToken.lemma}`}
            className="noun-popover mt-3 w-full max-w-sm rounded-lg p-3"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-baseline gap-2">
                  <span
                    className={`rounded border px-1.5 py-0.5 text-type-sm font-semibold ${getGenderClass(activeToken.article)}`}
                  >
                    {activeToken.article}
                  </span>
                  <span className="font-display font-semibold">
                    {activeToken.lemma}
                  </span>
                </div>
                {activeToken.plural && (
                  <p
                    className="text-type-sm m-0"
                    style={{ color: "var(--muted)" }}
                  >
                    Plural:{" "}
                    <strong style={{ color: "var(--text)" }}>
                      {activeToken.plural}
                    </strong>
                  </p>
                )}
                {activeToken.en && (
                  <p className="text-type-sm m-0">
                    <span style={{ color: "var(--muted)" }}>EN:</span>{" "}
                    <span>{activeToken.en}</span>
                  </p>
                )}
                {activeToken.vi && (
                  <p className="text-type-sm m-0">
                    <span style={{ color: "var(--muted)" }}>VI:</span>{" "}
                    <span>{activeToken.vi}</span>
                  </p>
                )}
                {!activeToken.plural && !activeToken.en && !activeToken.vi && (
                  <p
                    className="text-type-sm m-0"
                    style={{ color: "var(--muted)" }}
                  >
                    Gender matched by German noun rule.
                  </p>
                )}
              </div>
              <button
                className="bauhaus-btn-secondary ui-transition inline-flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center whitespace-nowrap rounded-md text-type-sm font-medium"
                type="button"
                onClick={() => setActiveIndex(null)}
                aria-label="Close noun details"
              >
                ×
              </button>
            </div>
          </div>
        )}
    </div>
  );
}
