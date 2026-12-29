import {
  DEFAULT_SETTINGS,
  type AnnotatedToken,
  type EnrichedCue,
  type ExtensionSettings,
  type GrammarRole,
  type HabitQuizCard,
  type SubtitlePlacement,
  type WordLookupResponse,
} from "../types";

export interface SubtitleOverlayCallbacks {
  onTokenInspect: (token: AnnotatedToken, cue: EnrichedCue) => void;
  onInspectorClose: () => void;
  onSpeak: (text: string, rate?: number) => Promise<void>;
  onLookupWord?: (
    token: AnnotatedToken,
    cue: EnrichedCue,
  ) => Promise<WordLookupResponse | null>;
  onSaveVocab: (
    token: AnnotatedToken,
    cue: EnrichedCue,
  ) => Promise<{ already_saved: boolean }>;
  onToggleEnabled: () => void;
  onChangePlacement?: (placement: SubtitlePlacement) => void;
  onToggleAllArticles?: () => void;
  onReplayCue?: () => void;
  onStepFontSize?: (delta: -1 | 1) => void;
  onSaveStudyCard?: (
    card: HabitQuizCard,
  ) => Promise<{ already_saved: boolean }>;
  onNextStudyCard?: () => void;
}

const WORD_TOKEN_RE = /[A-Za-zÄÖÜäöüß]/;
const PUNCT_TOKEN_RE = /^[.,!?;:)\]]+$/;

const PLACEMENT_OPTIONS: Array<{ value: SubtitlePlacement; label: string }> = [
  { value: "below", label: "Below" },
  { value: "side", label: "Side" },
  { value: "overlay", label: "Video" },
];

const OVERLAY_STYLES = `
:host,
:host([data-theme="dark"]) {
  --dc-bg-rgb: 12, 16, 24;
  --dc-opacity: 0.88;
  --dc-surface: #181b22;
  --dc-dock-bg: #181b22;
  --dc-border: rgba(255, 255, 255, 0.14);
  --dc-text: #f4f6fa;
  --dc-muted: #c7d0df;
  --dc-en: #cbd5e1;
  --dc-vi: #fde68a;
  --dc-accent: #2563eb;
  --dc-accent-hover: #1d4ed8;
  --dc-accent-ink: #ffffff;
  --dc-btn-bg: rgba(255, 255, 255, 0.08);
  --dc-btn-hover: rgba(255, 255, 255, 0.14);
  --dc-seg-bg: rgba(255, 255, 255, 0.06);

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
  --dc-warn-border: rgba(252, 211, 77, 0.35);

  --dc-font-de: 22px;
  --dc-font-sub: 17px;
  --dc-font-sm: 14px;
  --dc-cue-height-below: 144px;
  --dc-cue-height-side: 220px;
  --dc-ease: cubic-bezier(0.22, 1, 0.36, 1);

  position: absolute;
  inset: 0;
  z-index: 60;
  pointer-events: none;
  font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  font-variant-numeric: tabular-nums;
}

:host([data-theme="light"]) {
  --dc-surface: #ffffff;
  --dc-dock-bg: #ffffff;
  --dc-border: #e2e8f0;
  --dc-text: #0f172a;
  --dc-muted: #475569;
  --dc-en: #334155;
  --dc-vi: #92400e;
  --dc-accent: #2563eb;
  --dc-accent-hover: #1d4ed8;
  --dc-accent-ink: #ffffff;
  --dc-btn-bg: #f1f5f9;
  --dc-btn-hover: #e2e8f0;
  --dc-seg-bg: #f8fafc;

  --dc-der-ink: #1d4ed8;
  --dc-der-bg: #eff6ff;
  --dc-der-border: #93c5fd;

  --dc-die-ink: #be123c;
  --dc-die-bg: #fff1f2;
  --dc-die-border: #fda4af;

  --dc-das-ink: #047857;
  --dc-das-bg: #ecfdf5;
  --dc-das-border: #6ee7b7;

  --dc-role-modal-ink: #92400e;
  --dc-role-subord-ink: #6d28d9;
  --dc-role-sep-ink: #0f766e;
  --dc-role-case-ink: #1d4ed8;

  --dc-ok-ink: #047857;
  --dc-ok-bg: #ecfdf5;
  --dc-warn-ink: #92400e;
  --dc-warn-bg: #fef3c7;
  --dc-warn-border: #fcd34d;
}

:host([data-mode="below"]),
:host([data-mode="side"]) {
  position: relative;
  inset: auto;
  display: block;
  width: 100%;
  z-index: 20;
  pointer-events: auto;
}

:host([data-mode="below"]) {
  margin: 12px 0;
}

:host([data-mode="side"]) {
  margin: 0 0 16px 0;
}

:host([data-size="sm"]) {
  --dc-font-de: 18px;
  --dc-font-sub: 15px;
  --dc-font-sm: 13px;
  --dc-cue-height-below: 120px;
  --dc-cue-height-side: 185px;
}

:host([data-size="lg"]) {
  --dc-font-de: 26px;
  --dc-font-sub: 20px;
  --dc-font-sm: 15px;
  --dc-cue-height-below: 172px;
  --dc-cue-height-side: 260px;
}

:host([data-size="xl"]) {
  --dc-font-de: 30px;
  --dc-font-sub: 22px;
  --dc-font-sm: 16px;
  --dc-cue-height-below: 200px;
  --dc-cue-height-side: 300px;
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

:host([data-mode="below"]) .dc-stage,
:host([data-mode="side"]) .dc-stage {
  position: relative;
  left: auto;
  bottom: auto;
  transform: none;
  width: 100%;
  align-items: stretch;
  pointer-events: auto;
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

:host([data-mode="below"]) .dc-card,
:host([data-mode="side"]) .dc-card {
  width: 100%;
  background: var(--dc-dock-bg);
  backdrop-filter: none;
  -webkit-backdrop-filter: none;
  box-shadow: none;
}

:host([data-mode="below"]) .dc-card {
  min-height: 120px;
  padding: 14px 18px;
  gap: 10px;
}

:host([data-mode="side"]) .dc-card {
  min-height: 220px;
  padding: 16px 18px;
  gap: 12px;
}

.dc-dock-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--dc-border);
}

.dc-dock-left {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.dc-dock-brand {
  font-size: var(--dc-font-sm);
  font-weight: 700;
  color: var(--dc-muted);
  letter-spacing: 0.01em;
}

.dc-dock-controls {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.dc-seg {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  border-radius: 8px;
  background: var(--dc-seg-bg);
  border: 1px solid var(--dc-border);
}

.dc-seg-btn {
  appearance: none;
  min-height: 32px;
  padding: 4px 10px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--dc-muted);
  font: inherit;
  font-size: var(--dc-font-sm);
  font-weight: 600;
  white-space: nowrap;
  flex-shrink: 0;
  cursor: pointer;
  transition: background-color 160ms var(--dc-ease), color 160ms var(--dc-ease);
}

.dc-seg-btn:hover {
  color: var(--dc-text);
  background: var(--dc-btn-hover);
}

.dc-seg-btn[aria-pressed="true"] {
  background: var(--dc-accent);
  color: var(--dc-accent-ink);
}

.dc-seg-btn:focus-visible {
  outline: 2px solid var(--dc-accent);
  outline-offset: 2px;
}

.dc-seg-btn:disabled {
  opacity: 0.45;
  cursor: default;
}

.dc-cue-body {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

:host([data-mode="below"]) .dc-cue-body {
  height: var(--dc-cue-height-below);
  min-height: var(--dc-cue-height-below);
  max-height: var(--dc-cue-height-below);
  overflow-y: auto;
  scrollbar-width: thin;
  justify-content: flex-start;
  gap: 6px;
  text-align: center;
}

:host([data-mode="side"]) .dc-cue-body {
  height: var(--dc-cue-height-side);
  min-height: var(--dc-cue-height-side);
  max-height: var(--dc-cue-height-side);
  overflow-y: auto;
  scrollbar-width: thin;
  justify-content: flex-start;
  gap: 8px;
  text-align: left;
}

.dc-cue-stale {
  opacity: 0.68;
  transition: opacity 180ms var(--dc-ease);
}

.dc-empty-hint {
  margin: 0;
  font-size: var(--dc-font-sub);
  color: var(--dc-muted);
  font-weight: 400;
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
  gap: 4px 6px;
}

:host([data-mode="side"]) .dc-line-de {
  justify-content: flex-start;
}

.dc-line-vi {
  font-size: var(--dc-font-sub);
  line-height: 1.45;
  color: var(--dc-vi);
  font-weight: 500;
}

.dc-line-en {
  font-size: var(--dc-font-sub);
  line-height: 1.45;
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

.dc-token-punct {
  margin-left: -4px;
  padding: 0;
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

.dc-token-word {
  appearance: none;
  border: 0;
  background: transparent;
  cursor: pointer;
  padding: 1px 3px;
  border-radius: 5px;
  transition: background-color 160ms var(--dc-ease);
}

.dc-token-word:hover,
.dc-token-word:focus-visible {
  background: rgba(148, 163, 184, 0.16);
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
  padding: 3px 10px;
  border-radius: 999px;
  background: var(--dc-warn-bg);
  color: var(--dc-warn-ink);
  border: 1px solid var(--dc-warn-border);
  font-size: var(--dc-font-sm);
  font-weight: 600;
  white-space: nowrap;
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

:host([data-mode="below"]) .dc-popover,
:host([data-mode="side"]) .dc-popover {
  width: 100%;
  border: 0;
  border-top: 1px solid var(--dc-border);
  border-radius: 0;
  padding: 12px 0 2px;
  background: transparent;
  box-shadow: none;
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

.dc-popover-pos {
  font-size: var(--dc-font-sm);
  font-weight: 500;
  color: var(--dc-muted);
}

.dc-meaning-note {
  font-size: var(--dc-font-sm);
  color: var(--dc-muted);
  margin: 2px 0 0;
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
  background: var(--dc-btn-bg);
  color: var(--dc-text);
  font: inherit;
  font-size: var(--dc-font-sm);
  font-weight: 600;
  white-space: nowrap;
  flex-shrink: 0;
  cursor: pointer;
  transition: background-color 160ms var(--dc-ease), border-color 160ms var(--dc-ease), transform 160ms var(--dc-ease), color 160ms var(--dc-ease);
}

.dc-dock-btn {
  min-height: 32px;
  padding: 4px 10px;
}

.dc-dock-btn[aria-pressed="true"] {
  border-color: var(--dc-accent);
  color: var(--dc-accent-ink);
  background: var(--dc-accent);
}

.dc-btn:hover {
  background: var(--dc-btn-hover);
}

.dc-dock-btn[aria-pressed="true"]:hover {
  background: var(--dc-accent-hover);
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
  background: var(--dc-btn-hover);
  color: var(--dc-text);
  outline: 2px solid var(--dc-accent);
  outline-offset: 1px;
}

.dc-hidden {
  display: none;
}

.dc-study-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  text-align: left;
  width: 100%;
}

.dc-study-label {
  margin: 0;
  font-size: var(--dc-font-sm);
  font-weight: 600;
  color: var(--dc-muted);
}

.dc-study-word-row {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 8px;
}

.dc-study-lemma {
  font-size: var(--dc-font-de);
  font-weight: 700;
  color: var(--dc-text);
}

.dc-study-meanings {
  font-size: var(--dc-font-sub);
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: baseline;
}

.dc-study-example {
  margin: 0;
  font-size: var(--dc-font-sm);
  color: var(--dc-muted);
}

.dc-study-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.dc-study-quiz {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-top: 8px;
  border-top: 1px solid var(--dc-border);
}

.dc-study-options {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
}

.dc-study-option {
  appearance: none;
  min-height: 36px;
  padding: 6px 10px;
  border-radius: 8px;
  border: 1px solid var(--dc-border);
  background: var(--dc-btn-bg);
  color: var(--dc-text);
  font: inherit;
  font-size: var(--dc-font-sm);
  font-weight: 600;
  cursor: pointer;
  text-align: left;
  transition: background-color 160ms var(--dc-ease), border-color 160ms var(--dc-ease);
}

.dc-study-option:hover {
  background: var(--dc-btn-hover);
}

.dc-study-option:focus-visible {
  outline: 2px solid var(--dc-accent);
  outline-offset: 2px;
}

.dc-study-option.is-correct {
  background: var(--dc-ok-bg);
  border-color: var(--dc-das-border);
  color: var(--dc-ok-ink);
}

.dc-study-option.is-wrong {
  background: var(--dc-die-bg);
  border-color: var(--dc-die-border);
  color: var(--dc-die-ink);
}

.dc-study-feedback {
  margin: 0;
  font-size: var(--dc-font-sm);
  font-weight: 600;
}

.dc-study-feedback.is-correct {
  color: var(--dc-ok-ink);
}

.dc-study-feedback.is-wrong {
  color: var(--dc-die-ink);
}

@media (prefers-reduced-motion: reduce) {
  .dc-token-noun,
  .dc-token-word,
  .dc-popover,
  .dc-btn,
  .dc-seg-btn,
  .dc-study-option,
  .dc-cue-stale {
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
  private mode: SubtitlePlacement = "overlay";
  private theme: "dark" | "light" = "dark";
  private offline = false;
  private currentCue: EnrichedCue | null = null;
  private lastCue: EnrichedCue | null = null;
  private studyCard: HabitQuizCard | null = null;
  private studyQuizOpen = false;
  private studyFeedback: { ok: boolean; text: string; picked: string } | null =
    null;
  private studySaved = false;
  private inspected: { token: AnnotatedToken; cue: EnrichedCue } | null = null;
  private inspectSeq = 0;
  private offlinePillEl: HTMLDivElement | null = null;
  private dockLeftEl: HTMLDivElement | null = null;
  private popoverEl: HTMLDivElement | null = null;
  private cardEl: HTMLDivElement | null = null;
  private readonly handleKeyDown: (e: KeyboardEvent) => void;

  constructor(hostParent: HTMLElement, callbacks: SubtitleOverlayCallbacks) {
    this.callbacks = callbacks;
    this.host = document.createElement("div");
    this.host.setAttribute("data-dc-overlay", "true");
    this.host.setAttribute("data-mode", this.mode);
    this.host.setAttribute("data-theme", this.theme);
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

  private isDocked(): boolean {
    return this.mode === "below" || this.mode === "side";
  }

  private applyHostTokens(): void {
    this.host.setAttribute("data-size", this.settings.fontSize);
    this.host.setAttribute("data-mode", this.mode);
    this.host.setAttribute("data-theme", this.theme);
    const clampedOpacity = Math.min(1, Math.max(0.35, this.settings.opacity));
    this.host.style.setProperty("--dc-opacity", String(clampedOpacity));
    this.stage.classList.toggle("dc-hidden", !this.settings.enabled);
  }

  remount(
    parent: HTMLElement,
    mode: SubtitlePlacement,
    position: "prepend" | "append" = "append",
  ): void {
    this.mode = mode;
    if (position === "prepend") {
      parent.insertBefore(this.host, parent.firstChild);
    } else {
      parent.appendChild(this.host);
    }
    this.applyHostTokens();
    this.render();
  }

  setTheme(theme: "dark" | "light"): void {
    this.theme = theme;
    this.host.setAttribute("data-theme", theme);
  }

  clearHistory(): void {
    this.lastCue = null;
    if (this.isDocked() && !this.currentCue) {
      this.render();
    }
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

  setStudyMode(card: HabitQuizCard | null): void {
    this.studyCard = card;
    this.studyQuizOpen = false;
    this.studyFeedback = null;
    this.studySaved = false;
    this.render();
  }

  renderCue(cue: EnrichedCue | null): void {
    this.currentCue = cue;
    if (cue) {
      this.lastCue = cue;
      if (this.studyCard) {
        this.studyCard = null;
        this.studyQuizOpen = false;
        this.studyFeedback = null;
      }
    }
    this.render();
  }

  closeInspector(): void {
    this.inspectSeq += 1;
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
    if (!this.offline) {
      if (this.offlinePillEl) {
        this.offlinePillEl.remove();
        this.offlinePillEl = null;
      }
      return;
    }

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
    }

    if (this.isDocked() && this.dockLeftEl) {
      if (this.offlinePillEl.parentElement !== this.dockLeftEl) {
        this.dockLeftEl.appendChild(this.offlinePillEl);
      }
    } else if (this.offlinePillEl.parentElement !== this.stage) {
      this.stage.insertBefore(this.offlinePillEl, this.stage.firstChild);
    }
  }

  private renderDockHeader(): HTMLDivElement {
    const header = document.createElement("div");
    header.className = "dc-dock-header";

    const left = document.createElement("div");
    left.className = "dc-dock-left";
    const brand = document.createElement("span");
    brand.className = "dc-dock-brand";
    brand.textContent = "DeutschCompanion";
    left.appendChild(brand);
    this.dockLeftEl = left;

    const controls = document.createElement("div");
    controls.className = "dc-dock-controls";

    const seg = document.createElement("div");
    seg.className = "dc-seg";
    seg.setAttribute("role", "group");
    seg.setAttribute("aria-label", "Subtitle placement");

    for (const option of PLACEMENT_OPTIONS) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "dc-seg-btn";
      btn.setAttribute("data-placement", option.value);
      btn.setAttribute("aria-pressed", String(this.mode === option.value));
      btn.textContent = option.label;
      btn.addEventListener("click", () => {
        this.callbacks.onChangePlacement?.(option.value);
      });
      seg.appendChild(btn);
    }
    controls.appendChild(seg);

    const articlesBtn = document.createElement("button");
    articlesBtn.type = "button";
    articlesBtn.className = "dc-btn dc-dock-btn dc-btn-articles";
    articlesBtn.setAttribute(
      "aria-pressed",
      String(this.settings.showAllArticles),
    );
    articlesBtn.setAttribute("aria-label", "Toggle all noun articles");
    articlesBtn.title = "Toggle all articles (Alt+A)";
    articlesBtn.textContent = "[der/die/das]";
    articlesBtn.addEventListener("click", () => {
      this.callbacks.onToggleAllArticles?.();
    });
    controls.appendChild(articlesBtn);

    const fontGroup = document.createElement("div");
    fontGroup.className = "dc-seg";
    fontGroup.setAttribute("role", "group");
    fontGroup.setAttribute("aria-label", "Subtitle size");

    const decBtn = document.createElement("button");
    decBtn.type = "button";
    decBtn.className = "dc-seg-btn dc-btn-font-dec";
    decBtn.setAttribute("aria-label", "Decrease subtitle size");
    decBtn.title = "Decrease subtitle size";
    decBtn.disabled = this.settings.fontSize === "sm";
    decBtn.textContent = "A\u2212";
    decBtn.addEventListener("click", () => {
      this.callbacks.onStepFontSize?.(-1);
    });

    const incBtn = document.createElement("button");
    incBtn.type = "button";
    incBtn.className = "dc-seg-btn dc-btn-font-inc";
    incBtn.setAttribute("aria-label", "Increase subtitle size");
    incBtn.title = "Increase subtitle size";
    incBtn.disabled = this.settings.fontSize === "xl";
    incBtn.textContent = "A+";
    incBtn.addEventListener("click", () => {
      this.callbacks.onStepFontSize?.(1);
    });

    fontGroup.appendChild(decBtn);
    fontGroup.appendChild(incBtn);
    controls.appendChild(fontGroup);

    const replayBtn = document.createElement("button");
    replayBtn.type = "button";
    replayBtn.className = "dc-btn dc-dock-btn dc-btn-replay";
    replayBtn.setAttribute("aria-label", "Replay current line");
    replayBtn.title = "Replay current line (Alt+←)";
    replayBtn.appendChild(
      createSvgIcon(["M3 12a9 9 0 1 0 3-6.7L3 8", "M3 3v5h5"]),
    );
    const replayLabel = document.createElement("span");
    replayLabel.textContent = "Replay";
    replayBtn.appendChild(replayLabel);
    replayBtn.addEventListener("click", () => {
      this.callbacks.onReplayCue?.();
    });
    controls.appendChild(replayBtn);

    header.appendChild(left);
    header.appendChild(controls);
    return header;
  }

  private appendCueContent(container: HTMLElement, cue: EnrichedCue): boolean {
    const needsGemini =
      cue.translation_source === "needs_gemini" && !cue.text_de.trim();
    const translating =
      cue.translation_source === "pending" && !cue.text_de.trim();
    const hasDE = this.settings.showDE && Boolean(cue.text_de.trim());
    const hasVI = this.settings.showVI && Boolean(cue.text_vi.trim());
    const hasEN = this.settings.showEN && Boolean(cue.text_en.trim());
    if (!hasDE && !hasVI && !hasEN && !needsGemini && !translating) {
      return false;
    }

    if (needsGemini) {
      const hint = document.createElement("p");
      hint.className = "dc-empty-hint";
      hint.textContent =
        "German translation needs Gemini API key enabled in Local Brain";
      container.appendChild(hint);
    } else if (translating) {
      const hint = document.createElement("p");
      hint.className = "dc-empty-hint";
      hint.textContent = "Translating to German...";
      container.appendChild(hint);
    }

    if (hasDE) {
      const deLine = document.createElement("div");
      deLine.className = "dc-line-de";
      this.appendGermanTokens(deLine, cue);
      container.appendChild(deLine);
    }

    if (hasVI) {
      const viLine = document.createElement("div");
      viLine.className = "dc-line-vi";
      viLine.textContent = cue.text_vi;
      container.appendChild(viLine);
    }

    if (hasEN) {
      const enLine = document.createElement("div");
      enLine.className = "dc-line-en";
      enLine.textContent = cue.text_en;
      container.appendChild(enLine);
    }

    return true;
  }

  private attachPopover(): void {
    if (!this.inspected || !this.popoverEl) return;
    if (this.isDocked() && this.cardEl) {
      this.cardEl.appendChild(this.popoverEl);
    } else if (this.cardEl) {
      this.stage.insertBefore(this.popoverEl, this.cardEl);
    } else {
      this.stage.appendChild(this.popoverEl);
    }
  }

  private buildStudyModeElement(card: HabitQuizCard): HTMLDivElement {
    const wrap = document.createElement("div");
    wrap.className = "dc-study-card";

    const label = document.createElement("p");
    label.className = "dc-study-label";
    label.textContent = "No captions on this video — Daily German Micro-Card";
    wrap.appendChild(label);

    const isQuizActive = this.studyQuizOpen && card.options.length > 0;
    const isAnswered = Boolean(this.studyFeedback?.ok);
    const hideLemma =
      isQuizActive && !isAnswered && card.prompt_type === "chunk_mc";
    const hideArticle =
      isQuizActive &&
      !isAnswered &&
      (card.prompt_type === "article_mc" || card.prompt_type === "chunk_mc");
    const hideMeaning =
      isQuizActive &&
      !isAnswered &&
      (card.prompt_type === "meaning_mc" || !card.prompt_type);
    const hideExample =
      isQuizActive &&
      !isAnswered &&
      (card.prompt_type === "chunk_mc" || card.prompt_type === "article_mc");

    if (!hideLemma) {
      const wordRow = document.createElement("div");
      wordRow.className = "dc-study-word-row";
      if (card.article && !hideArticle) {
        const art = document.createElement("span");
        art.className = "dc-popover-art";
        const artCls = articleClass(card.article);
        if (artCls) art.classList.add(artCls);
        art.textContent = card.article;
        wordRow.appendChild(art);
      }
      const lemmaEl = document.createElement("span");
      lemmaEl.className = "dc-study-lemma";
      lemmaEl.textContent = card.lemma;
      wordRow.appendChild(lemmaEl);
      if (card.plural) {
        const pl = document.createElement("span");
        pl.className = "dc-popover-meta";
        pl.textContent = `(${card.plural})`;
        wordRow.appendChild(pl);
      }
      wrap.appendChild(wordRow);
    }

    if (!hideMeaning) {
      const meanings = document.createElement("div");
      meanings.className = "dc-study-meanings";
      if (card.en) {
        const en = document.createElement("span");
        en.className = "dc-meaning-en";
        en.textContent = card.en;
        meanings.appendChild(en);
      }
      if (card.vi) {
        const vi = document.createElement("span");
        vi.className = "dc-meaning-vi";
        vi.textContent = card.vi;
        meanings.appendChild(vi);
      }
      wrap.appendChild(meanings);
    }

    if (card.example_de && !hideExample) {
      const ex = document.createElement("p");
      ex.className = "dc-study-example";
      ex.textContent = card.example_de;
      wrap.appendChild(ex);
    }

    const actions = document.createElement("div");
    actions.className = "dc-study-actions";

    const speakPhrase = [card.article, card.lemma].filter(Boolean).join(" ");
    if (!hideArticle && !hideLemma) {
      const listenBtn = document.createElement("button");
      listenBtn.type = "button";
      listenBtn.className = "dc-btn dc-study-listen";
      listenBtn.appendChild(
        createSvgIcon([
          "M11 5 6 9H2v6h4l5 4V5z",
          "M15.54 8.46a5 5 0 0 1 0 7.07",
        ]),
      );
      const listenText = document.createElement("span");
      listenText.textContent = "Listen";
      listenBtn.appendChild(listenText);
      listenBtn.addEventListener("click", () => {
        void this.callbacks.onSpeak(speakPhrase, 1.0);
      });
      actions.appendChild(listenBtn);
    }

    const testBtn = document.createElement("button");
    testBtn.type = "button";
    testBtn.className = "dc-btn dc-study-test";
    testBtn.setAttribute("aria-pressed", String(this.studyQuizOpen));
    testBtn.textContent = this.studyQuizOpen ? "Hide Check" : "Test Me";
    testBtn.addEventListener("click", () => {
      this.studyQuizOpen = !this.studyQuizOpen;
      this.studyFeedback = null;
      this.render();
    });
    actions.appendChild(testBtn);

    if (this.callbacks.onSaveStudyCard) {
      const saveBtn = document.createElement("button");
      saveBtn.type = "button";
      saveBtn.className = this.studySaved
        ? "dc-btn dc-btn-saved dc-study-save"
        : "dc-btn dc-btn-primary dc-study-save";
      saveBtn.disabled = this.studySaved;
      saveBtn.textContent = this.studySaved ? "Saved" : "Save";
      saveBtn.addEventListener("click", () => {
        saveBtn.disabled = true;
        saveBtn.textContent = "Saving...";
        void this.callbacks
          .onSaveStudyCard?.(card)
          .then(() => {
            this.studySaved = true;
            saveBtn.className = "dc-btn dc-btn-saved dc-study-save";
            saveBtn.textContent = "Saved";
          })
          .catch(() => {
            saveBtn.disabled = false;
            saveBtn.textContent = "Retry Save";
          });
      });
      actions.appendChild(saveBtn);
    }

    if (this.callbacks.onNextStudyCard) {
      const nextBtn = document.createElement("button");
      nextBtn.type = "button";
      nextBtn.className = "dc-btn dc-study-next";
      nextBtn.textContent = "Next Card";
      nextBtn.addEventListener("click", () => {
        this.callbacks.onNextStudyCard?.();
      });
      actions.appendChild(nextBtn);
    }

    wrap.appendChild(actions);

    if (isQuizActive) {
      const quizWrap = document.createElement("div");
      quizWrap.className = "dc-study-quiz";

      if (card.prompt) {
        const promptEl = document.createElement("p");
        promptEl.className = "dc-study-label";
        promptEl.textContent = card.prompt;
        quizWrap.appendChild(promptEl);
      }
      if (card.prompt_de) {
        const promptDeEl = document.createElement("p");
        promptDeEl.className = "dc-study-example";
        promptDeEl.textContent = card.prompt_de;
        quizWrap.appendChild(promptDeEl);
      }

      const opts = document.createElement("div");
      opts.className = "dc-study-options";
      for (const option of card.options) {
        const optBtn = document.createElement("button");
        optBtn.type = "button";
        optBtn.className = "dc-study-option";
        optBtn.textContent = option;
        if (this.studyFeedback?.picked === option) {
          optBtn.classList.add(
            this.studyFeedback.ok ? "is-correct" : "is-wrong",
          );
        }
        optBtn.addEventListener("click", () => {
          const isCorrect = option === card.correct_answer;
          this.studyFeedback = {
            ok: isCorrect,
            picked: option,
            text: isCorrect
              ? `Correct — ${speakPhrase}: ${card.en}${card.vi ? ` (${card.vi})` : ""}`
              : "Try again — pick the matching option.",
          };
          this.render();
        });
        opts.appendChild(optBtn);
      }
      quizWrap.appendChild(opts);

      if (this.studyFeedback) {
        const fb = document.createElement("p");
        fb.className = `dc-study-feedback ${this.studyFeedback.ok ? "is-correct" : "is-wrong"}`;
        fb.textContent = this.studyFeedback.text;
        quizWrap.appendChild(fb);
      }

      wrap.appendChild(quizWrap);
    }

    return wrap;
  }

  private render(): void {
    if (this.popoverEl && this.popoverEl.parentElement) {
      this.popoverEl.remove();
    }
    if (this.cardEl) {
      this.cardEl.remove();
      this.cardEl = null;
    }
    this.dockLeftEl = null;

    if (!this.settings.enabled) {
      this.renderOfflinePill();
      return;
    }

    if (this.isDocked()) {
      const card = document.createElement("div");
      card.className = "dc-card";
      card.appendChild(this.renderDockHeader());

      const body = document.createElement("div");
      body.className = "dc-cue-body";

      const displayCue = this.currentCue ?? this.lastCue;
      if (displayCue) {
        if (!this.currentCue) {
          body.classList.add("dc-cue-stale");
        }
        this.appendCueContent(body, displayCue);
      } else if (this.studyCard) {
        body.appendChild(this.buildStudyModeElement(this.studyCard));
      } else {
        const hint = document.createElement("p");
        hint.className = "dc-empty-hint";
        hint.textContent =
          "Waiting for German captions (turn on YouTube CC if needed)";
        body.appendChild(hint);
      }

      card.appendChild(body);
      this.cardEl = card;
      this.stage.appendChild(card);
      this.renderOfflinePill();
      this.attachPopover();
      return;
    }

    this.renderOfflinePill();

    const cue = this.currentCue;
    if (!cue) {
      if (this.studyCard) {
        const card = document.createElement("div");
        card.className = "dc-card";
        card.appendChild(this.buildStudyModeElement(this.studyCard));
        this.cardEl = card;
        this.stage.appendChild(card);
      }
      this.attachPopover();
      return;
    }

    const card = document.createElement("div");
    card.className = "dc-card";
    if (!this.appendCueContent(card, cue)) {
      this.attachPopover();
      return;
    }

    this.cardEl = card;
    this.stage.appendChild(card);
    this.attachPopover();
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
      } else if (WORD_TOKEN_RE.test(token.text)) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "dc-token dc-token-word";
        if (this.settings.showGrammarHighlights) {
          const rCls = roleToClass(token.grammar_role);
          if (rCls) btn.classList.add(rCls);
        }
        btn.textContent = token.text;
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          this.openInspector(token, cue);
        });
        container.appendChild(btn);
      } else {
        const span = document.createElement("span");
        span.className = "dc-token";
        if (PUNCT_TOKEN_RE.test(token.text)) {
          span.classList.add("dc-token-punct");
        }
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
    this.inspectSeq += 1;
    const seq = this.inspectSeq;
    this.inspected = { token, cue };
    this.callbacks.onTokenInspect(token, cue);

    if (this.popoverEl) {
      this.popoverEl.remove();
      this.popoverEl = null;
    }

    const entry = {
      lemma: token.lemma || token.text,
      pos: token.is_noun ? "noun" : "",
      article: (token.article || "") as AnnotatedToken["article"],
      plural: token.plural || "",
      en: token.en || "",
      vi: token.vi || "",
      note_en: "",
      note_vi: "",
    };

    const getSpeakPhrase = () =>
      [entry.article, entry.lemma || token.text].filter(Boolean).join(" ");

    const getSaveToken = (): AnnotatedToken => ({
      ...token,
      lemma: entry.lemma || token.text,
      article: entry.article || null,
      plural: entry.plural || null,
      en: entry.en || null,
      vi: entry.vi || null,
    });

    const pop = document.createElement("div");
    pop.className = "dc-popover";
    pop.setAttribute("role", "dialog");
    pop.setAttribute("aria-label", `Inspect ${entry.lemma}`);
    pop.addEventListener("click", (e) => e.stopPropagation());

    const head = document.createElement("div");
    head.className = "dc-popover-head";

    const titleWrap = document.createElement("div");
    const title = document.createElement("div");
    title.className = "dc-popover-title";

    const pluralEl = document.createElement("p");
    pluralEl.className = "dc-popover-meta";

    const meanings = document.createElement("div");
    meanings.className = "dc-popover-meanings";

    const renderHeadAndMeanings = (loading = false, notFound = false) => {
      title.innerHTML = "";
      if (entry.article) {
        const art = document.createElement("span");
        art.className = "dc-popover-art";
        const artCls = articleClass(entry.article);
        if (artCls) art.classList.add(artCls);
        art.textContent = entry.article;
        title.appendChild(art);
      } else if (entry.pos) {
        const posEl = document.createElement("span");
        posEl.className = "dc-popover-pos";
        posEl.textContent = entry.pos;
        title.appendChild(posEl);
      }

      const lemmaEl = document.createElement("span");
      lemmaEl.textContent = entry.lemma;
      title.appendChild(lemmaEl);
      pop.setAttribute("aria-label", `Inspect ${entry.lemma}`);

      if (entry.plural) {
        pluralEl.textContent = `Plural: ${entry.plural}`;
        pluralEl.classList.remove("dc-hidden");
      } else {
        pluralEl.textContent = "";
        pluralEl.classList.add("dc-hidden");
      }

      meanings.innerHTML = "";
      if (loading) {
        const status = document.createElement("div");
        status.className = "dc-meaning-note";
        status.textContent = "Looking up meaning...";
        meanings.appendChild(status);
        meanings.classList.remove("dc-hidden");
      } else if (entry.vi || entry.en || entry.note_en || entry.note_vi) {
        if (entry.vi) {
          const vi = document.createElement("div");
          vi.className = "dc-meaning-vi";
          vi.textContent = entry.vi;
          meanings.appendChild(vi);
        }
        if (entry.en) {
          const en = document.createElement("div");
          en.className = "dc-meaning-en";
          en.textContent = entry.en;
          meanings.appendChild(en);
        }
        if (entry.note_en) {
          const noteEn = document.createElement("p");
          noteEn.className = "dc-meaning-note";
          noteEn.textContent = entry.note_en;
          meanings.appendChild(noteEn);
        }
        if (entry.note_vi) {
          const noteVi = document.createElement("p");
          noteVi.className = "dc-meaning-note";
          noteVi.textContent = entry.note_vi;
          meanings.appendChild(noteVi);
        }
        meanings.classList.remove("dc-hidden");
      } else if (notFound) {
        const empty = document.createElement("div");
        empty.className = "dc-meaning-note";
        empty.textContent = "No dictionary entry found.";
        meanings.appendChild(empty);
        meanings.classList.remove("dc-hidden");
      } else {
        meanings.classList.add("dc-hidden");
      }
    };

    titleWrap.appendChild(title);
    titleWrap.appendChild(pluralEl);

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "dc-btn-close";
    closeBtn.setAttribute("aria-label", "Close word inspector");
    closeBtn.appendChild(createSvgIcon(["M18 6 6 18", "m6 6 12 12"]));
    closeBtn.addEventListener("click", () => this.closeInspector());

    head.appendChild(titleWrap);
    head.appendChild(closeBtn);
    pop.appendChild(head);
    pop.appendChild(meanings);

    const needsLookup =
      (!entry.en || !entry.vi) && Boolean(this.callbacks.onLookupWord);
    renderHeadAndMeanings(needsLookup, false);

    if (needsLookup && this.callbacks.onLookupWord) {
      void this.callbacks
        .onLookupWord(token, cue)
        .then((res) => {
          if (seq !== this.inspectSeq || !this.popoverEl) return;
          if (res) {
            if (res.lemma) entry.lemma = res.lemma;
            if (res.pos) entry.pos = res.pos;
            if (res.article) entry.article = res.article;
            if (res.plural) entry.plural = res.plural;
            if (res.en) entry.en = res.en;
            if (res.vi) entry.vi = res.vi;
            if (res.note_en) entry.note_en = res.note_en;
            if (res.note_vi) entry.note_vi = res.note_vi;
            renderHeadAndMeanings(false, !entry.en && !entry.vi);
          } else {
            renderHeadAndMeanings(false, !entry.en && !entry.vi);
          }
        })
        .catch(() => {
          if (seq !== this.inspectSeq || !this.popoverEl) return;
          renderHeadAndMeanings(false, !entry.en && !entry.vi);
        });
    }

    const actions = document.createElement("div");
    actions.className = "dc-popover-actions";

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
      void this.callbacks.onSpeak(getSpeakPhrase(), 1.0);
    });

    const slowBtn = document.createElement("button");
    slowBtn.type = "button";
    slowBtn.className = "dc-btn dc-btn-speak-slow";
    slowBtn.appendChild(
      createSvgIcon(["M11 5 6 9H2v6h4l5 4V5z", "M15.54 8.46a5 5 0 0 1 0 7.07"]),
    );
    const slowLabel = document.createElement("span");
    slowLabel.textContent = "Slow";
    slowBtn.appendChild(slowLabel);
    slowBtn.addEventListener("click", () => {
      void this.callbacks.onSpeak(getSpeakPhrase(), 0.75);
    });

    const saveBtn = document.createElement("button");
    saveBtn.type = "button";
    saveBtn.className = "dc-btn dc-btn-primary dc-btn-save";
    saveBtn.textContent = "Save word";
    saveBtn.addEventListener("click", () => {
      saveBtn.disabled = true;
      saveBtn.textContent = "Saving...";
      void this.callbacks
        .onSaveVocab(getSaveToken(), cue)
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
    actions.appendChild(slowBtn);
    actions.appendChild(saveBtn);
    pop.appendChild(actions);

    this.popoverEl = pop;
    this.attachPopover();
  }
}
