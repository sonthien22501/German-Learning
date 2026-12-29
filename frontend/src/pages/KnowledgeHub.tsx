import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { BookMarked, Pencil, Pin, Plus, Trash2, X } from "lucide-react";
import {
  createKnowledge,
  deleteKnowledge,
  listKnowledge,
  updateKnowledge,
} from "../api/client";
import {
  KNOWLEDGE_CATEGORY_LABELS,
  RandomTipSpotlight,
} from "../components/RandomTipSpotlight";
import { UmlautBar } from "../components/UmlautBar";
import type { KnowledgeCategory, KnowledgeItem } from "../types";

const CATEGORY_OPTIONS: Array<{
  value: "" | KnowledgeCategory;
  label: string;
}> = [
  { value: "", label: "All categories" },
  { value: "efficiency_tip", label: "Study tips" },
  { value: "grammar_hack", label: "Grammar hacks" },
  { value: "false_friend", label: "False friends" },
  { value: "fun_fact", label: "Fun facts" },
  { value: "culture_note", label: "Culture notes" },
  { value: "personal_note", label: "Personal notes" },
];

const STAGE_OPTIONS = [
  "ALL",
  "A1.1",
  "A1.2",
  "A2.1",
  "A2.2",
  "B1.1",
  "B1.2",
  "B2.1",
  "B2.2",
] as const;

interface KnowledgeHubProps {
  activeStage: string;
  onOpenResources: () => void;
}

export function KnowledgeHub({
  activeStage,
  onOpenResources,
}: KnowledgeHubProps) {
  const [items, setItems] = useState<KnowledgeItem[]>([]);
  const [category, setCategory] = useState<"" | KnowledgeCategory>("");
  const [stageFilter, setStageFilter] = useState("ALL");
  const [search, setSearch] = useState("");
  const [pinnedOnly, setPinnedOnly] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [spotlightSignal, setSpotlightSignal] = useState(0);
  const [busyIds, setBusyIds] = useState<Set<string>>(() => new Set());

  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [formCategory, setFormCategory] =
    useState<KnowledgeCategory>("personal_note");
  const [formStage, setFormStage] = useState(activeStage || "ALL");
  const [titleEn, setTitleEn] = useState("");
  const [titleVi, setTitleVi] = useState("");
  const [bodyEn, setBodyEn] = useState("");
  const [bodyVi, setBodyVi] = useState("");
  const [exampleDe, setExampleDe] = useState("");
  const [exampleEn, setExampleEn] = useState("");
  const [exampleVi, setExampleVi] = useState("");

  const focusedFieldRef = useRef<"example_de" | "body_en">("example_de");
  const exampleInputRef = useRef<HTMLInputElement>(null);
  const bodyTextareaRef = useRef<HTMLTextAreaElement>(null);
  const fetchSeqRef = useRef(0);

  const fetchItems = useCallback(async () => {
    const seq = ++fetchSeqRef.current;
    setLoading(true);
    setError(null);
    try {
      const res = await listKnowledge({
        category,
        stage: stageFilter,
        search,
        pinned_only: pinnedOnly,
      });
      if (seq !== fetchSeqRef.current) return;
      setItems(res.items);
    } catch (err) {
      if (seq !== fetchSeqRef.current) return;
      setError(
        err instanceof Error ? err.message : "Could not load tips and notes.",
      );
    } finally {
      if (seq === fetchSeqRef.current) {
        setLoading(false);
      }
    }
  }, [category, stageFilter, search, pinnedOnly]);

  useEffect(() => {
    void fetchItems();
  }, [fetchItems]);

  function resetForm() {
    setEditingId(null);
    setFormCategory("personal_note");
    setFormStage(activeStage || "ALL");
    setTitleEn("");
    setTitleVi("");
    setBodyEn("");
    setBodyVi("");
    setExampleDe("");
    setExampleEn("");
    setExampleVi("");
    setFormError(null);
  }

  function openNewForm() {
    if (formOpen && !editingId) {
      setFormOpen(false);
      return;
    }
    resetForm();
    setFormOpen(true);
  }

  function openEditForm(item: KnowledgeItem) {
    setEditingId(item.id);
    setFormCategory(item.category);
    setFormStage(item.stage_code);
    setTitleEn(item.title_en);
    setTitleVi(item.title_vi);
    setBodyEn(item.body_en);
    setBodyVi(item.body_vi);
    setExampleDe(item.example_de);
    setExampleEn(item.example_en);
    setExampleVi(item.example_vi);
    setFormError(null);
    setFormOpen(true);
  }

  function handleInsertUmlaut(char: string) {
    const field = focusedFieldRef.current;
    if (field === "body_en") {
      const el = bodyTextareaRef.current;
      if (!el) {
        setBodyEn((prev) => prev + char);
        return;
      }
      const start = el.selectionStart ?? bodyEn.length;
      const end = el.selectionEnd ?? bodyEn.length;
      setBodyEn(bodyEn.slice(0, start) + char + bodyEn.slice(end));
      requestAnimationFrame(() => {
        el.focus();
        el.setSelectionRange(start + char.length, start + char.length);
      });
      return;
    }

    const el = exampleInputRef.current;
    if (!el) {
      setExampleDe((prev) => prev + char);
      return;
    }
    const start = el.selectionStart ?? exampleDe.length;
    const end = el.selectionEnd ?? exampleDe.length;
    setExampleDe(exampleDe.slice(0, start) + char + exampleDe.slice(end));
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + char.length, start + char.length);
    });
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setFormError(null);
    if (!titleEn.trim() || !bodyEn.trim()) {
      setFormError("Please enter both a title and a note body.");
      return;
    }

    setSaving(true);
    try {
      const payload = {
        category: formCategory,
        stage_code: formStage,
        title_en: titleEn.trim(),
        title_vi: titleVi.trim(),
        body_en: bodyEn.trim(),
        body_vi: bodyVi.trim(),
        example_de: exampleDe.trim(),
        example_en: exampleEn.trim(),
        example_vi: exampleVi.trim(),
      };
      if (editingId) {
        await updateKnowledge(editingId, payload);
        await fetchItems();
        setSpotlightSignal((s) => s + 1);
      } else {
        await createKnowledge(payload);
        await fetchItems();
        setSpotlightSignal((s) => s + 1);
      }
      resetForm();
      setFormOpen(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Could not save note.");
    } finally {
      setSaving(false);
    }
  }

  async function handleTogglePin(item: KnowledgeItem) {
    if (busyIds.has(item.id)) return;
    setBusyIds((prev) => new Set(prev).add(item.id));
    setError(null);
    try {
      const updated = await updateKnowledge(item.id, {
        is_pinned: !item.is_pinned,
      });
      setItems((prev) =>
        prev
          .map((row) => (row.id === updated.id ? updated : row))
          .filter((row) => !pinnedOnly || row.is_pinned),
      );
      setSpotlightSignal((s) => s + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update pin.");
    } finally {
      setBusyIds((prev) => {
        const next = new Set(prev);
        next.delete(item.id);
        return next;
      });
    }
  }

  async function handleDelete(item: KnowledgeItem) {
    if (busyIds.has(item.id)) return;
    setBusyIds((prev) => new Set(prev).add(item.id));
    setError(null);
    try {
      await deleteKnowledge(item.id);
      setItems((prev) => prev.filter((row) => row.id !== item.id));
      if (editingId === item.id) {
        resetForm();
        setFormOpen(false);
      }
      setSpotlightSignal((s) => s + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete note.");
    } finally {
      setBusyIds((prev) => {
        const next = new Set(prev);
        next.delete(item.id);
        return next;
      });
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h1 className="text-type-heading font-semibold">Tips &amp; Notes</h1>
          <p
            className="text-type-body m-0 max-w-prose"
            style={{ color: "var(--muted)" }}
          >
            Browse curated German shortcuts, false friends, culture notes, and
            your own pinned study reminders.
          </p>
        </div>

        <button
          type="button"
          onClick={onOpenResources}
          className="bauhaus-btn-secondary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-md px-3.5 text-type-sm font-medium"
        >
          <BookMarked className="h-4 w-4" aria-hidden="true" />
          <span>Resources</span>
        </button>
      </div>

      <RandomTipSpotlight compact refreshSignal={spotlightSignal} />

      <div
        className="flex flex-wrap items-center gap-2 border-b pb-4"
        style={{ borderColor: "var(--border)" }}
      >
        <label htmlFor="hub-search" className="sr-only">
          Search tips and notes
        </label>
        <input
          id="hub-search"
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search tips and notes..."
          className="min-h-11 min-w-44 flex-1 rounded-md border px-3 text-type-sm"
          style={{
            backgroundColor: "var(--surface)",
            borderColor: "var(--border-strong)",
            color: "var(--text)",
          }}
        />

        <label htmlFor="hub-category-select" className="sr-only">
          Category
        </label>
        <select
          id="hub-category-select"
          value={category}
          onChange={(e) =>
            setCategory(e.target.value as "" | KnowledgeCategory)
          }
          className="min-h-11 cursor-pointer rounded-md border px-3 text-type-sm"
          style={{
            backgroundColor: "var(--surface)",
            borderColor: "var(--border-strong)",
            color: "var(--text)",
          }}
        >
          {CATEGORY_OPTIONS.map((opt) => (
            <option key={opt.value || "all"} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>

        <label htmlFor="hub-stage-select" className="sr-only">
          Stage
        </label>
        <select
          id="hub-stage-select"
          value={stageFilter}
          onChange={(e) => setStageFilter(e.target.value)}
          className="min-h-11 cursor-pointer rounded-md border px-3 text-type-sm"
          style={{
            backgroundColor: "var(--surface)",
            borderColor: "var(--border-strong)",
            color: "var(--text)",
          }}
        >
          {STAGE_OPTIONS.map((st) => (
            <option key={st} value={st}>
              {st === "ALL" ? "All stages" : st}
            </option>
          ))}
        </select>

        <button
          className={`ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md border px-3 text-type-sm font-medium ${pinnedOnly ? "bauhaus-btn-primary" : "bauhaus-btn-secondary"}`}
          type="button"
          aria-pressed={pinnedOnly}
          onClick={() => setPinnedOnly((v) => !v)}
        >
          <Pin className="h-4 w-4" aria-hidden="true" />
          <span>Pinned</span>
        </button>

        <button
          type="button"
          onClick={openNewForm}
          className="bauhaus-btn-primary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md px-3.5 text-type-sm font-medium"
        >
          {formOpen && !editingId ? (
            <X className="h-4 w-4" aria-hidden="true" />
          ) : (
            <Plus className="h-4 w-4" aria-hidden="true" />
          )}
          <span>{formOpen && !editingId ? "Cancel" : "New note"}</span>
        </button>
      </div>

      {formOpen && (
        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="space-y-4 rounded-xl border p-5"
          style={{
            backgroundColor: "var(--surface)",
            borderColor: "var(--border)",
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-type-body font-semibold">
              {editingId ? "Edit personal note" : "Create personal note"}
            </h2>
            <button
              className="bauhaus-btn-secondary ui-transition inline-flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center whitespace-nowrap rounded-md"
              type="button"
              onClick={() => {
                resetForm();
                setFormOpen(false);
              }}
              aria-label="Close note form"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          {formError && (
            <p
              role="alert"
              className="status-err m-0 rounded-md border px-3 py-2 text-type-sm"
            >
              {formError}
            </p>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label
                htmlFor="note-category"
                className="text-type-sm block font-medium"
                style={{ color: "var(--muted)" }}
              >
                Category
              </label>
              <select
                id="note-category"
                value={formCategory}
                onChange={(e) =>
                  setFormCategory(e.target.value as KnowledgeCategory)
                }
                className="min-h-11 w-full cursor-pointer rounded-md border px-3 text-type-sm"
                style={{
                  backgroundColor: "var(--surface)",
                  borderColor: "var(--border-strong)",
                  color: "var(--text)",
                }}
              >
                {CATEGORY_OPTIONS.filter((opt) => opt.value !== "").map(
                  (opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ),
                )}
              </select>
            </div>

            <div className="space-y-1">
              <label
                htmlFor="note-stage"
                className="text-type-sm block font-medium"
                style={{ color: "var(--muted)" }}
              >
                Stage
              </label>
              <select
                id="note-stage"
                value={formStage}
                onChange={(e) => setFormStage(e.target.value)}
                className="min-h-11 w-full cursor-pointer rounded-md border px-3 text-type-sm"
                style={{
                  backgroundColor: "var(--surface)",
                  borderColor: "var(--border-strong)",
                  color: "var(--text)",
                }}
              >
                {STAGE_OPTIONS.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label
                htmlFor="note-title-en"
                className="text-type-sm block font-medium"
                style={{ color: "var(--muted)" }}
              >
                Title (EN)
              </label>
              <input
                id="note-title-en"
                type="text"
                value={titleEn}
                onChange={(e) => setTitleEn(e.target.value)}
                className="min-h-11 w-full rounded-md border px-3 text-type-body"
                style={{
                  backgroundColor: "var(--surface)",
                  borderColor: "var(--border-strong)",
                  color: "var(--text)",
                }}
              />
            </div>

            <div className="space-y-1">
              <label
                htmlFor="note-title-vi"
                className="text-type-sm block font-medium"
                style={{ color: "var(--muted)" }}
              >
                Title (VI, optional)
              </label>
              <input
                id="note-title-vi"
                type="text"
                value={titleVi}
                onChange={(e) => setTitleVi(e.target.value)}
                className="min-h-11 w-full rounded-md border px-3 text-type-body"
                style={{
                  backgroundColor: "var(--surface)",
                  borderColor: "var(--border-strong)",
                  color: "var(--text)",
                }}
              />
            </div>
          </div>

          <div className="space-y-1">
            <label
              htmlFor="note-body-en"
              className="text-type-sm block font-medium"
              style={{ color: "var(--muted)" }}
            >
              Note (EN)
            </label>
            <textarea
              ref={bodyTextareaRef}
              id="note-body-en"
              rows={2}
              value={bodyEn}
              onFocus={() => {
                focusedFieldRef.current = "body_en";
              }}
              onChange={(e) => setBodyEn(e.target.value)}
              className="w-full rounded-md border px-3 py-2 text-type-body"
              style={{
                backgroundColor: "var(--surface)",
                borderColor: "var(--border-strong)",
                color: "var(--text)",
              }}
            />
          </div>

          <div className="space-y-1">
            <label
              htmlFor="note-body-vi"
              className="text-type-sm block font-medium"
              style={{ color: "var(--muted)" }}
            >
              Note (VI, optional)
            </label>
            <input
              id="note-body-vi"
              type="text"
              value={bodyVi}
              onChange={(e) => setBodyVi(e.target.value)}
              className="min-h-11 w-full rounded-md border px-3 text-type-body"
              style={{
                backgroundColor: "var(--surface)",
                borderColor: "var(--border-strong)",
                color: "var(--text)",
              }}
            />
          </div>

          <div className="space-y-2">
            <label
              htmlFor="note-example-de"
              className="text-type-sm block font-medium"
              style={{ color: "var(--muted)" }}
            >
              German example
            </label>
            <input
              ref={exampleInputRef}
              id="note-example-de"
              type="text"
              value={exampleDe}
              onFocus={() => {
                focusedFieldRef.current = "example_de";
              }}
              onChange={(e) => setExampleDe(e.target.value)}
              placeholder="e.g. Ich lerne jeden Tag Deutsch."
              className="min-h-11 w-full rounded-md border px-3 text-type-body"
              style={{
                backgroundColor: "var(--surface)",
                borderColor: "var(--border-strong)",
                color: "var(--text)",
              }}
            />
            <UmlautBar onInsert={handleInsertUmlaut} />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label
                htmlFor="note-example-en"
                className="text-type-sm block font-medium"
                style={{ color: "var(--muted)" }}
              >
                Example meaning (EN, optional)
              </label>
              <input
                id="note-example-en"
                type="text"
                value={exampleEn}
                onChange={(e) => setExampleEn(e.target.value)}
                className="min-h-11 w-full rounded-md border px-3 text-type-body"
                style={{
                  backgroundColor: "var(--surface)",
                  borderColor: "var(--border-strong)",
                  color: "var(--text)",
                }}
              />
            </div>
            <div className="space-y-1">
              <label
                htmlFor="note-example-vi"
                className="text-type-sm block font-medium"
                style={{ color: "var(--muted)" }}
              >
                Example meaning (VI, optional)
              </label>
              <input
                id="note-example-vi"
                type="text"
                value={exampleVi}
                onChange={(e) => setExampleVi(e.target.value)}
                className="min-h-11 w-full rounded-md border px-3 text-type-body"
                style={{
                  backgroundColor: "var(--surface)",
                  borderColor: "var(--border-strong)",
                  color: "var(--text)",
                }}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="submit"
              disabled={saving}
              className="bauhaus-btn-primary ui-transition min-h-11 shrink-0 cursor-pointer whitespace-nowrap rounded-md px-4 text-type-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50"
            >
              {saving ? "Saving..." : editingId ? "Update note" : "Save note"}
            </button>
          </div>
        </form>
      )}

      {error && (
        <p
          role="alert"
          className="status-err m-0 rounded-md border px-4 py-3 text-type-sm"
        >
          {error}
        </p>
      )}

      {loading ? (
        <p className="text-type-body m-0" style={{ color: "var(--muted)" }}>
          Loading tips and notes...
        </p>
      ) : items.length === 0 ? (
        <p className="text-type-body m-0" style={{ color: "var(--muted)" }}>
          No tips or notes match the current filter.
        </p>
      ) : (
        <ul
          className="m-0 list-none divide-y rounded-xl border p-0"
          style={{
            backgroundColor: "var(--surface)",
            borderColor: "var(--border)",
          }}
        >
          {items.map((item) => (
            <li
              key={item.id}
              className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between sm:p-5"
              style={{ borderColor: "var(--border)" }}
            >
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <h3 className="text-type-body font-semibold">
                    {item.title_en}
                  </h3>
                  <span
                    className="text-type-sm"
                    style={{ color: "var(--muted)" }}
                  >
                    {KNOWLEDGE_CATEGORY_LABELS[item.category]} ·{" "}
                    {item.stage_code}
                  </span>
                </div>
                {item.title_vi && (
                  <p
                    className="text-type-sm m-0"
                    style={{ color: "var(--muted)" }}
                  >
                    {item.title_vi}
                  </p>
                )}
                <p className="text-type-body m-0 max-w-prose">{item.body_en}</p>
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
                    className="mt-2 space-y-0.5 border-l-2 pl-3"
                    style={{ borderColor: "var(--border-strong)" }}
                  >
                    <p className="text-type-body m-0 font-medium">
                      {item.example_de}
                    </p>
                    {item.example_en && (
                      <p
                        className="text-type-sm m-0"
                        style={{ color: "var(--muted)" }}
                      >
                        {item.example_en}
                      </p>
                    )}
                    {item.example_vi && (
                      <p
                        className="text-type-sm m-0"
                        style={{ color: "var(--muted)" }}
                      >
                        {item.example_vi}
                      </p>
                    )}
                  </div>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-2">
                <button
                  className={`ui-transition inline-flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center whitespace-nowrap rounded-md border disabled:cursor-not-allowed disabled:opacity-50 ${item.is_pinned ? "bauhaus-btn-primary" : "bauhaus-btn-secondary"}`}
                  type="button"
                  disabled={busyIds.has(item.id)}
                  aria-pressed={item.is_pinned}
                  aria-label={
                    item.is_pinned
                      ? `Unpin ${item.title_en}`
                      : `Pin ${item.title_en}`
                  }
                  onClick={() => void handleTogglePin(item)}
                >
                  <Pin className="h-4 w-4" aria-hidden="true" />
                </button>
                {!item.is_builtin && (
                  <>
                    <button
                      className="bauhaus-btn-secondary ui-transition inline-flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center whitespace-nowrap rounded-md disabled:cursor-not-allowed disabled:opacity-50"
                      type="button"
                      disabled={busyIds.has(item.id)}
                      aria-label={`Edit ${item.title_en}`}
                      onClick={() => openEditForm(item)}
                    >
                      <Pencil className="h-4 w-4" aria-hidden="true" />
                    </button>
                    <button
                      className="bauhaus-btn-secondary ui-transition inline-flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center whitespace-nowrap rounded-md disabled:cursor-not-allowed disabled:opacity-50"
                      type="button"
                      disabled={busyIds.has(item.id)}
                      aria-label={`Delete ${item.title_en}`}
                      onClick={() => void handleDelete(item)}
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
