import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight, Pin, RefreshCw } from "lucide-react";
import { getRandomKnowledge, updateKnowledge } from "../api/client";
import { GermanAnnotatedText } from "./GermanAnnotatedText";
import type { KnowledgeCategory, KnowledgeItem } from "../types";

export const KNOWLEDGE_CATEGORY_LABELS: Record<KnowledgeCategory, string> = {
  efficiency_tip: "Study tip",
  grammar_hack: "Grammar hack",
  false_friend: "False friend",
  fun_fact: "Fun fact",
  culture_note: "Culture note",
  personal_note: "Personal note",
};

interface RandomTipSpotlightProps {
  stage?: string;
  category?: KnowledgeCategory;
  compact?: boolean;
  onOpenHub?: () => void;
  refreshSignal?: number;
}

export function RandomTipSpotlight({
  stage,
  category,
  compact = false,
  onOpenHub,
  refreshSignal = 0,
}: RandomTipSpotlightProps) {
  const [item, setItem] = useState<KnowledgeItem | null>(null);
  const [loading, setLoading] = useState(false);
  const [pinBusy, setPinBusy] = useState(false);
  const tipSeqRef = useRef(0);

  const loadTip = useCallback(
    async (excludeId?: string) => {
      const seq = ++tipSeqRef.current;
      setLoading(true);
      try {
        const next = await getRandomKnowledge({
          stage,
          category,
          exclude_id: excludeId,
        });
        if (seq !== tipSeqRef.current) return;
        setItem(next);
      } catch {
        // Keep spotlight silent when unavailable (e.g. empty filter or mocked tests)
      } finally {
        if (seq === tipSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [stage, category],
  );

  useEffect(() => {
    void loadTip();
  }, [loadTip, refreshSignal]);

  async function handleTogglePin() {
    if (!item || pinBusy) return;
    setPinBusy(true);
    try {
      const updated = await updateKnowledge(item.id, {
        is_pinned: !item.is_pinned,
      });
      setItem(updated);
    } catch {
      // ignore transient pin error
    } finally {
      setPinBusy(false);
    }
  }

  if (!item) {
    return null;
  }

  const hasAnnotatedExample =
    Array.isArray(item.annotated_example) && item.annotated_example.length > 0;

  return (
    <section
      aria-label="Random German tip spotlight"
      className={`space-y-3 rounded-xl border ${compact ? "p-3.5" : "p-5"}`}
      style={{
        backgroundColor: "var(--surface)",
        borderColor: "var(--border)",
      }}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1 space-y-1">
          <h2
            className={`${compact ? "text-type-body" : "text-type-heading"} font-semibold`}
          >
            {item.title_en}
          </h2>
          {item.title_vi && (
            <p className="text-type-sm m-0" style={{ color: "var(--muted)" }}>
              {item.title_vi}
            </p>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <button
            className={`ui-transition inline-flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center whitespace-nowrap rounded-md border disabled:cursor-not-allowed disabled:opacity-50 ${item.is_pinned ? "bauhaus-btn-primary" : "bauhaus-btn-secondary"}`}
            type="button"
            onClick={() => void handleTogglePin()}
            disabled={pinBusy}
            aria-pressed={item.is_pinned}
            aria-label={item.is_pinned ? "Unpin tip" : "Pin tip"}
          >
            <Pin className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            className="bauhaus-btn-secondary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md px-3 text-type-sm font-medium disabled:cursor-not-allowed disabled:opacity-50"
            type="button"
            onClick={() => void loadTip(item.id)}
            disabled={loading}
            aria-label="Shuffle tip"
          >
            <RefreshCw
              className={`h-4 w-4 ${loading ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
            {!compact && <span>Shuffle</span>}
          </button>
        </div>
      </div>

      <p
        className={`${compact ? "text-type-sm" : "text-type-body"} m-0 max-w-prose`}
        style={{ color: "var(--text)" }}
      >
        {item.body_en}
      </p>
      {item.body_vi && (
        <p
          className="text-type-sm m-0 max-w-prose"
          style={{ color: "var(--muted)" }}
        >
          {item.body_vi}
        </p>
      )}

      {item.example_de && (
        <div
          className="space-y-1 border-t pt-3"
          style={{ borderColor: "var(--border)" }}
        >
          <div className={compact ? "text-type-sm" : "text-type-body"}>
            {hasAnnotatedExample ? (
              <GermanAnnotatedText
                tokens={item.annotated_example!}
                showAllArticles={true}
              />
            ) : (
              <p className="m-0 font-medium">{item.example_de}</p>
            )}
          </div>
          {!compact && item.example_en && (
            <p className="text-type-sm m-0" style={{ color: "var(--muted)" }}>
              {item.example_en}
            </p>
          )}
          {!compact && item.example_vi && (
            <p className="text-type-sm m-0" style={{ color: "var(--muted)" }}>
              {item.example_vi}
            </p>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <span className="text-type-sm" style={{ color: "var(--muted)" }}>
          {KNOWLEDGE_CATEGORY_LABELS[item.category]} · {item.stage_code}
        </span>
        {onOpenHub && (
          <button
            type="button"
            onClick={onOpenHub}
            className="bauhaus-btn-secondary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md px-3 text-type-sm font-medium"
          >
            <span>Tips &amp; Notes</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
      </div>
    </section>
  );
}
