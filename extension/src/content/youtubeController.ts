import { SubtitleOverlay } from "../overlay/SubtitleOverlay";
import type {
  AlignedCue,
  AnnotatedToken,
  BackgroundRequest,
  BackgroundResponse,
  EnrichResponse,
  EnrichedCue,
  ExtensionSettings,
  OverlayFontSize,
  RawCue,
  SaveVocabResponse,
  SubtitlePlacement,
  WordLookupResponse,
} from "../types";
import {
  alignAnyPrimaryTrack,
  extractCaptionTracksFromHtml,
  findActiveCue,
  normalizeLiveCaptionText,
  parseJson3Captions,
  parseXmlCaptions,
  selectPreferredTracks,
  type CaptionTrackInfo,
} from "../youtube/captionExtractor";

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
}

const STYLE_ID = "dc-native-caption-style";
const HIDE_CLASS = "dc-hide-native-captions";
const TOGGLE_BTN_ID = "dc-yt-toggle-btn";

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
    translation_source: cue.text_en || cue.text_vi ? "youtube" : "none",
    tokens: [],
  }));
}

export async function defaultPlayAudioBase64(
  audioBase64: string,
  mimeType: string,
): Promise<void> {
  const binary = atob(audioBase64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const audio = new Audio(url);
  let revoked = false;
  const revoke = () => {
    if (revoked) return;
    revoked = true;
    URL.revokeObjectURL(url);
  };
  audio.addEventListener("ended", revoke, { once: true });
  audio.addEventListener("error", revoke, { once: true });
  try {
    await audio.play();
  } catch (err) {
    revoke();
    throw err;
  }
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
  private currentVideoId: string | null = null;
  private navGeneration = 0;
  private pausedByExtension = false;
  private liveObserver: MutationObserver | null = null;
  private themeObserver: MutationObserver | null = null;
  private liveDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  private liveRequestSeq = 0;
  private lastLiveText = "";
  private urlPollTimer: number | null = null;
  private destroyed = false;

  private readonly onTimeUpdate = () => this.syncActiveCue();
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

    const key = e.key.toLowerCase();
    if (key === "d") {
      e.preventDefault();
      this.updateAndEmitSettings({
        ...this.settings,
        enabled: !this.settings.enabled,
      });
    } else if (key === "a") {
      e.preventDefault();
      this.updateAndEmitSettings({
        ...this.settings,
        showAllArticles: !this.settings.showAllArticles,
      });
    } else if (key === "p") {
      e.preventDefault();
      const order: SubtitlePlacement[] = ["below", "side", "overlay"];
      const next =
        order[(order.indexOf(this.settings.placement) + 1) % order.length];
      this.updateAndEmitSettings({
        ...this.settings,
        placement: next,
      });
    } else if (e.key === "ArrowLeft") {
      if (this.replayCurrentCue()) {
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

    // Fallback poll for SPA URL changes when yt-navigate-finish is skipped
    this.urlPollTimer = this.deps.win.setInterval(() => {
      this.attachToPlayer();
      this.syncMountPlacement();
      const nextId = parseVideoIdFromLocation(this.deps.win.location);
      if (nextId && nextId !== this.currentVideoId) {
        void this.handleNavigate(nextId);
      }
    }, 1000);

    const initialId = parseVideoIdFromLocation(this.deps.win.location);
    if (initialId) {
      void this.handleNavigate(initialId);
    }
  }

  applySettings(settings: ExtensionSettings): void {
    this.settings = { ...settings };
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
    this.lastLiveText = "";
    this.stopLiveObserver();
    this.pausedByExtension = false;
    this.overlay?.closeInspector();
    this.overlay?.clearHistory();
    this.overlay?.renderCue(null);
    this.syncMountPlacement();

    if (!videoId) return;
    this.attachToPlayer();

    let aligned: AlignedCue[] = [];
    try {
      const fetchHtml =
        this.deps.fetchPageHtml ??
        ((id: string) =>
          fetch(`https://www.youtube.com/watch?v=${encodeURIComponent(id)}`, {
            credentials: "include",
          }).then((r) => r.text()));

      const html = await fetchHtml(videoId);
      if (this.destroyed || gen !== this.navGeneration) return;

      const tracks = extractCaptionTracksFromHtml(html);
      const selected = selectPreferredTracks(tracks);
      if (!selected.de && !selected.en && !selected.vi) {
        this.startLiveObserver(gen);
        return;
      }

      const fetchTrack =
        this.deps.fetchTrackText ??
        ((track: CaptionTrackInfo) =>
          fetch(appendJson3Format(track.baseUrl), {
            credentials: "include",
          }).then((r) => r.text()));

      const [deRaw, viRaw, enRaw] = await Promise.all([
        selected.de
          ? fetchTrack(selected.de).catch(() => "")
          : Promise.resolve(""),
        selected.vi
          ? fetchTrack(selected.vi).catch(() => "")
          : Promise.resolve(""),
        selected.en
          ? fetchTrack(selected.en).catch(() => "")
          : Promise.resolve(""),
      ]);
      if (this.destroyed || gen !== this.navGeneration) return;

      aligned = alignAnyPrimaryTrack(
        parseTrackPayload(deRaw),
        parseTrackPayload(viRaw),
        parseTrackPayload(enRaw),
      );
    } catch {
      if (this.destroyed || gen !== this.navGeneration) return;
      this.startLiveObserver(gen);
      return;
    }

    if (aligned.length === 0) {
      this.startLiveObserver(gen);
      return;
    }

    // Show raw cues immediately while Local Brain enriches
    this.cues = toFallbackEnriched(aligned);
    this.syncActiveCue();

    const response = await this.deps.sendMessage({
      type: "ENRICH_CUES",
      backendUrl: this.settings.backendUrl,
      videoId,
      videoTitle: this.getCleanVideoTitle(),
      includeTranslations: true,
      cues: aligned,
    });
    if (this.destroyed || gen !== this.navGeneration) return;

    if (response.ok) {
      const data = response.data as EnrichResponse;
      this.cues = data.cues;
      this.overlay?.setOffline(false);
    } else if (response.offline) {
      this.overlay?.setOffline(true);
    }
    this.activeCueIndex = -1;
    this.syncActiveCue();
  }

  destroy(): void {
    this.destroyed = true;
    this.navGeneration += 1;
    this.stopLiveObserver();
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

  private attachToPlayer(): void {
    const player = this.deps.doc.getElementById("movie_player");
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
        onTokenInspect: () => this.handleTokenInspect(),
        onInspectorClose: () => this.handleInspectorClose(),
        onSpeak: (text, rate) => this.handleSpeak(text, rate),
        onLookupWord: (token, cue) => this.handleLookupWord(token, cue),
        onSaveVocab: (token, cue) => this.handleSaveVocab(token, cue),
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
      this.video = video;
      this.video.addEventListener("timeupdate", this.onTimeUpdate);
    }

    this.syncMountPlacement();
    this.syncNativeCaptionVisibility();
    this.ensureToggleButton();
  }

  private syncNativeCaptionVisibility(): void {
    if (!this.player) return;
    const shouldHide =
      this.settings.enabled && this.settings.hideNativeCaptions;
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
    if (!this.settings.autoPauseOnLookup || !this.video) return;
    if (!this.video.paused) {
      this.pausedByExtension = true;
      this.video.pause();
    } else {
      this.pausedByExtension = false;
    }
  }

  private handleInspectorClose(): void {
    if (!this.pausedByExtension || !this.video) return;
    this.pausedByExtension = false;
    void this.video.play();
  }

  private async handleSpeak(text: string, rate = 1.0): Promise<void> {
    const response = await this.deps.sendMessage({
      type: "SPEAK_TTS",
      backendUrl: this.settings.backendUrl,
      text,
      rate,
    });
    if (!response.ok) return;
    const data = response.data as { audioBase64: string; mimeType: string };
    const playFn = this.deps.playAudioBase64 ?? defaultPlayAudioBase64;
    await playFn(data.audioBase64, data.mimeType);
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
    const target =
      this.player?.querySelector(".ytp-caption-window-container") ??
      this.player;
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
        if (!liveText || liveText === this.lastLiveText) return;
        this.lastLiveText = liveText;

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
              this.overlay?.setOffline(false);
              this.overlay?.renderCue(
                data.cues[0] ?? toFallbackEnriched([cue])[0],
              );
            } else {
              this.overlay?.setOffline(Boolean(res.offline));
              this.overlay?.renderCue(toFallbackEnriched([cue])[0]);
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
