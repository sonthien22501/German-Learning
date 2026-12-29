import { defaultPlayAudioBase64, speakGermanWithFallback } from "../audio/tts";
import { buildOfflineQuizCards } from "../data/survivalPack";
import { SubtitleOverlay } from "../overlay/SubtitleOverlay";
import type {
  AlignedCue,
  AnnotatedToken,
  BackgroundRequest,
  BackgroundResponse,
  EnrichResponse,
  EnrichedCue,
  ExtensionSettings,
  HabitQuizCard,
  HabitQuizResponse,
  OverlayFontSize,
  RawCue,
  SaveVocabResponse,
  SubtitlePlacement,
  WordLookupResponse,
} from "../types";
import {
  alignAnyPrimaryTrack,
  buildTranslatedTrackUrl,
  extractCaptionTracksFromHtml,
  findActiveCue,
  normalizeLiveCaptionText,
  parseJson3Captions,
  parseXmlCaptions,
  selectPreferredTracks,
  type CaptionTrackInfo,
} from "../youtube/captionExtractor";

export { defaultPlayAudioBase64 };

export interface YouTubeControllerDeps {
  doc: Document;
  win: Window;
  initialSettings: ExtensionSettings;
  onSettingsChange: (next: ExtensionSettings) => void;
  sendMessage: (msg: BackgroundRequest) => Promise<BackgroundResponse>;
  fetchPageHtml?: (videoId: string) => Promise<string>;
  fetchTrackText?: (track: CaptionTrackInfo) => Promise<string>;
  playAudioBase64?: (audioBase64: string, mimeType: string) => Promise<void>;
  liveDebounceMs?: number;
  noSubsDelayMs?: number;
  onLearningActivity?: () => void;
}

const STYLE_ID = "dc-native-caption-style";
const HIDE_CLASS = "dc-hide-native-captions";
const TOGGLE_BTN_ID = "dc-yt-toggle-btn";
const ENRICH_WINDOW_SIZE = 20;
const FIRST_ENRICH_WINDOW_SIZE = 6;
const DEFAULT_NO_SUBS_DELAY_MS = 3500;
const SHORTS_PLAYER_SELECTOR =
  "ytd-reel-video-renderer[is-active] #shorts-player, #shorts-player";

function buildEnrichmentWindows(
  cues: AlignedCue[],
  centerIndex: number,
  windowSize = ENRICH_WINDOW_SIZE,
  firstWindowSize = FIRST_ENRICH_WINDOW_SIZE,
): AlignedCue[][] {
  if (cues.length <= firstWindowSize) return [cues];
  const safeCenter = Math.max(0, Math.min(cues.length - 1, centerIndex));
  const firstEnd = Math.min(cues.length, safeCenter + firstWindowSize);
  const firstWindow = cues.slice(safeCenter, firstEnd);
  const ordered: AlignedCue[][] = [firstWindow];

  for (let i = firstEnd; i < cues.length; i += windowSize) {
    ordered.push(cues.slice(i, i + windowSize));
  }
  for (let i = safeCenter; i > 0; i -= windowSize) {
    const start = Math.max(0, i - windowSize);
    ordered.push(cues.slice(start, i));
  }
  return ordered;
}

function isIdenticalTrackText(a: RawCue[], b: RawCue[]): boolean {
  if (a.length === 0 || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i].text.trim() !== b[i].text.trim()) return false;
  }
  return true;
}

function extractCaptionTracksFromDocument(
  doc: Document,
): CaptionTrackInfo[] | null {
  const scripts = Array.from(doc.scripts ?? []);
  for (const script of scripts) {
    const content = script.textContent ?? "";
    if (!content.includes('"captionTracks"')) continue;
    const tracks = extractCaptionTracksFromHtml(content);
    if (tracks.length > 0) return tracks;
  }
  return null;
}

function parseVideoIdFromLocation(loc: Location): string | null {
  if (loc.pathname === "/watch") {
    return new URLSearchParams(loc.search).get("v");
  }
  const shortsMatch = /^\/shorts\/([^/?#]+)/.exec(loc.pathname);
  return shortsMatch ? shortsMatch[1] : null;
}

function appendJson3Format(baseUrl: string): string {
  try {
    const u = new URL(baseUrl);
    if (!u.searchParams.has("fmt")) {
      u.searchParams.set("fmt", "json3");
    }
    return u.toString();
  } catch {
    return baseUrl;
  }
}

function parseTrackPayload(raw: string): RawCue[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  if (trimmed.startsWith("{")) {
    try {
      return parseJson3Captions(JSON.parse(trimmed));
    } catch {
      return [];
    }
  }
  return parseXmlCaptions(trimmed);
}

function toFallbackEnriched(cues: AlignedCue[]): EnrichedCue[] {
  return cues.map((cue) => ({
    ...cue,
    translation_source: !cue.text_de.trim()
      ? "pending"
      : cue.text_en || cue.text_vi
        ? "youtube"
        : "none",
    tokens: [],
  }));
}

export class YouTubeSubtitleController {
  private readonly deps: YouTubeControllerDeps;
  private settings: ExtensionSettings;
  private overlay: SubtitleOverlay | null = null;
  private player: HTMLElement | null = null;
  private video: HTMLVideoElement | null = null;
  private mountedParent: HTMLElement | null = null;
  private mountedMode: SubtitlePlacement | null = null;
  private cues: EnrichedCue[] = [];
  private activeCueIndex = -1;
  private lastCue: EnrichedCue | null = null;
  private hasRenderableSubtitles = false;
  private currentVideoId: string | null = null;
  private initialPageVideoId: string | null = null;
  private enrichedIndices = new Set<number>();
  private indexToPos = new Map<number, number>();
  private navGeneration = 0;
  private isInspectingWord = false;
  private pausedByExtension = false;
  private liveObserver: MutationObserver | null = null;
  private pendingLiveObserverGen: number | null = null;
  private themeObserver: MutationObserver | null = null;
  private liveDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  private noSubsTimer: ReturnType<typeof setTimeout> | null = null;
  private studyDeck: HabitQuizCard[] = [];
  private studyIndex = 0;
  private liveRequestSeq = 0;
  private lastLiveText = "";
  private urlPollTimer: number | null = null;
  private destroyed = false;

  private readonly onTimeUpdate = () => this.syncActiveCue();
  private readonly onSeeked = () => this.handleSeeked();
  private readonly onFullscreenChange = () => this.syncMountPlacement();
  private readonly onNavigateEvent = () => {
    const nextId = parseVideoIdFromLocation(this.deps.win.location);
    if (nextId !== this.currentVideoId) {
      void this.handleNavigate(nextId);
    }
  };
  private readonly onKeyDown = (e: KeyboardEvent) => {
    if (!e.altKey || e.ctrlKey || e.metaKey) return;
    const target = e.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.isContentEditable)
    ) {
      return;
    }

    const code = e.code;
    const key = e.key.toLowerCase();
    if (code === "KeyD" || (!code && key === "d")) {
      e.preventDefault();
      this.updateAndEmitSettings({
        ...this.settings,
        enabled: !this.settings.enabled,
      });
    } else if (code === "KeyA" || (!code && key === "a")) {
      e.preventDefault();
      this.updateAndEmitSettings({
        ...this.settings,
        showAllArticles: !this.settings.showAllArticles,
      });
    } else if (code === "KeyP" || (!code && key === "p")) {
      e.preventDefault();
      const order: SubtitlePlacement[] = ["below", "side", "overlay"];
      const next =
        order[(order.indexOf(this.settings.placement) + 1) % order.length];
      this.updateAndEmitSettings({
        ...this.settings,
        placement: next,
      });
    } else if (code === "ArrowLeft" || (!code && e.key === "ArrowLeft")) {
      if (
        this.settings.enabled &&
        parseVideoIdFromLocation(this.deps.win.location)
      ) {
        e.preventDefault();
        this.replayCurrentCue();
      } else if (this.replayCurrentCue()) {
        e.preventDefault();
      }
    }
  };

  constructor(deps: YouTubeControllerDeps) {
    this.deps = deps;
    this.settings = { ...deps.initialSettings };
  }

  start(): void {
    this.ensureStyleTag();
    this.attachToPlayer();
    this.deps.doc.addEventListener("keydown", this.onKeyDown);
    this.deps.doc.addEventListener("fullscreenchange", this.onFullscreenChange);
    this.deps.win.addEventListener("yt-navigate-finish", this.onNavigateEvent);
    this.deps.win.addEventListener("popstate", this.onNavigateEvent);

    if (typeof MutationObserver !== "undefined") {
      this.themeObserver = new MutationObserver(() => this.syncTheme());
      this.themeObserver.observe(this.deps.doc.documentElement, {
        attributes: true,
        attributeFilter: ["dark"],
      });
    }

    // Fallback poll for SPA URL changes when yt-navigate-finish is skipped (including Home exit)
    this.urlPollTimer = this.deps.win.setInterval(() => {
      this.attachToPlayer();
      this.syncMountPlacement();
      const nextId = parseVideoIdFromLocation(this.deps.win.location);
      if (nextId !== this.currentVideoId) {
        void this.handleNavigate(nextId);
      }
    }, 1000);

    const initialId = parseVideoIdFromLocation(this.deps.win.location);
    this.initialPageVideoId = initialId;
    if (initialId) {
      void this.handleNavigate(initialId);
    }
  }

  applySettings(settings: ExtensionSettings): void {
    this.settings = { ...settings };
    if (!this.settings.enabled) {
      this.isInspectingWord = false;
      this.pausedByExtension = false;
      this.overlay?.closeInspector();
    }
    this.overlay?.updateSettings(this.settings);
    this.syncMountPlacement();
    this.syncNativeCaptionVisibility();
    this.syncToggleButton();
  }

  async handleNavigate(videoId: string | null): Promise<void> {
    this.navGeneration += 1;
    const gen = this.navGeneration;
    this.currentVideoId = videoId;
    this.cues = [];
    this.activeCueIndex = -1;
    this.lastCue = null;
    this.hasRenderableSubtitles = false;
    this.enrichedIndices.clear();
    this.indexToPos.clear();
    this.lastLiveText = "";
    this.pendingLiveObserverGen = null;
    this.stopLiveObserver();
    this.clearNoSubsTimer();
    this.isInspectingWord = false;
    this.pausedByExtension = false;
    this.overlay?.setOffline(false);
    this.overlay?.closeInspector();
    this.overlay?.setStudyMode(null);
    this.overlay?.clearHistory();
    this.overlay?.renderCue(null);
    this.syncNativeCaptionVisibility();
    this.syncMountPlacement();

    if (!videoId) return;
    this.attachToPlayer();

    let aligned: AlignedCue[] = [];
    try {
      let tracks: CaptionTrackInfo[] | null = null;
      if (this.initialPageVideoId && videoId === this.initialPageVideoId) {
        tracks = extractCaptionTracksFromDocument(this.deps.doc);
      }
      this.initialPageVideoId = null;

      if (!tracks) {
        const fetchHtml =
          this.deps.fetchPageHtml ??
          ((id: string) =>
            fetch(`https://www.youtube.com/watch?v=${encodeURIComponent(id)}`, {
              credentials: "include",
            }).then((r) => r.text()));

        const html = await fetchHtml(videoId);
        if (this.destroyed || gen !== this.navGeneration) return;
        tracks = extractCaptionTracksFromHtml(html);
      }

      const selected = selectPreferredTracks(tracks);
      const primaryTrack =
        selected.de ?? selected.vi ?? selected.en ?? tracks[0];
      if (!primaryTrack) {
        this.startLiveObserver(gen);
        this.scheduleNoSubsStudyMode(gen);
        return;
      }

      const canTranslate = primaryTrack.isTranslatable !== false;
      const deTrack =
        selected.de ??
        (canTranslate
          ? {
              ...primaryTrack,
              baseUrl: buildTranslatedTrackUrl(primaryTrack.baseUrl, "de"),
              languageCode: "de",
            }
          : undefined);
      const viTrack =
        selected.vi ??
        (canTranslate
          ? {
              ...primaryTrack,
              baseUrl: buildTranslatedTrackUrl(primaryTrack.baseUrl, "vi"),
              languageCode: "vi",
            }
          : undefined);
      const enTrack =
        selected.en ??
        (canTranslate
          ? {
              ...primaryTrack,
              baseUrl: buildTranslatedTrackUrl(primaryTrack.baseUrl, "en"),
              languageCode: "en",
            }
          : undefined);

      const fetchTrack =
        this.deps.fetchTrackText ??
        ((track: CaptionTrackInfo) =>
          fetch(appendJson3Format(track.baseUrl), {
            credentials: "include",
          }).then((r) => r.text()));

      const [deRaw, viRaw, enRaw] = await Promise.all([
        deTrack ? fetchTrack(deTrack).catch(() => "") : Promise.resolve(""),
        viTrack ? fetchTrack(viTrack).catch(() => "") : Promise.resolve(""),
        enTrack ? fetchTrack(enTrack).catch(() => "") : Promise.resolve(""),
      ]);
      if (this.destroyed || gen !== this.navGeneration) return;

      let deCues = parseTrackPayload(deRaw);
      const viCues = parseTrackPayload(viRaw);
      const enCues = parseTrackPayload(enRaw);
      // If YouTube returned an untranslated copy for a tlang=de fallback, clear deCues so backend translates properly
      if (
        !selected.de &&
        deCues.length > 0 &&
        (isIdenticalTrackText(deCues, enCues) ||
          isIdenticalTrackText(deCues, viCues))
      ) {
        deCues = [];
      }

      aligned = alignAnyPrimaryTrack(deCues, viCues, enCues);
    } catch {
      if (this.destroyed || gen !== this.navGeneration) return;
      this.startLiveObserver(gen);
      this.scheduleNoSubsStudyMode(gen);
      return;
    }

    if (aligned.length === 0) {
      this.startLiveObserver(gen);
      this.scheduleNoSubsStudyMode(gen);
      return;
    }

    // Show raw cues immediately while Local Brain enriches progressively
    this.cues = toFallbackEnriched(aligned);
    this.hasRenderableSubtitles = this.cues.length > 0;
    this.indexToPos = new Map<number, number>();
    this.cues.forEach((cue, pos) => this.indexToPos.set(cue.index, pos));
    this.syncNativeCaptionVisibility();
    this.syncActiveCue();

    const currentMs = Math.round((this.video?.currentTime ?? 0) * 1000);
    const activeIdx = findActiveCue(aligned, currentMs);
    const centerIdx = activeIdx >= 0 ? activeIdx : 0;
    const windows = buildEnrichmentWindows(
      aligned,
      centerIdx,
      ENRICH_WINDOW_SIZE,
      FIRST_ENRICH_WINDOW_SIZE,
    );

    for (const batch of windows) {
      const pendingBatch = batch.filter(
        (cue) => !this.enrichedIndices.has(cue.index),
      );
      if (pendingBatch.length === 0) continue;

      let response: BackgroundResponse;
      try {
        response = await this.deps.sendMessage({
          type: "ENRICH_CUES",
          backendUrl: this.settings.backendUrl,
          videoId,
          videoTitle: this.getCleanVideoTitle(),
          includeTranslations: true,
          cues: pendingBatch,
        });
      } catch {
        if (this.destroyed || gen !== this.navGeneration) return;
        this.downgradePendingCues();
        break;
      }
      if (this.destroyed || gen !== this.navGeneration) return;

      if (response.ok) {
        this.applyEnrichedResponse(response.data as EnrichResponse);
      } else {
        if (response.offline) {
          this.overlay?.setOffline(true);
        }
        this.downgradePendingCues();
        break;
      }
    }
  }

  private downgradePendingCues(): void {
    let changed = false;
    for (let i = 0; i < this.cues.length; i += 1) {
      if (this.cues[i].translation_source === "pending") {
        this.cues[i] = {
          ...this.cues[i],
          translation_source: "translation_unavailable",
        };
        changed = true;
      }
    }
    if (changed) {
      this.activeCueIndex = -1;
      this.syncActiveCue();
    }
  }

  destroy(): void {
    this.destroyed = true;
    this.navGeneration += 1;
    this.pendingLiveObserverGen = null;
    this.stopLiveObserver();
    this.clearNoSubsTimer();
    if (this.themeObserver) {
      this.themeObserver.disconnect();
      this.themeObserver = null;
    }
    if (this.urlPollTimer !== null) {
      this.deps.win.clearInterval(this.urlPollTimer);
      this.urlPollTimer = null;
    }
    this.deps.doc.removeEventListener("keydown", this.onKeyDown);
    this.deps.doc.removeEventListener(
      "fullscreenchange",
      this.onFullscreenChange,
    );
    this.deps.win.removeEventListener(
      "yt-navigate-finish",
      this.onNavigateEvent,
    );
    this.deps.win.removeEventListener("popstate", this.onNavigateEvent);
    this.video?.removeEventListener("timeupdate", this.onTimeUpdate);
    this.video?.removeEventListener("seeked", this.onSeeked);
    this.player?.classList.remove(HIDE_CLASS);
    this.deps.doc.getElementById(TOGGLE_BTN_ID)?.remove();
    this.overlay?.destroy();
    this.overlay = null;
    this.mountedParent = null;
    this.mountedMode = null;
  }

  private updateAndEmitSettings(next: ExtensionSettings): void {
    this.applySettings(next);
    this.deps.onSettingsChange(next);
  }

  private ensureStyleTag(): void {
    if (this.deps.doc.getElementById(STYLE_ID)) return;
    const style = this.deps.doc.createElement("style");
    style.id = STYLE_ID;
    style.textContent = `.${HIDE_CLASS} .ytp-caption-window-container { opacity: 0 !important; pointer-events: none !important; }`;
    this.deps.doc.head.appendChild(style);
  }

  private isVisibleMount(el: HTMLElement | null): el is HTMLElement {
    return Boolean(el && !el.hidden && el.style.display !== "none");
  }

  private resolveMountTarget(): {
    parent: HTMLElement;
    mode: SubtitlePlacement;
    position: "prepend" | "append";
  } | null {
    if (!this.player) return null;
    if (
      Boolean(this.deps.doc.fullscreenElement) ||
      /^\/shorts\//.test(this.deps.win.location.pathname)
    ) {
      return { parent: this.player, mode: "overlay", position: "append" };
    }

    const below = this.deps.doc.getElementById("below");
    if (this.settings.placement === "side") {
      const secondaryInner = this.deps.doc.getElementById("secondary-inner");
      const secondary = this.deps.doc.getElementById("secondary");
      if (this.isVisibleMount(secondaryInner)) {
        return { parent: secondaryInner, mode: "side", position: "prepend" };
      }
      if (this.isVisibleMount(secondary)) {
        return { parent: secondary, mode: "side", position: "prepend" };
      }
      if (this.isVisibleMount(below)) {
        return { parent: below, mode: "below", position: "prepend" };
      }
      return { parent: this.player, mode: "overlay", position: "append" };
    }

    if (this.settings.placement === "below") {
      if (this.isVisibleMount(below)) {
        return { parent: below, mode: "below", position: "prepend" };
      }
      return { parent: this.player, mode: "overlay", position: "append" };
    }

    return { parent: this.player, mode: "overlay", position: "append" };
  }

  private syncTheme(): void {
    if (!this.overlay) return;
    if (this.mountedMode === "overlay") {
      this.overlay.setTheme("dark");
      return;
    }
    const isDark = this.deps.doc.documentElement.hasAttribute("dark");
    this.overlay.setTheme(isDark ? "dark" : "light");
  }

  private syncMountPlacement(): void {
    if (!this.overlay) return;
    const target = this.resolveMountTarget();
    if (!target) return;
    if (
      target.parent !== this.mountedParent ||
      target.mode !== this.mountedMode
    ) {
      this.mountedParent = target.parent;
      this.mountedMode = target.mode;
      this.overlay.remount(target.parent, target.mode, target.position);
    }
    this.syncTheme();
  }

  private getCleanVideoTitle(): string | null {
    const cleaned = this.deps.doc.title
      .replace(/\s*-\s*YouTube\s*$/i, "")
      .trim();
    return cleaned || null;
  }

  private replayCurrentCue(): boolean {
    const cue =
      this.activeCueIndex >= 0 ? this.cues[this.activeCueIndex] : this.lastCue;
    if (!cue || !this.video) return false;
    this.video.currentTime = Math.max(0, cue.start_ms / 1000);
    return true;
  }

  private resolvePlayerElement(): HTMLElement | null {
    const isShorts = /^\/shorts\//.test(this.deps.win.location.pathname);
    if (isShorts) {
      const shortsPlayer = this.deps.doc.querySelector(
        SHORTS_PLAYER_SELECTOR,
      ) as HTMLElement | null;
      if (shortsPlayer) return shortsPlayer;
    }
    return (
      this.deps.doc.getElementById("movie_player") ??
      (this.deps.doc.querySelector(
        SHORTS_PLAYER_SELECTOR,
      ) as HTMLElement | null)
    );
  }

  private attachToPlayer(): void {
    const player = this.resolvePlayerElement();
    if (!player) return;

    if (player !== this.player) {
      this.player?.classList.remove(HIDE_CLASS);
      this.overlay?.destroy();
      this.player = player;
      this.mountedParent = null;
      this.mountedMode = null;
      const initialTarget = this.resolveMountTarget() ?? {
        parent: player,
        mode: "overlay" as SubtitlePlacement,
        position: "append" as const,
      };
      this.overlay = new SubtitleOverlay(initialTarget.parent, {
        onTokenInspect: () => {
          this.deps.onLearningActivity?.();
          this.handleTokenInspect();
        },
        onInspectorClose: () => this.handleInspectorClose(),
        onSpeak: (text, rate) => {
          this.deps.onLearningActivity?.();
          return this.handleSpeak(text, rate);
        },
        onLookupWord: (token, cue) => {
          this.deps.onLearningActivity?.();
          return this.handleLookupWord(token, cue);
        },
        onSaveVocab: (token, cue) => {
          this.deps.onLearningActivity?.();
          return this.handleSaveVocab(token, cue);
        },
        onSaveStudyCard: (card) => {
          this.deps.onLearningActivity?.();
          return this.handleSaveStudyCard(card);
        },
        onNextStudyCard: () => {
          this.deps.onLearningActivity?.();
          this.advanceStudyCard();
        },
        onToggleEnabled: () =>
          this.updateAndEmitSettings({
            ...this.settings,
            enabled: !this.settings.enabled,
          }),
        onChangePlacement: (placement) =>
          this.updateAndEmitSettings({
            ...this.settings,
            placement,
          }),
        onToggleAllArticles: () =>
          this.updateAndEmitSettings({
            ...this.settings,
            showAllArticles: !this.settings.showAllArticles,
          }),
        onReplayCue: () => {
          this.replayCurrentCue();
        },
        onStepFontSize: (delta) => {
          const sizes: OverlayFontSize[] = ["sm", "md", "lg", "xl"];
          const currentIdx = sizes.indexOf(this.settings.fontSize);
          const baseIdx = currentIdx >= 0 ? currentIdx : 1;
          const nextIdx = Math.min(
            sizes.length - 1,
            Math.max(0, baseIdx + delta),
          );
          if (nextIdx === baseIdx) return;
          this.updateAndEmitSettings({
            ...this.settings,
            fontSize: sizes[nextIdx],
          });
        },
      });
      this.overlay.updateSettings(this.settings);
    }

    const video = player.querySelector("video") as HTMLVideoElement | null;
    if (video && video !== this.video) {
      this.video?.removeEventListener("timeupdate", this.onTimeUpdate);
      this.video?.removeEventListener("seeked", this.onSeeked);
      this.video = video;
      this.video.addEventListener("timeupdate", this.onTimeUpdate);
      this.video.addEventListener("seeked", this.onSeeked);
    }

    if (
      this.pendingLiveObserverGen !== null &&
      this.pendingLiveObserverGen === this.navGeneration &&
      !this.liveObserver
    ) {
      const pendingGen = this.pendingLiveObserverGen;
      this.pendingLiveObserverGen = null;
      this.startLiveObserver(pendingGen);
    }

    this.syncMountPlacement();
    this.syncNativeCaptionVisibility();
    this.ensureToggleButton();
  }

  private syncNativeCaptionVisibility(): void {
    if (!this.player) return;
    const shouldHide =
      this.settings.enabled &&
      this.settings.hideNativeCaptions &&
      this.hasRenderableSubtitles;
    this.player.classList.toggle(HIDE_CLASS, shouldHide);
  }

  private ensureToggleButton(): void {
    const controls = this.player?.querySelector(".ytp-right-controls");
    if (!controls || this.deps.doc.getElementById(TOGGLE_BTN_ID)) return;

    const btn = this.deps.doc.createElement("button");
    btn.id = TOGGLE_BTN_ID;
    btn.type = "button";
    btn.className = "ytp-button";
    btn.textContent = "DC";
    btn.title = "Toggle DeutschCompanion subtitles (Alt+D)";
    btn.setAttribute("aria-label", "Toggle DeutschCompanion subtitles");
    btn.style.cssText =
      "font-weight:700;font-size:12px;letter-spacing:0.04em;width:36px;text-align:center;";
    btn.addEventListener("click", () => {
      this.updateAndEmitSettings({
        ...this.settings,
        enabled: !this.settings.enabled,
      });
    });
    controls.insertBefore(btn, controls.firstChild);
    this.syncToggleButton();
  }

  private syncToggleButton(): void {
    const btn = this.deps.doc.getElementById(TOGGLE_BTN_ID);
    if (!btn) return;
    btn.setAttribute("aria-pressed", String(this.settings.enabled));
    btn.style.opacity = this.settings.enabled ? "1" : "0.5";
  }

  private applyEnrichedResponse(data: EnrichResponse): void {
    for (const enriched of data.cues) {
      this.enrichedIndices.add(enriched.index);
      const pos = this.indexToPos.get(enriched.index);
      if (pos !== undefined) {
        this.cues[pos] = enriched;
      }
    }
    this.overlay?.setOffline(false);
    this.activeCueIndex = -1;
    this.syncActiveCue();
  }

  private handleSeeked(): void {
    this.syncActiveCue();
    if (!this.video || this.cues.length === 0 || !this.currentVideoId) return;
    const timeMs = Math.round(this.video.currentTime * 1000);
    const idx = findActiveCue(this.cues, timeMs);
    if (idx < 0 || this.enrichedIndices.has(this.cues[idx].index)) return;

    const gen = this.navGeneration;
    const videoId = this.currentVideoId;
    const microBatch = this.cues
      .slice(idx, Math.min(this.cues.length, idx + FIRST_ENRICH_WINDOW_SIZE))
      .filter((cue) => !this.enrichedIndices.has(cue.index))
      .map((cue) => ({
        index: cue.index,
        start_ms: cue.start_ms,
        end_ms: cue.end_ms,
        text_de: cue.text_de,
        text_en: cue.text_en,
        text_vi: cue.text_vi,
        source_lang: cue.source_lang,
      }));
    if (microBatch.length === 0) return;

    void this.deps
      .sendMessage({
        type: "ENRICH_CUES",
        backendUrl: this.settings.backendUrl,
        videoId,
        videoTitle: this.getCleanVideoTitle(),
        includeTranslations: true,
        cues: microBatch,
      })
      .then((res) => {
        if (this.destroyed || gen !== this.navGeneration) return;
        if (res.ok) {
          this.applyEnrichedResponse(res.data as EnrichResponse);
        }
      });
  }

  private syncActiveCue(): void {
    if (!this.video || !this.overlay) return;
    const timeMs = Math.round(this.video.currentTime * 1000);
    const idx = findActiveCue(this.cues, timeMs);
    if (idx === this.activeCueIndex) return;
    this.activeCueIndex = idx;
    if (idx >= 0) {
      this.lastCue = this.cues[idx];
    }
    this.overlay.renderCue(idx >= 0 ? this.cues[idx] : null);
  }

  private handleTokenInspect(): void {
    if (this.isInspectingWord) return;
    this.isInspectingWord = true;
    if (!this.settings.autoPauseOnLookup || !this.video) return;
    if (!this.video.paused) {
      this.pausedByExtension = true;
      this.video.pause();
    } else {
      this.pausedByExtension = false;
    }
  }

  private handleInspectorClose(): void {
    this.isInspectingWord = false;
    if (!this.pausedByExtension || !this.video) return;
    this.pausedByExtension = false;
    void this.video.play();
  }

  private async handleSpeak(text: string, rate = 1.0): Promise<void> {
    await speakGermanWithFallback(text, rate, {
      sendMessage: this.deps.sendMessage,
      backendUrl: this.settings.backendUrl,
      playAudioBase64: this.deps.playAudioBase64,
    });
  }

  private async handleSaveStudyCard(
    card: HabitQuizCard,
  ): Promise<{ already_saved: boolean }> {
    const response = await this.deps.sendMessage({
      type: "SAVE_VOCAB",
      backendUrl: this.settings.backendUrl,
      payload: {
        lemma: card.lemma,
        article: card.article,
        plural: card.plural,
        en: card.en,
        vi: card.vi,
        example_de: card.example_de,
        example_en: card.example_en,
        example_vi: card.example_vi,
        stage_code: card.stage_code,
      },
    });
    if (!response.ok) {
      throw new Error(response.error);
    }
    const data = response.data as SaveVocabResponse;
    return { already_saved: data.already_saved };
  }

  private advanceStudyCard(): void {
    if (this.studyDeck.length === 0) {
      this.studyDeck = buildOfflineQuizCards(6);
      this.studyIndex = 0;
    } else {
      this.studyIndex = (this.studyIndex + 1) % this.studyDeck.length;
    }
    this.overlay?.setStudyMode(this.studyDeck[this.studyIndex]);
  }

  private clearNoSubsTimer(): void {
    if (this.noSubsTimer !== null) {
      clearTimeout(this.noSubsTimer);
      this.noSubsTimer = null;
    }
  }

  private scheduleNoSubsStudyMode(gen: number): void {
    this.clearNoSubsTimer();
    const delay = this.deps.noSubsDelayMs ?? DEFAULT_NO_SUBS_DELAY_MS;
    this.noSubsTimer = setTimeout(() => {
      this.noSubsTimer = null;
      if (
        this.destroyed ||
        gen !== this.navGeneration ||
        this.hasRenderableSubtitles ||
        this.cues.length > 0
      ) {
        return;
      }
      void this.activateNoSubsStudyMode(gen);
    }, delay);
  }

  private async activateNoSubsStudyMode(gen: number): Promise<void> {
    let cards: HabitQuizCard[] = [];
    try {
      const res = await this.deps.sendMessage({
        type: "FETCH_HABIT_QUIZ",
        backendUrl: this.settings.backendUrl,
        limit: 6,
      });
      if (res.ok) {
        const data = res.data as HabitQuizResponse;
        if (Array.isArray(data.cards) && data.cards.length > 0) {
          cards = data.cards;
        }
      }
    } catch {
      // Fallback below
    }
    if (
      this.destroyed ||
      gen !== this.navGeneration ||
      this.hasRenderableSubtitles ||
      this.cues.length > 0
    ) {
      return;
    }
    this.studyDeck = cards.length > 0 ? cards : buildOfflineQuizCards(6);
    this.studyIndex = 0;
    this.syncNativeCaptionVisibility();
    this.overlay?.setStudyMode(this.studyDeck[0]);
  }

  private async handleLookupWord(
    token: AnnotatedToken,
    cue: EnrichedCue,
  ): Promise<WordLookupResponse | null> {
    const response = await this.deps.sendMessage({
      type: "LOOKUP_WORD",
      backendUrl: this.settings.backendUrl,
      word: token.is_noun ? token.lemma || token.text : token.text,
      sentence_de: cue.text_de,
      sentence_en: cue.text_en,
      sentence_vi: cue.text_vi,
    });
    if (!response.ok) return null;
    return response.data as WordLookupResponse;
  }

  private async handleSaveVocab(
    token: AnnotatedToken,
    cue: EnrichedCue,
  ): Promise<{ already_saved: boolean }> {
    const response = await this.deps.sendMessage({
      type: "SAVE_VOCAB",
      backendUrl: this.settings.backendUrl,
      payload: {
        lemma: token.lemma || token.text,
        article: token.article || "",
        plural: token.plural || "",
        en: token.en || "",
        vi: token.vi || "",
        example_de: cue.text_de,
        example_en: cue.text_en,
        example_vi: cue.text_vi,
      },
    });
    if (!response.ok) {
      throw new Error(response.error);
    }
    const data = response.data as SaveVocabResponse;
    return { already_saved: data.already_saved };
  }

  private startLiveObserver(gen: number): void {
    this.stopLiveObserver();
    if (!this.player) {
      this.pendingLiveObserverGen = gen;
      return;
    }
    const target =
      this.player.querySelector(".ytp-caption-window-container") ?? this.player;
    if (!target || typeof MutationObserver === "undefined") return;

    const debounceMs = this.deps.liveDebounceMs ?? 180;

    this.liveObserver = new MutationObserver(() => {
      if (this.destroyed || gen !== this.navGeneration || !this.player) return;
      if (this.liveDebounceTimer !== null) {
        clearTimeout(this.liveDebounceTimer);
      }
      this.liveDebounceTimer = setTimeout(() => {
        this.liveDebounceTimer = null;
        if (this.destroyed || gen !== this.navGeneration || !this.player) {
          return;
        }
        const segments = Array.from(
          this.player.querySelectorAll(".ytp-caption-segment"),
        )
          .map((el) => el.textContent?.trim() ?? "")
          .filter(Boolean);
        const liveText = normalizeLiveCaptionText(segments.join(" "));
        if (!liveText) {
          if (this.lastLiveText) {
            this.lastLiveText = "";
            this.liveRequestSeq += 1;
            this.overlay?.renderCue(null);
          }
          return;
        }
        if (liveText === this.lastLiveText) return;
        this.lastLiveText = liveText;
        this.clearNoSubsTimer();

        const reqSeq = ++this.liveRequestSeq;
        const timeMs = Math.round((this.video?.currentTime ?? 0) * 1000);
        const cue: AlignedCue = {
          index: 0,
          start_ms: timeMs,
          end_ms: timeMs + 3500,
          text_de: liveText,
          text_en: "",
          text_vi: "",
          source_lang: "auto",
        };
        const fallbackLive = toFallbackEnriched([cue])[0];
        this.hasRenderableSubtitles = true;
        this.lastCue = fallbackLive;
        this.syncNativeCaptionVisibility();

        void this.deps
          .sendMessage({
            type: "ENRICH_CUES",
            backendUrl: this.settings.backendUrl,
            videoId: this.currentVideoId,
            videoTitle: this.getCleanVideoTitle(),
            includeTranslations: true,
            cues: [cue],
          })
          .then((res) => {
            if (
              this.destroyed ||
              gen !== this.navGeneration ||
              reqSeq !== this.liveRequestSeq
            ) {
              return;
            }
            if (res.ok) {
              const data = res.data as EnrichResponse;
              const enrichedLive = data.cues[0] ?? fallbackLive;
              this.lastCue = enrichedLive;
              this.overlay?.setOffline(false);
              this.overlay?.renderCue(enrichedLive);
            } else {
              this.overlay?.setOffline(Boolean(res.offline));
              this.overlay?.renderCue(fallbackLive);
            }
          });
      }, debounceMs);
    });

    this.liveObserver.observe(target, {
      childList: true,
      subtree: true,
      characterData: true,
    });
  }

  private stopLiveObserver(): void {
    if (this.liveDebounceTimer !== null) {
      clearTimeout(this.liveDebounceTimer);
      this.liveDebounceTimer = null;
    }
    this.liveRequestSeq += 1;
    if (this.liveObserver) {
      this.liveObserver.disconnect();
      this.liveObserver = null;
    }
  }
}
