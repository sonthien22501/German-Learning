import {
  DEFAULT_SETTINGS,
  type AnnotatedToken,
  type EnrichedCue,
  type ExtensionSettings,
  type GrammarRole,
} from "../types";

export interface SubtitleOverlayCallbacks {
  onTokenInspect: (token: AnnotatedToken, cue: EnrichedCue) => void;
  onInspectorClose: () => void;
  onSpeak: (text: string) => Promise<void>;
  onSaveVocab: (
    token: AnnotatedToken,
    cue: EnrichedCue,
  ) => Promise<{ already_saved: boolean }>;
  onToggleEnabled: () => void;
}

const OVERLAY_STYLES = `
:host {
  --dc-bg-rgb: 12, 16, 24;
  --dc-opacity: 0.88;
  --dc-surface: #171c26;
  --dc-border: rgba(255, 255, 255, 0.14);
  --dc-text: #f4f6fa;
  --dc-muted: #c7d0df;
  --dc-en: #cbd5e1;
  --dc-vi: #fde68a;
  --dc-accent: #3b82f6;
  --dc-accent-hover: #2563eb;
  --dc-accent-ink: #ffffff;

  --dc-der-ink: #93c5fd;
  --dc-der-bg: #172554;
  --dc-der-border: #3b82f6;

  --dc-die-ink: #fda4af;
  --dc-die-bg: #4c0519;
  --dc-die-border: #f43f5e;

  --dc-das-ink: #6ee7b7;
  --dc-das-bg: #064e3b;
  --dc-das-border: #10b981;

  --dc-role-modal-ink: #fcd34d;
  --dc-role-subord-ink: #c4b5fd;
  --dc-role-sep-ink: #5eead4;
  --dc-role-case-ink: #93c5fd;

  --dc-ok-ink: #6ee7b7;
  --dc-ok-bg: #064e3b;
  --dc-warn-ink: #fcd34d;
  --dc-warn-bg: #451a03;

  --dc-font-de: 1.1875rem;
  --dc-font-sub: 0.9375rem;
  --dc-font-sm: 0.8125rem;
  --dc-ease: cubic-bezier(0.22, 1, 0.36, 1);

  position: absolute;
  inset: 0;
  z-index: 60;
  pointer-events: none;
  font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  font-variant-numeric: tabular-nums;
}

:host([data-size="sm"]) {
  --dc-font-de: 1rem;
  --dc-font-sub: 0.8125rem;
  --dc-font-sm: 0.8125rem;
}

:host([data-size="lg"]) {
  --dc-font-de: 1.4375rem;
  --dc-font-sub: 1.0625rem;
  --dc-font-sm: 0.875rem;
}

*, *::before, *::after {
  box-sizing: border-box;
}

.dc-stage {
  position: absolute;
  left: 50%;
  bottom: 68px;
  transform: translateX(-50%);
  width: min(92%, 940px);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  pointer-events: none;
}

.dc-card {
  pointer-events: auto;
  max-width: 100%;
  padding: 10px 16px;
  border-radius: 12px;
  background: rgba(var(--dc-bg-rgb), var(--dc-opacity));
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  border: 1px solid var(--dc-border);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.45);
  color: var(--dc-text);
  text-align: center;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.dc-line-de {
  font-size: var(--dc-font-de);
  line-height: 1.45;
  font-weight: 600;
  color: var(--dc-text);
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  align-items: baseline;
  gap: 2px 5px;
}

.dc-line-vi {
  font-size: var(--dc-font-sub);
  line-height: 1.35;
  color: var(--dc-vi);
  font-weight: 500;
}

.dc-line-en {
  font-size: var(--dc-font-sub);
  line-height: 1.35;
  color: var(--dc-en);
  font-weight: 400;
}

.dc-token {
  display: inline-flex;
  align-items: baseline;
  gap: 3px;
  padding: 0 2px;
  border-radius: 5px;
  color: inherit;
  font: inherit;
}

.dc-token-noun {
  appearance: none;
  border: 1px solid transparent;
  background: transparent;
  cursor: pointer;
  padding: 1px 5px;
  border-radius: 6px;
  transition: transform 160ms var(--dc-ease), background-color 160ms var(--dc-ease), border-color 160ms var(--dc-ease);
}

.dc-token-noun:hover,
.dc-token-noun:focus-visible {
  transform: translateY(-1px);
  outline: 2px solid var(--dc-accent);
  outline-offset: 2px;
}

.dc-art-der {
  color: var(--dc-der-ink);
  background: var(--dc-der-bg);
  border-color: var(--dc-der-border);
}

.dc-art-die {
  color: var(--dc-die-ink);
  background: var(--dc-die-bg);
  border-color: var(--dc-die-border);
}

.dc-art-das {
  color: var(--dc-das-ink);
  background: var(--dc-das-bg);
  border-color: var(--dc-das-border);
}

.dc-article-badge {
  font-size: 0.72em;
  font-weight: 700;
  opacity: 0.95;
  letter-spacing: 0.01em;
}

.dc-role-modal {
  text-decoration: underline;
  text-decoration-color: var(--dc-role-modal-ink);
  text-decoration-thickness: 2px;
  text-underline-offset: 4px;
}

.dc-role-subord {
  text-decoration: underline;
  text-decoration-style: dotted;
  text-decoration-color: var(--dc-role-subord-ink);
  text-decoration-thickness: 2px;
  text-underline-offset: 4px;
}

.dc-role-sep {
  text-decoration: underline;
  text-decoration-style: dashed;
  text-decoration-color: var(--dc-role-sep-ink);
  text-decoration-thickness: 2px;
  text-underline-offset: 4px;
}

.dc-role-case {
  color: var(--dc-role-case-ink);
  text-decoration: underline;
  text-decoration-color: var(--dc-role-case-ink);
  text-decoration-thickness: 1.5px;
  text-underline-offset: 4px;
}

.dc-offline-pill {
  pointer-events: auto;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px;
  border-radius: 999px;
  background: var(--dc-warn-bg);
  color: var(--dc-warn-ink);
  border: 1px solid rgba(252, 211, 77, 0.35);
  font-size: var(--dc-font-sm);
  font-weight: 600;
}

.dc-popover {
  pointer-events: auto;
  width: min(340px, 100%);
  background: var(--dc-surface);
  color: var(--dc-text);
  border: 1px solid var(--dc-border);
  border-radius: 12px;
  padding: 12px 14px;
  box-shadow: 0 18px 40px rgba(0, 0, 0, 0.6);
  display: flex;
  flex-direction: column;
  gap: 10px;
  text-align: left;
  transition: opacity 160ms var(--dc-ease), transform 160ms var(--dc-ease);
}

.dc-popover-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
}

.dc-popover-title {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 6px;
  font-size: var(--dc-font-de);
  font-weight: 700;
  line-height: 1.25;
}

.dc-popover-art {
  font-size: var(--dc-font-sm);
  font-weight: 700;
  padding: 2px 7px;
  border-radius: 6px;
  border: 1px solid var(--dc-border);
}

.dc-popover-meta {
  font-size: var(--dc-font-sm);
  color: var(--dc-muted);
  margin: 0;
}

.dc-popover-meanings {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: var(--dc-font-sub);
  border-top: 1px solid var(--dc-border);
  padding-top: 8px;
}

.dc-meaning-vi {
  color: var(--dc-vi);
  font-weight: 500;
}

.dc-meaning-en {
  color: var(--dc-en);
}

.dc-popover-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.dc-btn {
  appearance: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 36px;
  padding: 6px 12px;
  border-radius: 8px;
  border: 1px solid var(--dc-border);
  background: rgba(255, 255, 255, 0.08);
  color: var(--dc-text);
  font: inherit;
  font-size: var(--dc-font-sm);
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 160ms var(--dc-ease), border-color 160ms var(--dc-ease), transform 160ms var(--dc-ease);
}

.dc-btn:hover {
  background: rgba(255, 255, 255, 0.14);
}

.dc-btn:focus-visible {
  outline: 2px solid var(--dc-accent);
  outline-offset: 2px;
}

.dc-btn:disabled {
  opacity: 0.7;
  cursor: default;
}

.dc-btn-primary {
  background: var(--dc-accent);
  border-color: var(--dc-accent);
  color: var(--dc-accent-ink);
}

.dc-btn-primary:hover:not(:disabled) {
  background: var(--dc-accent-hover);
}

.dc-btn-saved {
  background: var(--dc-ok-bg);
  border-color: var(--dc-das-border);
  color: var(--dc-ok-ink);
}

.dc-btn-close {
  appearance: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border-radius: 6px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--dc-muted);
  cursor: pointer;
  flex-shrink: 0;
}

.dc-btn-close:hover,
.dc-btn-close:focus-visible {
  background: rgba(255, 255, 255, 0.12);
  color: var(--dc-text);
  outline: 2px solid var(--dc-accent);
  outline-offset: 1px;
}

.dc-hidden {
  display: none;
}

@media (prefers-reduced-motion: reduce) {
  .dc-token-noun,
  .dc-popover,
  .dc-btn {
    transition: none;
  }
}
`;

function roleToClass(role: GrammarRole): string | null {
  switch (role) {
    case "modal_verb":
    case "modal":
      return "dc-role-modal";
    case "connector":
    case "subord":
      return "dc-role-subord";
    case "separable_prefix":
    case "sep":
      return "dc-role-sep";
    case "case_article":
    case "case":
      return "dc-role-case";
    default:
      return null;
  }
}

function articleClass(article: AnnotatedToken["article"]): string | null {
  if (article === "der" || article === "die" || article === "das") {
    return `dc-art-${article}`;
  }
  return null;
}

function createSvgIcon(paths: string[], viewBox = "0 0 24 24"): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("width", "15");
  svg.setAttribute("height", "15");
  svg.setAttribute("viewBox", viewBox);
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  for (const d of paths) {
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", d);
    svg.appendChild(path);
  }
  return svg;
}

export class SubtitleOverlay {
  private readonly host: HTMLDivElement;
  private readonly root: ShadowRoot;
  private readonly stage: HTMLDivElement;
  private readonly callbacks: SubtitleOverlayCallbacks;
  private settings: ExtensionSettings = { ...DEFAULT_SETTINGS };
  private offline = false;
  private currentCue: EnrichedCue | null = null;
  private inspected: { token: AnnotatedToken; cue: EnrichedCue } | null = null;
  private offlinePillEl: HTMLDivElement | null = null;
  private popoverEl: HTMLDivElement | null = null;
  private cardEl: HTMLDivElement | null = null;
  private readonly handleKeyDown: (e: KeyboardEvent) => void;

  constructor(hostParent: HTMLElement, callbacks: SubtitleOverlayCallbacks) {
    this.callbacks = callbacks;
    this.host = document.createElement("div");
    this.host.setAttribute("data-dc-overlay", "true");
    this.root = this.host.attachShadow({ mode: "open" });

    const style = document.createElement("style");
    style.textContent = OVERLAY_STYLES;
    this.root.appendChild(style);

    this.stage = document.createElement("div");
    this.stage.className = "dc-stage";
    this.root.appendChild(this.stage);

    hostParent.appendChild(this.host);
    this.applyHostTokens();

    this.handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && this.inspected) {
        this.closeInspector();
      }
    };
    document.addEventListener("keydown", this.handleKeyDown);
  }

  private applyHostTokens(): void {
    this.host.setAttribute("data-size", this.settings.fontSize);
    const clampedOpacity = Math.min(1, Math.max(0.35, this.settings.opacity));
    this.host.style.setProperty("--dc-opacity", String(clampedOpacity));
    this.stage.classList.toggle("dc-hidden", !this.settings.enabled);
  }

  updateSettings(settings: ExtensionSettings): void {
    this.settings = { ...settings };
    this.applyHostTokens();
    this.render();
  }

  setOffline(offline: boolean): void {
    this.offline = offline;
    this.renderOfflinePill();
  }

  renderCue(cue: EnrichedCue | null): void {
    this.currentCue = cue;
    this.render();
  }

  closeInspector(): void {
    if (!this.inspected && !this.popoverEl) return;
    this.inspected = null;
    if (this.popoverEl) {
      this.popoverEl.remove();
      this.popoverEl = null;
    }
    this.callbacks.onInspectorClose();
  }

  destroy(): void {
    document.removeEventListener("keydown", this.handleKeyDown);
    this.host.remove();
  }

  private renderOfflinePill(): void {
    if (this.offline) {
      if (!this.offlinePillEl) {
        const pill = document.createElement("div");
        pill.className = "dc-offline-pill";
        pill.setAttribute("role", "status");
        pill.appendChild(
          createSvgIcon([
            "M2 2l20 20",
            "M8.5 16.5a5 5 0 0 1 7 0",
            "M5 13a10 10 0 0 1 5.17-2.69",
            "M19 13a10 10 0 0 0-2.06-1.48",
          ]),
        );
        const label = document.createElement("span");
        label.textContent = "Local Brain offline";
        pill.appendChild(label);
        this.offlinePillEl = pill;
        this.stage.insertBefore(pill, this.stage.firstChild);
      }
    } else if (this.offlinePillEl) {
      this.offlinePillEl.remove();
      this.offlinePillEl = null;
    }
  }

  private render(): void {
    this.renderOfflinePill();

    if (this.cardEl) {
      this.cardEl.remove();
      this.cardEl = null;
    }

    const cue = this.currentCue;
    if (!cue || !this.settings.enabled) return;

    const hasDE = this.settings.showDE && Boolean(cue.text_de.trim());
    const hasVI = this.settings.showVI && Boolean(cue.text_vi.trim());
    const hasEN = this.settings.showEN && Boolean(cue.text_en.trim());
    if (!hasDE && !hasVI && !hasEN) return;

    const card = document.createElement("div");
    card.className = "dc-card";

    if (hasDE) {
      const deLine = document.createElement("div");
      deLine.className = "dc-line-de";
      this.appendGermanTokens(deLine, cue);
      card.appendChild(deLine);
    }

    if (hasVI) {
      const viLine = document.createElement("div");
      viLine.className = "dc-line-vi";
      viLine.textContent = cue.text_vi;
      card.appendChild(viLine);
    }

    if (hasEN) {
      const enLine = document.createElement("div");
      enLine.className = "dc-line-en";
      enLine.textContent = cue.text_en;
      card.appendChild(enLine);
    }

    this.cardEl = card;
    this.stage.appendChild(card);
  }

  private appendGermanTokens(container: HTMLElement, cue: EnrichedCue): void {
    const tokens = cue.tokens.length > 0 ? cue.tokens : null;
    if (!tokens) {
      const span = document.createElement("span");
      span.className = "dc-token";
      span.textContent = cue.text_de;
      container.appendChild(span);
      return;
    }

    for (const token of tokens) {
      const artCls = articleClass(token.article);
      const isInteractiveNoun = token.is_noun;

      if (isInteractiveNoun) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "dc-token dc-token-noun";
        if (artCls) btn.classList.add(artCls);

        const shouldShowBadge =
          Boolean(token.article) &&
          (this.settings.showAllArticles || token.omitted_article);
        if (shouldShowBadge && token.article) {
          const badge = document.createElement("span");
          badge.className = "dc-article-badge";
          badge.textContent = `[${token.article}]`;
          btn.appendChild(badge);
        }

        const word = document.createElement("span");
        word.textContent = token.text;
        btn.appendChild(word);

        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          this.openInspector(token, cue);
        });
        container.appendChild(btn);
      } else {
        const span = document.createElement("span");
        span.className = "dc-token";
        if (this.settings.showGrammarHighlights) {
          const rCls = roleToClass(token.grammar_role);
          if (rCls) span.classList.add(rCls);
        }
        span.textContent = token.text;
        container.appendChild(span);
      }
    }
  }

  private openInspector(token: AnnotatedToken, cue: EnrichedCue): void {
    this.inspected = { token, cue };
    this.callbacks.onTokenInspect(token, cue);

    if (this.popoverEl) {
      this.popoverEl.remove();
      this.popoverEl = null;
    }

    const pop = document.createElement("div");
    pop.className = "dc-popover";
    pop.setAttribute("role", "dialog");
    pop.setAttribute("aria-label", `Inspect ${token.lemma || token.text}`);
    pop.addEventListener("click", (e) => e.stopPropagation());

    const head = document.createElement("div");
    head.className = "dc-popover-head";

    const titleWrap = document.createElement("div");
    const title = document.createElement("div");
    title.className = "dc-popover-title";

    if (token.article) {
      const art = document.createElement("span");
      art.className = "dc-popover-art";
      const artCls = articleClass(token.article);
      if (artCls) art.classList.add(artCls);
      art.textContent = token.article;
      title.appendChild(art);
    }

    const lemmaEl = document.createElement("span");
    lemmaEl.textContent = token.lemma || token.text;
    title.appendChild(lemmaEl);
    titleWrap.appendChild(title);

    if (token.plural) {
      const pluralEl = document.createElement("p");
      pluralEl.className = "dc-popover-meta";
      pluralEl.textContent = `Plural: ${token.plural}`;
      titleWrap.appendChild(pluralEl);
    }

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "dc-btn-close";
    closeBtn.setAttribute("aria-label", "Close word inspector");
    closeBtn.appendChild(createSvgIcon(["M18 6 6 18", "m6 6 12 12"]));
    closeBtn.addEventListener("click", () => this.closeInspector());

    head.appendChild(titleWrap);
    head.appendChild(closeBtn);
    pop.appendChild(head);

    if (token.vi || token.en) {
      const meanings = document.createElement("div");
      meanings.className = "dc-popover-meanings";
      if (token.vi) {
        const vi = document.createElement("div");
        vi.className = "dc-meaning-vi";
        vi.textContent = token.vi;
        meanings.appendChild(vi);
      }
      if (token.en) {
        const en = document.createElement("div");
        en.className = "dc-meaning-en";
        en.textContent = token.en;
        meanings.appendChild(en);
      }
      pop.appendChild(meanings);
    }

    const actions = document.createElement("div");
    actions.className = "dc-popover-actions";

    const speakPhrase = [token.article, token.lemma || token.text]
      .filter(Boolean)
      .join(" ");
    const speakBtn = document.createElement("button");
    speakBtn.type = "button";
    speakBtn.className = "dc-btn dc-btn-speak";
    speakBtn.appendChild(
      createSvgIcon(["M11 5 6 9H2v6h4l5 4V5z", "M15.54 8.46a5 5 0 0 1 0 7.07"]),
    );
    const speakLabel = document.createElement("span");
    speakLabel.textContent = "Listen";
    speakBtn.appendChild(speakLabel);
    speakBtn.addEventListener("click", () => {
      void this.callbacks.onSpeak(speakPhrase);
    });

    const saveBtn = document.createElement("button");
    saveBtn.type = "button";
    saveBtn.className = "dc-btn dc-btn-primary dc-btn-save";
    saveBtn.textContent = "Save word";
    saveBtn.addEventListener("click", () => {
      saveBtn.disabled = true;
      saveBtn.textContent = "Saving...";
      void this.callbacks
        .onSaveVocab(token, cue)
        .then(() => {
          saveBtn.className = "dc-btn dc-btn-saved dc-btn-save";
          saveBtn.textContent = "Saved ✓";
        })
        .catch(() => {
          saveBtn.disabled = false;
          saveBtn.textContent = "Retry save";
        });
    });

    actions.appendChild(speakBtn);
    actions.appendChild(saveBtn);
    pop.appendChild(actions);

    this.popoverEl = pop;
    if (this.cardEl) {
      this.stage.insertBefore(pop, this.cardEl);
    } else {
      this.stage.appendChild(pop);
    }
  }
}
