import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { Bookmark, ExternalLink, Plus, Trash2, X } from "lucide-react";
import {
  createResource,
  deleteResource,
  listResources,
  updateResource,
} from "../api/client";
import type { LearningResource, ResourceCategory } from "../types";

const RESOURCE_CATEGORIES: Array<{
  value: "" | ResourceCategory;
  label: string;
}> = [
  { value: "", label: "All categories" },
  { value: "grammar", label: "Grammar" },
  { value: "vocab", label: "Vocabulary" },
  { value: "dictionary", label: "Dictionaries" },
  { value: "listening", label: "Listening" },
  { value: "reading", label: "Reading" },
  { value: "exam", label: "Exams" },
];

const RESOURCE_LABELS: Record<ResourceCategory, string> = {
  grammar: "Grammar",
  vocab: "Vocabulary",
  dictionary: "Dictionary",
  listening: "Listening",
  reading: "Reading",
  exam: "Exam",
};

const LEVEL_OPTIONS = ["", "A1", "A2", "B1", "B2", "C1"] as const;

function isValidHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export function ResourcesPanel() {
  const [resources, setResources] = useState<LearningResource[]>([]);
  const [category, setCategory] = useState<"" | ResourceCategory>("");
  const [level, setLevel] = useState("");
  const [search, setSearch] = useState("");
  const [bookmarkedOnly, setBookmarkedOnly] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [busyIds, setBusyIds] = useState<Set<string>>(() => new Set());
  const fetchSeqRef = useRef(0);

  const [newCategory, setNewCategory] = useState<ResourceCategory>("grammar");
  const [newLevel, setNewLevel] = useState("A1-B2");
  const [newTitle, setNewTitle] = useState("");
  const [newUrl, setNewUrl] = useState("");
  const [newDescEn, setNewDescEn] = useState("");
  const [newDescVi, setNewDescVi] = useState("");
  const [newHowToEn, setNewHowToEn] = useState("");

  const fetchResources = useCallback(async () => {
    const seq = ++fetchSeqRef.current;
    setLoading(true);
    setError(null);
    try {
      const data = await listResources({
        category,
        level,
        search,
        bookmarked_only: bookmarkedOnly,
      });
      if (seq !== fetchSeqRef.current) return;
      setResources(data.resources);
    } catch (err) {
      if (seq !== fetchSeqRef.current) return;
      setError(
        err instanceof Error ? err.message : "Could not load resources.",
      );
    } finally {
      if (seq === fetchSeqRef.current) {
        setLoading(false);
      }
    }
  }, [category, level, search, bookmarkedOnly]);

  useEffect(() => {
    void fetchResources();
  }, [fetchResources]);

  async function handleToggleBookmark(resource: LearningResource) {
    if (busyIds.has(resource.id)) return;
    setBusyIds((prev) => new Set(prev).add(resource.id));
    setError(null);
    try {
      const updated = await updateResource(resource.id, {
        is_bookmarked: !resource.is_bookmarked,
      });
      setResources((prev) =>
        prev
          .map((item) => (item.id === updated.id ? updated : item))
          .filter((item) => !bookmarkedOnly || item.is_bookmarked),
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not update bookmark.",
      );
    } finally {
      setBusyIds((prev) => {
        const next = new Set(prev);
        next.delete(resource.id);
        return next;
      });
    }
  }

  async function handleDelete(resource: LearningResource) {
    if (busyIds.has(resource.id)) return;
    setBusyIds((prev) => new Set(prev).add(resource.id));
    setError(null);
    try {
      await deleteResource(resource.id);
      setResources((prev) => prev.filter((item) => item.id !== resource.id));
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not delete resource.",
      );
    } finally {
      setBusyIds((prev) => {
        const next = new Set(prev);
        next.delete(resource.id);
        return next;
      });
    }
  }

  async function handleCreateSubmit(event: FormEvent) {
    event.preventDefault();
    setFormError(null);

    if (!newTitle.trim() || !newDescEn.trim()) {
      setFormError("Please enter a title and English description.");
      return;
    }
    if (!isValidHttpUrl(newUrl)) {
      setFormError("URL must start with http:// or https://.");
      return;
    }

    setSaving(true);
    try {
      await createResource({
        category: newCategory,
        level_range: newLevel.trim() || "A1-B2",
        title: newTitle.trim(),
        url: newUrl.trim(),
        description_en: newDescEn.trim(),
        description_vi: newDescVi.trim(),
        how_to_use_en: newHowToEn.trim(),
      });
      await fetchResources();
      setNewTitle("");
      setNewUrl("");
      setNewDescEn("");
      setNewDescVi("");
      setNewHowToEn("");
      setFormOpen(false);
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : "Could not save resource.",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="space-y-1">
        <h2 className="text-type-heading font-semibold">
          Grammar, vocabulary, and immersion directory
        </h2>
        <p
          className="text-type-body m-0 max-w-prose"
          style={{ color: "var(--muted)" }}
        >
          Pair these reference sites, dictionaries, and podcasts with your local
          PDF textbooks. Bookmark favorites or add your own HTTPS links.
        </p>
      </div>

      <div
        className="flex flex-wrap items-center gap-2 border-b pb-4"
        style={{ borderColor: "var(--border)" }}
      >
        <label htmlFor="resource-search" className="sr-only">
          Search resources
        </label>
        <input
          id="resource-search"
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search resources..."
          className="min-h-11 min-w-44 flex-1 rounded-md border px-3 text-type-sm"
          style={{
            backgroundColor: "var(--surface)",
            borderColor: "var(--border-strong)",
            color: "var(--text)",
          }}
        />

        <label htmlFor="resource-category-select" className="sr-only">
          Resource category
        </label>
        <select
          id="resource-category-select"
          value={category}
          onChange={(e) => setCategory(e.target.value as "" | ResourceCategory)}
          className="min-h-11 cursor-pointer rounded-md border px-3 text-type-sm"
          style={{
            backgroundColor: "var(--surface)",
            borderColor: "var(--border-strong)",
            color: "var(--text)",
          }}
        >
          {RESOURCE_CATEGORIES.map((opt) => (
            <option key={opt.value || "all"} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>

        <label htmlFor="resource-level-select" className="sr-only">
          Filter by level
        </label>
        <select
          id="resource-level-select"
          value={level}
          onChange={(e) => setLevel(e.target.value)}
          className="min-h-11 cursor-pointer rounded-md border px-3 text-type-sm"
          style={{
            backgroundColor: "var(--surface)",
            borderColor: "var(--border-strong)",
            color: "var(--text)",
          }}
        >
          <option value="">All levels</option>
          {LEVEL_OPTIONS.filter(Boolean).map((lv) => (
            <option key={lv} value={lv}>
              {lv}
            </option>
          ))}
        </select>

        <button
          className={`ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md border px-3 text-type-sm font-medium ${bookmarkedOnly ? "bauhaus-btn-primary" : "bauhaus-btn-secondary"}`}
          type="button"
          aria-pressed={bookmarkedOnly}
          onClick={() => setBookmarkedOnly((v) => !v)}
        >
          <Bookmark className="h-4 w-4" aria-hidden="true" />
          <span>Bookmarked</span>
        </button>

        <button
          className="bauhaus-btn-primary ui-transition inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md px-3.5 text-type-sm font-medium"
          type="button"
          onClick={() => {
            setFormOpen((v) => !v);
            setFormError(null);
          }}
        >
          {formOpen ? (
            <X className="h-4 w-4" aria-hidden="true" />
          ) : (
            <Plus className="h-4 w-4" aria-hidden="true" />
          )}
          <span>{formOpen ? "Cancel" : "Add resource"}</span>
        </button>
      </div>

      {formOpen && (
        <form
          onSubmit={(e) => void handleCreateSubmit(e)}
          className="space-y-4 rounded-xl border p-5"
          style={{
            backgroundColor: "var(--surface)",
            borderColor: "var(--border)",
          }}
        >
          <h3 className="text-type-body font-semibold">Add custom resource</h3>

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
                htmlFor="new-resource-title"
                className="text-type-sm block font-medium"
                style={{ color: "var(--muted)" }}
              >
                Resource title
              </label>
              <input
                id="new-resource-title"
                type="text"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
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
                htmlFor="new-resource-url"
                className="text-type-sm block font-medium"
                style={{ color: "var(--muted)" }}
              >
                URL
              </label>
              <input
                id="new-resource-url"
                type="text"
                placeholder="https://example.org"
                value={newUrl}
                onChange={(e) => setNewUrl(e.target.value)}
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
                htmlFor="new-resource-category"
                className="text-type-sm block font-medium"
                style={{ color: "var(--muted)" }}
              >
                Category
              </label>
              <select
                id="new-resource-category"
                value={newCategory}
                onChange={(e) =>
                  setNewCategory(e.target.value as ResourceCategory)
                }
                className="min-h-11 w-full cursor-pointer rounded-md border px-3 text-type-sm"
                style={{
                  backgroundColor: "var(--surface)",
                  borderColor: "var(--border-strong)",
                  color: "var(--text)",
                }}
              >
                {RESOURCE_CATEGORIES.filter((opt) => opt.value !== "").map(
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
                htmlFor="new-resource-level"
                className="text-type-sm block font-medium"
                style={{ color: "var(--muted)" }}
              >
                Level range
              </label>
              <input
                id="new-resource-level"
                type="text"
                value={newLevel}
                onChange={(e) => setNewLevel(e.target.value)}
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
              htmlFor="new-resource-desc-en"
              className="text-type-sm block font-medium"
              style={{ color: "var(--muted)" }}
            >
              Description (EN)
            </label>
            <textarea
              id="new-resource-desc-en"
              rows={2}
              value={newDescEn}
              onChange={(e) => setNewDescEn(e.target.value)}
              className="w-full rounded-md border px-3 py-2 text-type-body"
              style={{
                backgroundColor: "var(--surface)",
                borderColor: "var(--border-strong)",
                color: "var(--text)",
              }}
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label
                htmlFor="new-resource-desc-vi"
                className="text-type-sm block font-medium"
                style={{ color: "var(--muted)" }}
              >
                Description (VI, optional)
              </label>
              <input
                id="new-resource-desc-vi"
                type="text"
                value={newDescVi}
                onChange={(e) => setNewDescVi(e.target.value)}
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
                htmlFor="new-resource-howto"
                className="text-type-sm block font-medium"
                style={{ color: "var(--muted)" }}
              >
                How to use (optional)
              </label>
              <input
                id="new-resource-howto"
                type="text"
                value={newHowToEn}
                onChange={(e) => setNewHowToEn(e.target.value)}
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
              {saving ? "Saving..." : "Save resource"}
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
          Loading resources...
        </p>
      ) : resources.length === 0 ? (
        <p className="text-type-body m-0" style={{ color: "var(--muted)" }}>
          No resources match the current filter.
        </p>
      ) : (
        <ul
          className="m-0 list-none divide-y rounded-xl border p-0"
          style={{
            backgroundColor: "var(--surface)",
            borderColor: "var(--border)",
          }}
        >
          {resources.map((resource) => (
            <li
              key={resource.id}
              className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between sm:p-5"
              style={{ borderColor: "var(--border)" }}
            >
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <a
                    href={resource.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-display inline-flex items-center gap-1.5 text-type-body font-semibold underline-offset-2 hover:underline"
                    style={{ color: "var(--accent)" }}
                  >
                    <span>{resource.title}</span>
                    <ExternalLink
                      className="h-3.5 w-3.5 shrink-0"
                      aria-hidden="true"
                    />
                  </a>
                  <span
                    className="text-type-sm tabular-nums"
                    style={{ color: "var(--muted)" }}
                  >
                    {RESOURCE_LABELS[resource.category]} ·{" "}
                    {resource.level_range}
                    {!resource.is_free ? " · Freemium" : ""}
                  </span>
                </div>

                <p className="text-type-body m-0 max-w-prose">
                  {resource.description_en}
                </p>
                {resource.description_vi && (
                  <p
                    className="text-type-sm m-0 max-w-prose"
                    style={{ color: "var(--muted)" }}
                  >
                    {resource.description_vi}
                  </p>
                )}
                {resource.how_to_use_en && (
                  <p
                    className="text-type-sm m-0 max-w-prose"
                    style={{ color: "var(--muted)" }}
                  >
                    How to use: {resource.how_to_use_en}
                  </p>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-2">
                <button
                  className={`ui-transition inline-flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center whitespace-nowrap rounded-md border disabled:cursor-not-allowed disabled:opacity-50 ${resource.is_bookmarked ? "bauhaus-btn-primary" : "bauhaus-btn-secondary"}`}
                  type="button"
                  disabled={busyIds.has(resource.id)}
                  aria-pressed={resource.is_bookmarked}
                  aria-label={
                    resource.is_bookmarked
                      ? `Remove bookmark for ${resource.title}`
                      : `Bookmark ${resource.title}`
                  }
                  onClick={() => void handleToggleBookmark(resource)}
                >
                  <Bookmark className="h-4 w-4" aria-hidden="true" />
                </button>
                {!resource.is_builtin && (
                  <button
                    className="bauhaus-btn-secondary ui-transition inline-flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center whitespace-nowrap rounded-md disabled:cursor-not-allowed disabled:opacity-50"
                    type="button"
                    disabled={busyIds.has(resource.id)}
                    aria-label={`Delete ${resource.title}`}
                    onClick={() => void handleDelete(resource)}
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
