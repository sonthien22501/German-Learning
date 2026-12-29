import { speakGermanWithFallback } from "../audio/tts";
import { buildOfflineQuizCards } from "../data/survivalPack";
import type {
  BackgroundRequest,
  BackgroundResponse,
  ExtensionSettings,
  HabitQuizCard,
  HabitQuizResponse,
} from "../types";

export const PASS_UNTIL_STORAGE_KEY = "dc_distraction_pass_until";
export const BYPASS_COOLDOWN_STORAGE_KEY = "dc_distraction_bypass_until";
const BYPASS_DURATION_MS = 5 * 60_000;
const BYPASS_COOLDOWN_MS = 60 * 60_000;
const SHORTS_SWIPE_THRESHOLD = 5;

export interface DistractionClassification {
  label: string;
  graceMs: number;
}

const SOCIAL_HOSTS: Array<{ match: string; label: string }> = [
  { match: "facebook.com", label: "Facebook" },
  { match: "instagram.com", label: "Instagram" },
  { match: "tiktok.com", label: "TikTok" },
  { match: "reddit.com", label: "Reddit" },
  { match: "x.com", label: "X" },
  { match: "twitter.com", label: "X" },
];

export function classifyDistractionHost(
  hostname: string,
  pathname: string,
): DistractionClassification | null {
  const host = hostname.toLowerCase();
  for (const entry of SOCIAL_HOSTS) {
    if (host === entry.match || host.endsWith(`.${entry.match}`)) {
      return { label: entry.label, graceMs: 120_000 };
    }
  }
  if (host === "youtube.com" || host.endsWith(".youtube.com")) {
    if (/^\/shorts(\/|$)/.test(pathname)) {
      return { label: "YouTube Shorts", graceMs: 180_000 };
    }
    return { label: "YouTube", graceMs: 900_000 };
  }
  return null;
}

export interface DistractionGateDeps {
  doc: Document;
  win: Window;
  hostname?: string;
  pathname?: string;
  initialSettings: ExtensionSettings;
  sendMessage: (msg: BackgroundRequest) => Promise<BackgroundResponse>;
  loadLocal: <T>(key: string, fallback: T) => Promise<T>;
  saveLocal: <T>(key: string, value: T) => Promise<void>;
  playAudioBase64?: (audioBase64: string, mimeType: string) => Promise<void>;
}

const GATE_STYLES = `
:host {
  --bg: #ffffff;
  --surface: #f4f6fa;
  --border: #d5dce6;
  --text: #0f172a;
  --muted: #475569;
  --accent: #1d4ed8;
  --accent-hover: #1e40af;
  --accent-ink: #ffffff;
  --ok-bg: #ecfdf5;
  --ok-border: #10b981;
  --ok-ink: #047857;
  --err-bg: #fff1f2;
  --err-border: #f43f5e;
  --err-ink: #be123c;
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
  inset: 0;
  z-index: 2147483646;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  background: rgba(15, 23, 42, 0.72);
  backdrop-filter: blur(6px);
  -webkit-backdrop-filter: blur(6px);
  font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  font-variant-numeric: tabular-nums;
}

@media (prefers-color-scheme: dark) {
  :host {
    --bg: #131822;
    --surface: #1b2230;
    --border: #2e384b;
    --text: #f4f6fa;
    --muted: #b4bfd0;
    --accent: #2563eb;
    --accent-hover: #1d4ed8;
    --ok-bg: #064e3b;
    --ok-border: #34d399;
    --ok-ink: #6ee7b7;
    --err-bg: #4c0519;
    --err-border: #fb7185;
    --err-ink: #fda4af;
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

.dc-gate-dialog {
  width: min(460px, 100%);
  background: var(--bg);
  color: var(--text);
  border: 1px solid var(--border);
  border-radius: 14px;
  padding: 22px;
  box-shadow: 0 24px 64px rgba(0, 0, 0, 0.45);
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.dc-gate-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
}

.dc-gate-title {
  margin: 0;
  font-size: 20px;
  font-weight: 700;
  letter-spacing: -0.02em;
}

.dc-gate-step {
  font-size: 13px;
  font-weight: 600;
  color: var(--muted);
  white-space: nowrap;
}

.dc-gate-sub {
  margin: 0;
  font-size: 14px;
  color: var(--muted);
  line-height: 1.45;
}

.dc-gate-card {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.dc-gate-word-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}

.dc-gate-term {
  display: flex;
  align-items: baseline;
  gap: 8px;
  flex-wrap: wrap;
}

.dc-gate-art {
  font-size: 13px;
  font-weight: 700;
  padding: 2px 7px;
  border-radius: 6px;
  border: 1px solid var(--border);
}

.dc-art-der { background: var(--der-bg); color: var(--der-ink); border-color: var(--der-border); }
.dc-art-die { background: var(--die-bg); color: var(--die-ink); border-color: var(--die-border); }
.dc-art-das { background: var(--das-bg); color: var(--das-ink); border-color: var(--das-border); }

.dc-gate-lemma {
  font-size: 22px;
  font-weight: 700;
}

.dc-gate-prompt {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
}

.dc-gate-example {
  margin: 0;
  font-size: 13px;
  color: var(--muted);
}

.dc-gate-options {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.dc-gate-option {
  appearance: none;
  min-height: 44px;
  padding: 10px 12px;
  border-radius: 9px;
  border: 1px solid var(--border);
  background: var(--bg);
  color: var(--text);
  font: inherit;
  font-size: 14px;
  font-weight: 600;
  text-align: left;
  cursor: pointer;
  transition: background-color 160ms var(--ease), border-color 160ms var(--ease);
}

.dc-gate-option:hover:not(:disabled) {
  background: var(--surface);
  border-color: var(--accent);
}

.dc-gate-option:focus-visible,
.dc-gate-listen:focus-visible,
.dc-gate-bypass:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.dc-gate-option.is-correct {
  background: var(--ok-bg);
  border-color: var(--ok-border);
  color: var(--ok-ink);
}

.dc-gate-option.is-wrong {
  background: var(--err-bg);
  border-color: var(--err-border);
  color: var(--err-ink);
}

.dc-gate-feedback {
  margin: 0;
  padding: 8px 10px;
  border-radius: 8px;
  font-size: 13px;
  font-weight: 600;
}

.dc-gate-feedback.is-correct {
  background: var(--ok-bg);
  color: var(--ok-ink);
  border: 1px solid var(--ok-border);
}

.dc-gate-feedback.is-wrong {
  background: var(--err-bg);
  color: var(--err-ink);
  border: 1px solid var(--err-border);
}

.dc-gate-listen {
  appearance: none;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 36px;
  padding: 6px 12px;
  border-radius: 8px;
  border: 1px solid var(--border);
  background: var(--bg);
  color: var(--text);
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  flex-shrink: 0;
  transition: background-color 160ms var(--ease);
}

.dc-gate-listen:hover {
  background: var(--border);
}

.dc-gate-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}

.dc-gate-bypass {
  appearance: none;
  background: transparent;
  border: 0;
  padding: 6px 4px;
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  color: var(--muted);
  text-decoration: underline;
  cursor: pointer;
}

.dc-gate-bypass:disabled {
  opacity: 0.5;
  text-decoration: none;
  cursor: default;
}

@media (prefers-reduced-motion: reduce) {
  .dc-gate-option,
  .dc-gate-listen {
    transition: none;
  }
}
`;

function createSpeakerSvg(doc: Document): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = doc.createElementNS(ns, "svg");
  svg.setAttribute("width", "15");
  svg.setAttribute("height", "15");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  for (const d of ["M11 5 6 9H2v6h4l5 4V5z", "M15.54 8.46a5 5 0 0 1 0 7.07"]) {
    const p = doc.createElementNS(ns, "path");
    p.setAttribute("d", d);
    svg.appendChild(p);
  }
  return svg;
}

export class DistractionGate {
  private readonly deps: DistractionGateDeps;
  private settings: ExtensionSettings;
  private hostEl: HTMLDivElement | null = null;
  private tickTimer: number | null = null;
  private advanceTimer: ReturnType<typeof setTimeout> | null = null;
  private activeElapsedMs = 0;
  private shortsSwipes = 0;
  private lastShortPath = "";
  private lastLearningActivityAt = 0;
  private cards: HabitQuizCard[] = [];
  private cardIndex = 0;
  private correctCount = 0;
  private bypassCooldownUntil = 0;
  private feedback: { ok: boolean; text: string; picked: string } | null = null;
  private triggering = false;
  private destroyed = false;

  private readonly onGateHostKey = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (
      e.key === "Shift" ||
      e.key === "Control" ||
      e.key === "Alt" ||
      e.key === "Meta"
    ) {
      return;
    }
    e.stopPropagation();
  };

  private readonly onGateWindowKey = (e: KeyboardEvent) => {
    if (!this.hostEl) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (
      e.key === "Shift" ||
      e.key === "Control" ||
      e.key === "Alt" ||
      e.key === "Meta"
    ) {
      return;
    }
    if (e.target === this.hostEl || e.composedPath?.().includes(this.hostEl)) {
      return;
    }
    e.stopPropagation();
  };

  constructor(deps: DistractionGateDeps) {
    this.deps = deps;
    this.settings = { ...deps.initialSettings };
  }

  private getHostname(): string {
    return this.deps.hostname ?? this.deps.win.location.hostname;
  }

  private getPathname(): string {
    return this.deps.pathname ?? this.deps.win.location.pathname;
  }

  recordLearningActivity(): void {
    this.lastLearningActivityAt = Date.now();
    this.activeElapsedMs = 0;
  }

  applySettings(next: ExtensionSettings): void {
    this.settings = { ...next };
    if (!this.settings.distractionGateEnabled) {
      this.closeModal();
    }
  }

  start(): void {
    if (this.tickTimer !== null) return;
    this.lastShortPath = this.getPathname();
    this.tickTimer = this.deps.win.setInterval(() => {
      void this.tick(5_000);
    }, 5_000);
  }

  destroy(): void {
    this.destroyed = true;
    if (this.tickTimer !== null) {
      this.deps.win.clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    if (this.advanceTimer !== null) {
      clearTimeout(this.advanceTimer);
      this.advanceTimer = null;
    }
    this.closeModal();
  }

  async tick(deltaMs: number): Promise<void> {
    if (
      this.destroyed ||
      !this.settings.distractionGateEnabled ||
      this.hostEl !== null
    ) {
      return;
    }
    if (this.deps.doc.visibilityState === "hidden") return;

    const pathname = this.getPathname();
    const cls = classifyDistractionHost(this.getHostname(), pathname);
    if (!cls) {
      this.activeElapsedMs = 0;
      return;
    }

    const passUntil = await this.deps.loadLocal<number>(
      PASS_UNTIL_STORAGE_KEY,
      0,
    );
    if (Date.now() < passUntil) {
      this.activeElapsedMs = 0;
      return;
    }

    // Track YouTube Shorts swipes
    if (
      cls.label === "YouTube Shorts" &&
      pathname !== this.lastShortPath &&
      /^\/shorts\//.test(pathname)
    ) {
      this.lastShortPath = pathname;
      this.shortsSwipes += 1;
      if (this.shortsSwipes >= SHORTS_SWIPE_THRESHOLD) {
        this.shortsSwipes = 0;
        await this.triggerNow();
        return;
      }
    }

    // Reset YouTube watch timer if user recently interacted with German subtitles
    if (
      cls.label === "YouTube" &&
      this.lastLearningActivityAt > 0 &&
      Date.now() - this.lastLearningActivityAt < 120_000
    ) {
      return;
    }

    this.activeElapsedMs += deltaMs;
    if (this.activeElapsedMs >= cls.graceMs) {
      this.activeElapsedMs = 0;
      await this.triggerNow();
    }
  }

  async triggerNow(): Promise<void> {
    if (this.destroyed || this.triggering || this.hostEl !== null) return;
    this.triggering = true;
    try {
      this.pausePageVideos();
      this.bypassCooldownUntil = await this.deps.loadLocal<number>(
        BYPASS_COOLDOWN_STORAGE_KEY,
        0,
      );

      let cards: HabitQuizCard[] = [];
      try {
        const res = await this.deps.sendMessage({
          type: "FETCH_HABIT_QUIZ",
          backendUrl: this.settings.backendUrl,
          limit: 2,
        });
        if (res.ok) {
          const data = res.data as HabitQuizResponse;
          if (Array.isArray(data.cards) && data.cards.length > 0) {
            cards = data.cards.slice(0, 2);
          }
        }
      } catch {
        // Fall back to offline survival deck
      }

      if (cards.length < 2) {
        cards = buildOfflineQuizCards(2);
      }

      if (this.destroyed) return;
      this.cards = cards;
      this.cardIndex = 0;
      this.correctCount = 0;
      this.feedback = null;
      this.mountModal();
    } finally {
      this.triggering = false;
    }
  }

  private pausePageVideos(): void {
    const videos = Array.from(this.deps.doc.querySelectorAll("video"));
    for (const v of videos) {
      try {
        if (!v.paused) {
          v.pause();
        }
      } catch {
        // Ignore media playback restrictions
      }
    }
  }

  private closeModal(): void {
    if (this.advanceTimer !== null) {
      clearTimeout(this.advanceTimer);
      this.advanceTimer = null;
    }
    this.deps.win.removeEventListener("keydown", this.onGateWindowKey, true);
    this.deps.win.removeEventListener("keyup", this.onGateWindowKey, true);
    if (this.hostEl) {
      this.hostEl.removeEventListener("keydown", this.onGateHostKey);
      this.hostEl.removeEventListener("keyup", this.onGateHostKey);
      this.hostEl.remove();
      this.hostEl = null;
    }
  }

  private async unlockPass(
    passMinutes: number,
    completed: boolean,
  ): Promise<void> {
    const passUntil = Date.now() + passMinutes * 60_000;
    await this.deps.saveLocal(PASS_UNTIL_STORAGE_KEY, passUntil);
    if (completed) {
      void this.deps
        .sendMessage({
          type: "COMPLETE_HABIT_QUIZ",
          backendUrl: this.settings.backendUrl,
          payload: {
            vocab_ids: this.cards
              .map((c) => c.vocab_id)
              .filter((v): v is string => Boolean(v)),
            completed_count: this.cards.length,
            correct_count: this.correctCount,
            source: this.getHostname(),
            host: this.getHostname(),
            pass_minutes: passMinutes,
          },
        })
        .catch(() => undefined);
    }
    this.activeElapsedMs = 0;
    this.shortsSwipes = 0;
    this.closeModal();
  }

  private mountModal(): void {
    this.closeModal();
    const host = this.deps.doc.createElement("div");
    host.setAttribute("data-dc-gate", "true");
    host.attachShadow({ mode: "open" });
    host.addEventListener("keydown", this.onGateHostKey);
    host.addEventListener("keyup", this.onGateHostKey);
    this.deps.win.addEventListener("keydown", this.onGateWindowKey, true);
    this.deps.win.addEventListener("keyup", this.onGateWindowKey, true);
    this.hostEl = host;
    this.deps.doc.documentElement.appendChild(host);
    this.renderModal();
  }

  private renderModal(): void {
    const root = this.hostEl?.shadowRoot;
    if (!root) return;
    root.innerHTML = "";

    const style = this.deps.doc.createElement("style");
    style.textContent = GATE_STYLES;
    root.appendChild(style);

    const card = this.cards[this.cardIndex];
    if (!card) {
      this.closeModal();
      return;
    }

    const cls = classifyDistractionHost(this.getHostname(), this.getPathname());
    const siteLabel = cls?.label ?? this.getHostname();
    const speakPhrase = [card.article, card.lemma].filter(Boolean).join(" ");

    const dialog = this.deps.doc.createElement("div");
    dialog.className = "dc-gate-dialog";
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    dialog.setAttribute("aria-label", "Quick German Break");

    const head = this.deps.doc.createElement("div");
    head.className = "dc-gate-head";
    const title = this.deps.doc.createElement("h2");
    title.className = "dc-gate-title";
    title.textContent = "Quick German Break";
    const step = this.deps.doc.createElement("span");
    step.className = "dc-gate-step";
    step.textContent = `${this.cardIndex + 1} of ${this.cards.length}`;
    head.appendChild(title);
    head.appendChild(step);
    dialog.appendChild(head);

    const sub = this.deps.doc.createElement("p");
    sub.className = "dc-gate-sub";
    sub.textContent = `Before continuing on ${siteLabel}, review 2 words to unlock ${this.settings.distractionPassMinutes} minutes.`;
    dialog.appendChild(sub);

    const cardBox = this.deps.doc.createElement("div");
    cardBox.className = "dc-gate-card";

    const isAnswered = Boolean(this.feedback?.ok);
    const hideLemma = card.prompt_type === "chunk_mc" && !isAnswered;
    const hideArticle =
      (card.prompt_type === "article_mc" || card.prompt_type === "chunk_mc") &&
      !isAnswered;
    const hideUnmaskedExample =
      (card.prompt_type === "chunk_mc" || card.prompt_type === "article_mc") &&
      !isAnswered;

    if (!hideLemma) {
      const wordRow = this.deps.doc.createElement("div");
      wordRow.className = "dc-gate-word-row";

      const term = this.deps.doc.createElement("div");
      term.className = "dc-gate-term";
      if (card.article && !hideArticle) {
        const art = this.deps.doc.createElement("span");
        art.className = `dc-gate-art dc-art-${card.article}`;
        art.textContent = card.article;
        term.appendChild(art);
      }
      const lemma = this.deps.doc.createElement("span");
      lemma.className = "dc-gate-lemma";
      lemma.textContent = card.lemma;
      term.appendChild(lemma);
      wordRow.appendChild(term);

      if (!hideArticle) {
        const listenBtn = this.deps.doc.createElement("button");
        listenBtn.type = "button";
        listenBtn.className = "dc-gate-listen";
        listenBtn.appendChild(createSpeakerSvg(this.deps.doc));
        const listenLabel = this.deps.doc.createElement("span");
        listenLabel.textContent = "Listen";
        listenBtn.appendChild(listenLabel);
        listenBtn.addEventListener("click", () => {
          void speakGermanWithFallback(speakPhrase, 1.0, {
            sendMessage: this.deps.sendMessage,
            backendUrl: this.settings.backendUrl,
            playAudioBase64: this.deps.playAudioBase64,
          });
        });
        wordRow.appendChild(listenBtn);
      }
      cardBox.appendChild(wordRow);
    }

    const prompt = this.deps.doc.createElement("p");
    prompt.className = "dc-gate-prompt";
    prompt.textContent = card.prompt;
    cardBox.appendChild(prompt);

    if (
      card.prompt_de &&
      (hideUnmaskedExample ||
        (!isAnswered && card.prompt_type !== "meaning_mc"))
    ) {
      const promptDe = this.deps.doc.createElement("p");
      promptDe.className = "dc-gate-example dc-gate-prompt-de";
      promptDe.textContent = card.prompt_de;
      cardBox.appendChild(promptDe);
    }

    if (card.example_de && (!hideUnmaskedExample || isAnswered)) {
      const ex = this.deps.doc.createElement("p");
      ex.className = "dc-gate-example";
      ex.textContent = card.example_de;
      cardBox.appendChild(ex);
    }

    const opts = this.deps.doc.createElement("div");
    opts.className = "dc-gate-options";
    for (const option of card.options) {
      const isCorrect = option === card.correct_answer;
      const btn = this.deps.doc.createElement("button");
      btn.type = "button";
      btn.className = "dc-gate-option";
      btn.setAttribute("data-correct", String(isCorrect));
      btn.textContent = option;

      if (this.feedback?.picked === option) {
        btn.classList.add(this.feedback.ok ? "is-correct" : "is-wrong");
      }

      btn.addEventListener("click", () => {
        if (this.feedback?.ok) return;
        if (isCorrect) {
          this.correctCount += 1;
          this.feedback = {
            ok: true,
            picked: option,
            text: `Correct: ${speakPhrase} = ${card.en}${card.vi ? ` (${card.vi})` : ""}`,
          };
          this.renderModal();
          this.advanceTimer = setTimeout(() => {
            this.advanceTimer = null;
            if (this.destroyed) return;
            if (this.cardIndex + 1 < this.cards.length) {
              this.cardIndex += 1;
              this.feedback = null;
              this.renderModal();
            } else {
              void this.unlockPass(this.settings.distractionPassMinutes, true);
            }
          }, 400);
        } else {
          this.feedback = {
            ok: false,
            picked: option,
            text: "Try again — tap the right answer to continue.",
          };
          this.renderModal();
        }
      });
      opts.appendChild(btn);
    }
    cardBox.appendChild(opts);

    if (this.feedback) {
      const fb = this.deps.doc.createElement("p");
      fb.className = `dc-gate-feedback ${this.feedback.ok ? "is-correct" : "is-wrong"}`;
      fb.textContent = this.feedback.text;
      cardBox.appendChild(fb);
    }

    dialog.appendChild(cardBox);

    const footer = this.deps.doc.createElement("div");
    footer.className = "dc-gate-footer";
    const bypassBtn = this.deps.doc.createElement("button");
    bypassBtn.type = "button";
    bypassBtn.className = "dc-gate-bypass";
    const onCooldown = Date.now() < this.bypassCooldownUntil;
    if (onCooldown) {
      const minsLeft = Math.max(
        1,
        Math.ceil((this.bypassCooldownUntil - Date.now()) / 60_000),
      );
      bypassBtn.disabled = true;
      bypassBtn.textContent = `Urgent bypass used (${minsLeft}m cooldown)`;
    } else {
      bypassBtn.textContent = "5m urgent work bypass";
      bypassBtn.addEventListener("click", () => {
        const nextCooldown = Date.now() + BYPASS_COOLDOWN_MS;
        this.bypassCooldownUntil = nextCooldown;
        void this.deps
          .saveLocal(BYPASS_COOLDOWN_STORAGE_KEY, nextCooldown)
          .then(() => this.unlockPass(BYPASS_DURATION_MS / 60_000, false));
      });
    }
    footer.appendChild(bypassBtn);
    dialog.appendChild(footer);

    root.appendChild(dialog);
  }
}
