import { speakGermanWithFallback } from "../audio/tts";
import { getOfflineWordlist, lookupOfflineWord } from "../data/survivalPack";
import type {
  BackgroundRequest,
  BackgroundResponse,
  ExtensionSettings,
  HabitWordlistEntry,
  HabitWordlistResponse,
  WordLookupResponse,
} from "../types";

const MAX_INLINE_HIGHLIGHTS = 6;
const READER_STYLE_ID = "dc-inline-reader-style";
const ALLOWED_CONTAINERS = new Set([
  "P",
  "LI",
  "ARTICLE",
  "BLOCKQUOTE",
  "DD",
  "TD",
]);
const FORBIDDEN_TAGS = new Set([
  "INPUT",
  "TEXTAREA",
  "SELECT",
  "OPTION",
  "CODE",
  "PRE",
  "SCRIPT",
  "STYLE",
  "NOSCRIPT",
  "SVG",
  "CANVAS",
  "IFRAME",
  "HEAD",
  "TITLE",
  "BUTTON",
  "A",
]);

function isForbiddenElement(el: Element | null): boolean {
  let node: Element | null = el;
  while (node) {
    if (FORBIDDEN_TAGS.has(node.tagName)) return true;
    const ce = node.getAttribute("contenteditable");
    if (ce !== null && ce !== "false") return true;
    if (node.getAttribute("role") === "textbox") return true;
    if (
      node.hasAttribute("data-dc-overlay") ||
      node.hasAttribute("data-dc-gate") ||
      node.hasAttribute("data-dc-reader")
    ) {
      return true;
    }
    node = node.parentElement;
  }
  return false;
}

function isInsideAllowedContainer(el: Element | null): boolean {
  let node: Element | null = el;
  while (node) {
    if (ALLOWED_CONTAINERS.has(node.tagName)) return true;
    node = node.parentElement;
  }
  return false;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function extractWordAtPoint(doc: Document, x: number, y: number): string {
  const anyDoc = doc as Document & {
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
    caretPositionFromPoint?: (
      x: number,
      y: number,
    ) => { offsetNode: Node; offset: number } | null;
  };
  let node: Node | null = null;
  let offset = 0;
  if (typeof anyDoc.caretRangeFromPoint === "function") {
    const range = anyDoc.caretRangeFromPoint(x, y);
    if (range) {
      node = range.startContainer;
      offset = range.startOffset;
    }
  } else if (typeof anyDoc.caretPositionFromPoint === "function") {
    const pos = anyDoc.caretPositionFromPoint(x, y);
    if (pos) {
      node = pos.offsetNode;
      offset = pos.offset;
    }
  }
  if (!node || node.nodeType !== Node.TEXT_NODE) return "";
  const text = node.textContent ?? "";
  const wordRe = /[A-Za-zÄÖÜäöüß-]/;
  let start = offset;
  let end = offset;
  while (start > 0 && wordRe.test(text[start - 1])) start -= 1;
  while (end < text.length && wordRe.test(text[end])) end += 1;
  return text.slice(start, end).trim();
}

const READER_STYLES = `
:host {
  --bg: #ffffff;
  --border: #d5dce6;
  --text: #0f172a;
  --muted: #475569;
  --accent: #1d4ed8;
  --accent-hover: #1e40af;
  --accent-ink: #ffffff;
  --btn-bg: #f1f5f9;
  --btn-hover: #e2e8f0;
  --ok-bg: #ecfdf5;
  --ok-border: #10b981;
  --ok-ink: #047857;
  --der-bg: #eff6ff;
  --der-ink: #1d4ed8;
  --der-border: #93c5fd;
  --die-bg: #fff1f2;
  --die-ink: #be123c;
  --die-border: #fda4af;
  --das-bg: #ecfdf5;
  --das-ink: #047857;
  --das-border: #6ee7b7;
  --ease: cubic-bezier(0.22, 1, 0.36, 1);

  position: fixed;
  z-index: 2147483645;
  inset: 0;
  pointer-events: none;
  font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
}

@media (prefers-color-scheme: dark) {
  :host {
    --bg: #131822;
    --border: #2e384b;
    --text: #f4f6fa;
    --muted: #b4bfd0;
    --accent: #2563eb;
    --accent-hover: #1d4ed8;
    --btn-bg: #1f2737;
    --btn-hover: #2a3448;
    --ok-bg: #064e3b;
    --ok-border: #34d399;
    --ok-ink: #6ee7b7;
    --der-bg: #172554;
    --der-ink: #93c5fd;
    --der-border: #3b82f6;
    --die-bg: #4c0519;
    --die-ink: #fda4af;
    --die-border: #f43f5e;
    --das-bg: #064e3b;
    --das-ink: #6ee7b7;
    --das-border: #10b981;
  }
}

*, *::before, *::after {
  box-sizing: border-box;
}

.dc-sel-pill {
  position: fixed;
  pointer-events: auto;
  appearance: none;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 5px 10px;
  border-radius: 999px;
  border: 1px solid var(--accent);
  background: var(--accent);
  color: var(--accent-ink);
  font: inherit;
  font-size: 13px;
  font-weight: 700;
  box-shadow: 0 8px 20px rgba(0, 0, 0, 0.25);
  cursor: pointer;
  transition: background-color 140ms var(--ease);
}

.dc-sel-pill:hover {
  background: var(--accent-hover);
}

.dc-reader-card {
  position: fixed;
  right: 20px;
  bottom: 20px;
  pointer-events: auto;
  width: min(330px, calc(100vw - 40px));
  background: var(--bg);
  color: var(--text);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 14px;
  box-shadow: 0 18px 44px rgba(0, 0, 0, 0.35);
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.dc-reader-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
}

.dc-reader-title {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 6px;
  font-size: 18px;
  font-weight: 700;
}

.dc-art {
  font-size: 13px;
  font-weight: 700;
  padding: 2px 6px;
  border-radius: 6px;
  border: 1px solid var(--border);
}

.dc-art-der { background: var(--der-bg); color: var(--der-ink); border-color: var(--der-border); }
.dc-art-die { background: var(--die-bg); color: var(--die-ink); border-color: var(--die-border); }
.dc-art-das { background: var(--das-bg); color: var(--das-ink); border-color: var(--das-border); }

.dc-reader-meaning {
  font-size: 14px;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.dc-reader-vi {
  font-weight: 600;
  color: var(--muted);
}

.dc-reader-note {
  margin: 0;
  font-size: 13px;
  color: var(--muted);
}

.dc-reader-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.dc-btn {
  appearance: none;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 34px;
  padding: 5px 10px;
  border-radius: 8px;
  border: 1px solid var(--border);
  background: var(--btn-bg);
  color: var(--text);
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  flex-shrink: 0;
  transition: background-color 140ms var(--ease);
}

.dc-btn:hover:not(:disabled) {
  background: var(--btn-hover);
}

.dc-btn:focus-visible,
.dc-sel-pill:focus-visible,
.dc-close:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.dc-btn-primary {
  background: var(--accent);
  border-color: var(--accent);
  color: var(--accent-ink);
}

.dc-btn-primary:hover:not(:disabled) {
  background: var(--accent-hover);
}

.dc-btn-saved {
  background: var(--ok-bg);
  border-color: var(--ok-border);
  color: var(--ok-ink);
}

.dc-close {
  appearance: none;
  border: 0;
  background: transparent;
  color: var(--muted);
  cursor: pointer;
  width: 28px;
  height: 28px;
  border-radius: 6px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.dc-close:hover {
  background: var(--btn-hover);
  color: var(--text);
}

@media (prefers-reduced-motion: reduce) {
  .dc-sel-pill,
  .dc-btn {
    transition: none;
  }
}
`;

function createSvg(doc: Document, paths: string[]): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = doc.createElementNS(ns, "svg");
  svg.setAttribute("width", "14");
  svg.setAttribute("height", "14");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  for (const d of paths) {
    const p = doc.createElementNS(ns, "path");
    p.setAttribute("d", d);
    svg.appendChild(p);
  }
  return svg;
}

export interface WebReaderDeps {
  doc: Document;
  win: Window;
  initialSettings: ExtensionSettings;
  sendMessage: (msg: BackgroundRequest) => Promise<BackgroundResponse>;
  playAudioBase64?: (audioBase64: string, mimeType: string) => Promise<void>;
}

export class WebReaderController {
  private readonly deps: WebReaderDeps;
  private settings: ExtensionSettings;
  private hostEl: HTMLDivElement | null = null;
  private wordlist: HabitWordlistEntry[] = [];
  private injectedSpans: HTMLSpanElement[] = [];
  private destroyed = false;
  private currentCard: WordLookupResponse | null = null;
  private selectionPill: {
    text: string;
    sentence: string;
    x: number;
    y: number;
  } | null = null;

  private readonly onClick = (e: MouseEvent) => {
    if (!e.altKey || e.ctrlKey || e.metaKey) return;
    const target = e.target as Element | null;
    if (isForbiddenElement(target)) return;
    const word = extractWordAtPoint(this.deps.doc, e.clientX, e.clientY);
    if (word.length < 2) return;
    e.preventDefault();
    const sentence = target?.textContent?.trim().slice(0, 180) ?? "";
    void this.inspectWord(word, sentence);
  };

  private readonly onMouseUp = (e: MouseEvent) => {
    if (
      this.hostEl &&
      (e.target === this.hostEl || e.composedPath?.().includes(this.hostEl))
    ) {
      return;
    }
    const sel = this.deps.win.getSelection?.();
    const text = sel?.toString().trim() ?? "";
    if (
      !text ||
      text.length < 2 ||
      text.length > 48 ||
      text.split(/\s+/).length > 3
    ) {
      if (this.selectionPill) {
        this.selectionPill = null;
        this.renderHost();
      }
      return;
    }
    const anchorEl =
      sel?.anchorNode?.nodeType === Node.ELEMENT_NODE
        ? (sel.anchorNode as Element)
        : (sel?.anchorNode?.parentElement ?? null);
    if (isForbiddenElement(anchorEl)) return;

    const range = sel && sel.rangeCount > 0 ? sel.getRangeAt(0) : null;
    const rect = range?.getBoundingClientRect();
    this.selectionPill = {
      text,
      sentence: anchorEl?.textContent?.trim().slice(0, 180) ?? "",
      x: Math.min(
        Math.max(16, rect?.left ?? 20),
        Math.max(16, this.deps.win.innerWidth - 96),
      ),
      y: Math.max(12, (rect?.top ?? 40) - 38),
    };
    this.renderHost();
  };

  private readonly onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape" && (this.currentCard || this.selectionPill)) {
      this.currentCard = null;
      this.selectionPill = null;
      this.renderHost();
    }
  };

  constructor(deps: WebReaderDeps) {
    this.deps = deps;
    this.settings = { ...deps.initialSettings };
  }

  async start(): Promise<void> {
    this.ensureInlineStyleTag();
    this.deps.doc.addEventListener("click", this.onClick);
    this.deps.doc.addEventListener("mouseup", this.onMouseUp);
    this.deps.doc.addEventListener("keydown", this.onKeyDown);

    if (this.settings.readingImmersionEnabled) {
      await this.loadAndHighlight();
    }
  }

  applySettings(next: ExtensionSettings): void {
    const prevImmersion = this.settings.readingImmersionEnabled;
    this.settings = { ...next };
    if (prevImmersion && !next.readingImmersionEnabled) {
      this.clearInlineHighlights();
    } else if (!prevImmersion && next.readingImmersionEnabled) {
      void this.loadAndHighlight();
    }
  }

  destroy(): void {
    this.destroyed = true;
    this.deps.doc.removeEventListener("click", this.onClick);
    this.deps.doc.removeEventListener("mouseup", this.onMouseUp);
    this.deps.doc.removeEventListener("keydown", this.onKeyDown);
    this.clearInlineHighlights();
    this.hostEl?.remove();
    this.hostEl = null;
  }

  private ensureInlineStyleTag(): void {
    if (this.deps.doc.getElementById(READER_STYLE_ID)) return;
    const style = this.deps.doc.createElement("style");
    style.id = READER_STYLE_ID;
    style.textContent = `.dc-inline-word{text-decoration:underline dotted rgba(37,99,235,0.75);text-underline-offset:3px;cursor:pointer;border-radius:3px;}.dc-inline-word:hover,.dc-inline-word:focus-visible{background:rgba(37,99,235,0.12);outline:none;}`;
    this.deps.doc.head?.appendChild(style);
  }

  private async loadAndHighlight(): Promise<void> {
    let words: HabitWordlistEntry[] = [];
    try {
      const res = await this.deps.sendMessage({
        type: "FETCH_WORDLIST",
        backendUrl: this.settings.backendUrl,
        limit: 40,
      });
      if (res.ok) {
        const data = res.data as HabitWordlistResponse;
        if (Array.isArray(data.words) && data.words.length > 0) {
          words = data.words;
        }
      }
    } catch {
      // Fallback below
    }
    if (this.destroyed) return;
    this.wordlist = words.length > 0 ? words : getOfflineWordlist();
    this.applyInlineHighlights();
  }

  private applyInlineHighlights(): void {
    this.clearInlineHighlights();
    if (!this.deps.doc.body || this.wordlist.length === 0) return;

    const termMap = new Map<string, HabitWordlistEntry>();
    for (const entry of this.wordlist) {
      if (entry.en && entry.en.length >= 3) {
        termMap.set(entry.en.toLowerCase(), entry);
      }
      if (entry.lemma && entry.lemma.length >= 3) {
        termMap.set(entry.lemma.toLowerCase(), entry);
      }
    }
    const keys = Array.from(termMap.keys()).sort((a, b) => b.length - a.length);
    if (keys.length === 0) return;

    const matcher = new RegExp(
      `\\b(${keys.map(escapeRegex).join("|")})\\b`,
      "gi",
    );
    const usedLemmas = new Set<string>();
    const walker = this.deps.doc.createTreeWalker(
      this.deps.doc.body,
      NodeFilter.SHOW_TEXT,
    );

    const targets: Array<{
      node: Text;
      matches: Array<{
        start: number;
        length: number;
        entry: HabitWordlistEntry;
      }>;
    }> = [];
    let totalCount = 0;

    let current: Node | null;
    while (
      (current = walker.nextNode()) !== null &&
      totalCount < MAX_INLINE_HIGHLIGHTS
    ) {
      const textNode = current as Text;
      const parent = textNode.parentElement;
      if (
        !parent ||
        isForbiddenElement(parent) ||
        !isInsideAllowedContainer(parent)
      ) {
        continue;
      }
      const value = textNode.nodeValue ?? "";
      if (value.trim().length < 3) continue;

      matcher.lastIndex = 0;
      const nodeMatches: Array<{
        start: number;
        length: number;
        entry: HabitWordlistEntry;
      }> = [];
      let match: RegExpExecArray | null;
      while (
        totalCount < MAX_INLINE_HIGHLIGHTS &&
        (match = matcher.exec(value)) !== null
      ) {
        const entry = termMap.get(match[1].toLowerCase());
        if (!entry || usedLemmas.has(entry.lemma)) continue;
        usedLemmas.add(entry.lemma);
        nodeMatches.push({
          start: match.index,
          length: match[1].length,
          entry,
        });
        totalCount += 1;
      }
      if (nodeMatches.length > 0) {
        targets.push({ node: textNode, matches: nodeMatches });
      }
    }

    for (const t of targets) {
      const parent = t.node.parentNode;
      if (!parent) continue;
      const text = t.node.nodeValue ?? "";
      const frag = this.deps.doc.createDocumentFragment();
      let cursor = 0;

      for (const m of t.matches) {
        if (m.start > cursor) {
          frag.appendChild(
            this.deps.doc.createTextNode(text.slice(cursor, m.start)),
          );
        }
        const matched = text.slice(m.start, m.start + m.length);
        const span = this.deps.doc.createElement("span");
        span.className = "dc-inline-word";
        span.setAttribute("data-dc-lemma", m.entry.lemma);
        span.setAttribute("role", "button");
        span.setAttribute("tabindex", "0");
        span.title = `${m.entry.article ? `${m.entry.article} ` : ""}${m.entry.lemma} — ${m.entry.en}`;
        span.textContent = matched;

        const openEntry = (ev: Event) => {
          ev.stopPropagation();
          this.showWordEntry(m.entry);
        };
        span.addEventListener("click", openEntry);
        span.addEventListener("keydown", (ev: KeyboardEvent) => {
          if (ev.key === "Enter" || ev.key === " ") {
            ev.preventDefault();
            openEntry(ev);
          }
        });
        frag.appendChild(span);
        this.injectedSpans.push(span);
        cursor = m.start + m.length;
      }

      if (cursor < text.length) {
        frag.appendChild(this.deps.doc.createTextNode(text.slice(cursor)));
      }
      parent.replaceChild(frag, t.node);
    }
  }

  private clearInlineHighlights(): void {
    for (const span of this.injectedSpans) {
      const parent = span.parentNode;
      if (!parent) continue;
      const textNode = this.deps.doc.createTextNode(span.textContent ?? "");
      parent.replaceChild(textNode, span);
      parent.normalize();
    }
    this.injectedSpans = [];
  }

  private showWordEntry(entry: HabitWordlistEntry): void {
    this.selectionPill = null;
    this.currentCard = {
      word: entry.lemma,
      lemma: entry.lemma,
      pos: entry.article ? "noun" : "",
      article: entry.article,
      plural: entry.plural,
      en: entry.en,
      vi: entry.vi,
      note_en: entry.example_de,
      note_vi: entry.example_vi ?? "",
      source: "wordlist",
    };
    this.renderHost();
  }

  async inspectWord(word: string, sentence = ""): Promise<void> {
    const trimmed = word.trim();
    if (!trimmed) return;
    this.selectionPill = null;
    let resolved: WordLookupResponse | null = null;
    try {
      const res = await this.deps.sendMessage({
        type: "LOOKUP_WORD",
        backendUrl: this.settings.backendUrl,
        word: trimmed,
        sentence_de: sentence,
      });
      if (res.ok) {
        resolved = res.data as WordLookupResponse;
      }
    } catch {
      // Fallback below
    }
    if (this.destroyed) return;
    if (!resolved || (!resolved.en && !resolved.vi)) {
      resolved = lookupOfflineWord(trimmed) ?? {
        word: trimmed,
        lemma: trimmed,
        pos: "",
        article: "",
        plural: "",
        en: "",
        vi: "",
        note_en: "No offline dictionary entry found.",
        note_vi: "",
        source: "none",
      };
    }
    this.currentCard = resolved;
    this.renderHost();
  }

  private ensureHost(): ShadowRoot {
    if (!this.hostEl) {
      const host = this.deps.doc.createElement("div");
      host.setAttribute("data-dc-reader", "true");
      host.attachShadow({ mode: "open" });
      this.deps.doc.documentElement.appendChild(host);
      this.hostEl = host;
    }
    return this.hostEl.shadowRoot!;
  }

  private renderHost(): void {
    if (!this.currentCard && !this.selectionPill) {
      this.hostEl?.remove();
      this.hostEl = null;
      return;
    }

    const root = this.ensureHost();
    root.innerHTML = "";
    const style = this.deps.doc.createElement("style");
    style.textContent = READER_STYLES;
    root.appendChild(style);

    if (this.selectionPill) {
      const pill = this.deps.doc.createElement("button");
      pill.type = "button";
      pill.className = "dc-sel-pill";
      pill.style.left = `${this.selectionPill.x}px`;
      pill.style.top = `${this.selectionPill.y}px`;
      pill.appendChild(
        createSvg(this.deps.doc, [
          "M11 5 6 9H2v6h4l5 4V5z",
          "M15.54 8.46a5 5 0 0 1 0 7.07",
        ]),
      );
      const label = this.deps.doc.createElement("span");
      label.textContent = "DE";
      pill.appendChild(label);
      const { text, sentence } = this.selectionPill;
      pill.addEventListener("mousedown", (e) => {
        e.preventDefault();
        e.stopPropagation();
      });
      pill.addEventListener("click", (e) => {
        e.stopPropagation();
        void this.inspectWord(text, sentence);
      });
      root.appendChild(pill);
    }

    if (!this.currentCard) return;
    const entry = this.currentCard;
    const speakPhrase = [entry.article, entry.lemma || entry.word]
      .filter(Boolean)
      .join(" ");

    const card = this.deps.doc.createElement("div");
    card.className = "dc-reader-card";
    card.setAttribute("role", "dialog");
    card.setAttribute("aria-label", `German helper for ${entry.lemma}`);

    const head = this.deps.doc.createElement("div");
    head.className = "dc-reader-head";

    const title = this.deps.doc.createElement("div");
    title.className = "dc-reader-title";
    if (entry.article) {
      const art = this.deps.doc.createElement("span");
      art.className = `dc-art dc-art-${entry.article}`;
      art.textContent = entry.article;
      title.appendChild(art);
    }
    const lemma = this.deps.doc.createElement("span");
    lemma.textContent = entry.lemma || entry.word;
    title.appendChild(lemma);
    head.appendChild(title);

    const closeBtn = this.deps.doc.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "dc-close";
    closeBtn.setAttribute("aria-label", "Close German helper");
    closeBtn.appendChild(
      createSvg(this.deps.doc, ["M18 6 6 18", "m6 6 12 12"]),
    );
    closeBtn.addEventListener("click", () => {
      this.currentCard = null;
      this.renderHost();
    });
    head.appendChild(closeBtn);
    card.appendChild(head);

    if (entry.en || entry.vi) {
      const meaning = this.deps.doc.createElement("div");
      meaning.className = "dc-reader-meaning";
      if (entry.en) {
        const en = this.deps.doc.createElement("div");
        en.textContent = entry.en;
        meaning.appendChild(en);
      }
      if (entry.vi) {
        const vi = this.deps.doc.createElement("div");
        vi.className = "dc-reader-vi";
        vi.textContent = entry.vi;
        meaning.appendChild(vi);
      }
      card.appendChild(meaning);
    }

    if (entry.note_en) {
      const note = this.deps.doc.createElement("p");
      note.className = "dc-reader-note";
      note.textContent = entry.note_en;
      card.appendChild(note);
    }

    const actions = this.deps.doc.createElement("div");
    actions.className = "dc-reader-actions";

    const listenBtn = this.deps.doc.createElement("button");
    listenBtn.type = "button";
    listenBtn.className = "dc-btn dc-reader-listen";
    listenBtn.appendChild(
      createSvg(this.deps.doc, [
        "M11 5 6 9H2v6h4l5 4V5z",
        "M15.54 8.46a5 5 0 0 1 0 7.07",
      ]),
    );
    const lSpan = this.deps.doc.createElement("span");
    lSpan.textContent = "Listen";
    listenBtn.appendChild(lSpan);
    listenBtn.addEventListener("click", () => {
      void speakGermanWithFallback(speakPhrase, 1.0, {
        sendMessage: this.deps.sendMessage,
        backendUrl: this.settings.backendUrl,
        playAudioBase64: this.deps.playAudioBase64,
      });
    });

    const slowBtn = this.deps.doc.createElement("button");
    slowBtn.type = "button";
    slowBtn.className = "dc-btn";
    slowBtn.textContent = "Slow 0.8x";
    slowBtn.addEventListener("click", () => {
      void speakGermanWithFallback(speakPhrase, 0.8, {
        sendMessage: this.deps.sendMessage,
        backendUrl: this.settings.backendUrl,
        playAudioBase64: this.deps.playAudioBase64,
      });
    });

    const saveBtn = this.deps.doc.createElement("button");
    saveBtn.type = "button";
    saveBtn.className = "dc-btn dc-btn-primary dc-reader-save";
    saveBtn.textContent = "Save to Deck";
    saveBtn.addEventListener("click", () => {
      saveBtn.disabled = true;
      saveBtn.textContent = "Saving...";
      void this.deps
        .sendMessage({
          type: "SAVE_VOCAB",
          backendUrl: this.settings.backendUrl,
          payload: {
            lemma: entry.lemma || entry.word,
            article: entry.article,
            plural: entry.plural,
            en: entry.en,
            vi: entry.vi,
            example_de: entry.note_en,
            example_vi: entry.note_vi,
          },
        })
        .then((res) => {
          if (res.ok) {
            saveBtn.className = "dc-btn dc-btn-saved dc-reader-save";
            saveBtn.textContent = "Saved";
          } else {
            saveBtn.disabled = false;
            saveBtn.textContent = "Retry Save";
          }
        })
        .catch(() => {
          saveBtn.disabled = false;
          saveBtn.textContent = "Retry Save";
        });
    });

    actions.appendChild(listenBtn);
    actions.appendChild(slowBtn);
    actions.appendChild(saveBtn);
    card.appendChild(actions);
    root.appendChild(card);
  }
}
