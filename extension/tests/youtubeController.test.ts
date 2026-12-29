import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  defaultPlayAudioBase64,
  YouTubeSubtitleController,
} from "../src/content/youtubeController";
import {
  DEFAULT_SETTINGS,
  type BackgroundRequest,
  type BackgroundResponse,
  type EnrichedCue,
} from "../src/types";

function makeEnrichedCue(
  text_de: string,
  start_ms = 1000,
  end_ms = 4000,
): EnrichedCue {
  return {
    index: 0,
    start_ms,
    end_ms,
    text_de,
    text_en: `EN: ${text_de}`,
    text_vi: `VI: ${text_de}`,
    tokens: [
      {
        text: "Buch",
        is_noun: true,
        lemma: "Buch",
        article: "das",
        plural: "die Bücher",
        omitted_article: true,
        grammar_role: "noun",
        en: "book",
        vi: "quyển sách",
      },
    ],
  };
}

function setupYouTubeDom() {
  document.body.innerHTML = `
    <div id="movie_player">
      <video></video>
      <div class="ytp-caption-window-container">
        <span class="ytp-caption-segment"></span>
      </div>
      <div class="ytp-chrome-bottom">
        <div class="ytp-right-controls"></div>
      </div>
    </div>
  `;
  const video = document.querySelector("video") as HTMLVideoElement;
  let paused = false;
  let currentTime = 2;
  const pauseSpy = vi.fn(() => {
    paused = true;
  });
  const playSpy = vi.fn(() => {
    paused = false;
    return Promise.resolve();
  });
  Object.defineProperty(video, "paused", {
    get: () => paused,
    configurable: true,
  });
  Object.defineProperty(video, "currentTime", {
    get: () => currentTime,
    set: (v: number) => {
      currentTime = v;
    },
    configurable: true,
  });
  video.pause = pauseSpy;
  video.play = playSpy;

  return {
    player: document.querySelector("#movie_player") as HTMLElement,
    video,
    pauseSpy,
    playSpy,
    setPaused: (value: boolean) => {
      paused = value;
    },
  };
}

describe("YouTubeSubtitleController", () => {
  beforeEach(() => {
    document.head.innerHTML = "";
    document.body.innerHTML = "";
  });

  it("auto-pauses playing video on noun inspect and resumes on close, never unpausing user-paused video", async () => {
    const { player, video, pauseSpy, playSpy, setPaused } = setupYouTubeDom();
    const tracksHtml = `<script>var ytInitialPlayerResponse={"captionTracks":[{"baseUrl":"https://www.youtube.com/api/timedtext?lang=de","languageCode":"de"}]};</script>`;
    const json3 = JSON.stringify({
      events: [{ tStartMs: 1000, dDurationMs: 3000, segs: [{ utf8: "Buch" }] }],
    });

    const controller = new YouTubeSubtitleController({
      doc: document,
      win: window,
      initialSettings: DEFAULT_SETTINGS,
      onSettingsChange: vi.fn(),
      fetchPageHtml: vi.fn().mockResolvedValue(tracksHtml),
      fetchTrackText: vi.fn().mockResolvedValue(json3),
      sendMessage: vi.fn().mockResolvedValue({
        ok: true,
        data: {
          video_id: "vid1",
          gemini_enabled: false,
          cues: [makeEnrichedCue("Buch")],
        },
      } satisfies BackgroundResponse),
    });

    controller.start();
    await controller.handleNavigate("vid1");
    video.dispatchEvent(new Event("timeupdate"));

    const host = player.querySelector("[data-dc-overlay]") as HTMLElement;
    expect(host?.shadowRoot).not.toBeNull();

    // Case 1: video was playing -> pause on click, resume on Escape
    setPaused(false);
    (
      host.shadowRoot!.querySelector(".dc-token-noun") as HTMLButtonElement
    ).click();
    expect(pauseSpy).toHaveBeenCalledTimes(1);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(playSpy).toHaveBeenCalledTimes(1);

    // Case 2: video was already paused by user -> stay paused on close
    pauseSpy.mockClear();
    playSpy.mockClear();
    setPaused(true);
    (
      host.shadowRoot!.querySelector(".dc-token-noun") as HTMLButtonElement
    ).click();
    expect(pauseSpy).not.toHaveBeenCalled();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(playSpy).not.toHaveBeenCalled();

    controller.destroy();
  });

  it("ignores stale ENRICH_CUES responses after SPA navigation to a new video", async () => {
    const { player, video } = setupYouTubeDom();
    let resolveVideoA!: (value: BackgroundResponse) => void;
    const videoAPromise = new Promise<BackgroundResponse>((resolve) => {
      resolveVideoA = resolve;
    });

    const tracksHtml = `<script>var ytInitialPlayerResponse={"captionTracks":[{"baseUrl":"https://www.youtube.com/api/timedtext?lang=de","languageCode":"de"}]};</script>`;
    const json3 = JSON.stringify({
      events: [{ tStartMs: 1000, dDurationMs: 3000, segs: [{ utf8: "Cue" }] }],
    });

    const sendMessage = vi.fn().mockImplementation((msg: BackgroundRequest) => {
      if (msg.type === "ENRICH_CUES" && msg.videoId === "videoA") {
        return videoAPromise;
      }
      return Promise.resolve({
        ok: true,
        data: {
          video_id: "videoB",
          gemini_enabled: false,
          cues: [makeEnrichedCue("VideoB")],
        },
      } satisfies BackgroundResponse);
    });

    const controller = new YouTubeSubtitleController({
      doc: document,
      win: window,
      initialSettings: DEFAULT_SETTINGS,
      onSettingsChange: vi.fn(),
      fetchPageHtml: vi.fn().mockResolvedValue(tracksHtml),
      fetchTrackText: vi.fn().mockResolvedValue(json3),
      sendMessage,
    });

    controller.start();
    const navA = controller.handleNavigate("videoA");
    // Allow microtasks to kick off videoA's ENRICH_CUES request
    await Promise.resolve();
    await Promise.resolve();

    await controller.handleNavigate("videoB");
    video.dispatchEvent(new Event("timeupdate"));

    // Resolve stale videoA response late
    resolveVideoA({
      ok: true,
      data: {
        video_id: "videoA",
        gemini_enabled: false,
        cues: [makeEnrichedCue("STALE_VIDEO_A")],
      },
    });
    await navA;
    video.dispatchEvent(new Event("timeupdate"));

    const host = player.querySelector("[data-dc-overlay]") as HTMLElement;
    expect(host.shadowRoot!.querySelector(".dc-line-en")?.textContent).toBe(
      "EN: VideoB",
    );
    expect(host.shadowRoot!.textContent).not.toContain("STALE_VIDEO_A");

    controller.destroy();
  });

  it("hides native captions ONLY when enabled, hideNativeCaptions, and renderable subtitles exist (#7)", async () => {
    const { player, video } = setupYouTubeDom();
    const tracksHtml = `<script>var ytInitialPlayerResponse={"captionTracks":[{"baseUrl":"https://www.youtube.com/api/timedtext?lang=de","languageCode":"de"}]};</script>`;
    const json3 = JSON.stringify({
      events: [{ tStartMs: 1000, dDurationMs: 3000, segs: [{ utf8: "Buch" }] }],
    });
    const controller = new YouTubeSubtitleController({
      doc: document,
      win: window,
      initialSettings: {
        ...DEFAULT_SETTINGS,
        enabled: true,
        hideNativeCaptions: true,
      },
      onSettingsChange: vi.fn(),
      fetchPageHtml: vi.fn().mockResolvedValue(tracksHtml),
      fetchTrackText: vi.fn().mockResolvedValue(json3),
      sendMessage: vi.fn().mockResolvedValue({
        ok: true,
        data: {
          video_id: "vid-hide",
          gemini_enabled: false,
          cues: [makeEnrichedCue("Buch")],
        },
      } satisfies BackgroundResponse),
    });

    controller.start();
    // Zero captions yet -> must NOT hide native captions
    expect(player.classList.contains("dc-hide-native-captions")).toBe(false);

    await controller.handleNavigate("vid-hide");
    video.dispatchEvent(new Event("timeupdate"));
    expect(player.classList.contains("dc-hide-native-captions")).toBe(true);

    controller.applySettings({ ...DEFAULT_SETTINGS, enabled: false });
    expect(player.classList.contains("dc-hide-native-captions")).toBe(false);

    controller.destroy();
  });

  it("falls back to live DOM .ytp-caption-segment mutations when captionTracks is empty", async () => {
    const { player } = setupYouTubeDom();
    const sendMessage = vi.fn().mockResolvedValue({
      ok: true,
      data: {
        video_id: "live1",
        gemini_enabled: false,
        cues: [makeEnrichedCue("Live Satz")],
      },
    } satisfies BackgroundResponse);

    const controller = new YouTubeSubtitleController({
      doc: document,
      win: window,
      initialSettings: DEFAULT_SETTINGS,
      onSettingsChange: vi.fn(),
      fetchPageHtml: vi.fn().mockResolvedValue("<html>no tracks</html>"),
      fetchTrackText: vi.fn().mockResolvedValue(""),
      sendMessage,
      liveDebounceMs: 0,
    });

    controller.start();
    await controller.handleNavigate("live1");

    const seg = player.querySelector(".ytp-caption-segment") as HTMLElement;
    seg.textContent = "Live Satz";
    await new Promise((r) => setTimeout(r, 20));

    expect(sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "ENRICH_CUES",
        cues: [expect.objectContaining({ text_de: "Live Satz" })],
      }),
    );

    const host = player.querySelector("[data-dc-overlay]") as HTMLElement;
    expect(host.shadowRoot!.querySelector(".dc-line-vi")?.textContent).toBe(
      "VI: Live Satz",
    );

    controller.destroy();
  });

  it("handles Alt+D, Alt+A, and Alt+ArrowLeft keyboard shortcuts", async () => {
    const { video } = setupYouTubeDom();
    video.currentTime = 3.2;
    const onSettingsChange = vi.fn();
    const tracksHtml = `<script>var ytInitialPlayerResponse={"captionTracks":[{"baseUrl":"https://www.youtube.com/api/timedtext?lang=de","languageCode":"de"}]};</script>`;
    const json3 = JSON.stringify({
      events: [{ tStartMs: 1000, dDurationMs: 4000, segs: [{ utf8: "Buch" }] }],
    });

    const controller = new YouTubeSubtitleController({
      doc: document,
      win: window,
      initialSettings: DEFAULT_SETTINGS,
      onSettingsChange,
      fetchPageHtml: vi.fn().mockResolvedValue(tracksHtml),
      fetchTrackText: vi.fn().mockResolvedValue(json3),
      sendMessage: vi.fn().mockResolvedValue({
        ok: true,
        data: {
          video_id: "vid1",
          gemini_enabled: false,
          cues: [makeEnrichedCue("Buch", 1000, 5000)],
        },
      } satisfies BackgroundResponse),
    });

    controller.start();
    await controller.handleNavigate("vid1");
    video.dispatchEvent(new Event("timeupdate"));

    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "d", altKey: true }),
    );
    expect(onSettingsChange).toHaveBeenCalledWith(
      expect.objectContaining({ enabled: false }),
    );

    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "a", altKey: true }),
    );
    expect(onSettingsChange).toHaveBeenCalledWith(
      expect.objectContaining({ showAllArticles: true }),
    );

    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowLeft", altKey: true }),
    );
    expect(video.currentTime).toBeCloseTo(1.0, 2);

    controller.destroy();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("debounces live caption mutations, drops stale live responses, and cancels pending timer on destroy", async () => {
    vi.useFakeTimers();
    const { player } = setupYouTubeDom();

    const pending: Array<(res: BackgroundResponse) => void> = [];
    const sendMessage = vi.fn().mockImplementation(
      () =>
        new Promise<BackgroundResponse>((resolve) => {
          pending.push(resolve);
        }),
    );

    const controller = new YouTubeSubtitleController({
      doc: document,
      win: window,
      initialSettings: DEFAULT_SETTINGS,
      onSettingsChange: vi.fn(),
      fetchPageHtml: vi.fn().mockResolvedValue("<html>no tracks</html>"),
      fetchTrackText: vi.fn().mockResolvedValue(""),
      sendMessage,
      liveDebounceMs: 180,
    });

    controller.start();
    await controller.handleNavigate("live-debounce");

    const seg = player.querySelector(".ytp-caption-segment") as HTMLElement;

    // Two rapid mutations within 50ms collapse into a single ENRICH_CUES call
    seg.textContent = "Ich";
    await Promise.resolve();
    vi.advanceTimersByTime(50);
    seg.textContent = "Ich trinke Kaffee";
    await Promise.resolve();
    vi.advanceTimersByTime(179);
    expect(sendMessage).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "ENRICH_CUES",
        cues: [expect.objectContaining({ text_de: "Ich trinke Kaffee" })],
      }),
    );

    // Emit a newer live caption request while request 1 is still in flight
    seg.textContent = "Ich trinke Tee";
    await Promise.resolve();
    vi.advanceTimersByTime(180);
    expect(sendMessage).toHaveBeenCalledTimes(2);

    // Resolve request 2 first, then stale request 1
    pending[1]({
      ok: true,
      data: {
        video_id: "live-debounce",
        gemini_enabled: false,
        cues: [makeEnrichedCue("Ich trinke Tee")],
      },
    });
    await Promise.resolve();
    await Promise.resolve();

    pending[0]({
      ok: true,
      data: {
        video_id: "live-debounce",
        gemini_enabled: false,
        cues: [makeEnrichedCue("STALE_KAFFEE")],
      },
    });
    await Promise.resolve();
    await Promise.resolve();

    const host = player.querySelector("[data-dc-overlay]") as HTMLElement;
    expect(host.shadowRoot!.querySelector(".dc-line-vi")?.textContent).toBe(
      "VI: Ich trinke Tee",
    );
    expect(host.shadowRoot!.textContent).not.toContain("STALE_KAFFEE");

    // Emit another mutation and destroy before debounce fires -> no orphan request
    seg.textContent = "Nach Destroy";
    await Promise.resolve();
    controller.destroy();
    vi.advanceTimersByTime(500);
    expect(sendMessage).toHaveBeenCalledTimes(2);
  });

  it("revokes blob URL when audio.play() rejects in defaultPlayAudioBase64", async () => {
    const createSpy = vi.fn(() => "blob:mock-audio-url");
    const revokeSpy = vi.fn();
    vi.stubGlobal("URL", {
      createObjectURL: createSpy,
      revokeObjectURL: revokeSpy,
    });

    class FakeAudio extends EventTarget {
      play = vi.fn(() => Promise.reject(new Error("autoplay blocked")));
    }
    vi.stubGlobal("Audio", FakeAudio);

    await expect(
      defaultPlayAudioBase64(btoa("wav"), "audio/wav"),
    ).rejects.toThrow("autoplay blocked");
    expect(createSpy).toHaveBeenCalledTimes(1);
    expect(revokeSpy).toHaveBeenCalledTimes(1);
    expect(revokeSpy).toHaveBeenCalledWith("blob:mock-audio-url");
  });

  it("mounts below video by default, switches to side panel, cycles with Alt+P, and clears history on navigate", async () => {
    const { video } = setupYouTubeDom();
    const below = document.createElement("div");
    below.id = "below";
    const title = document.createElement("h1");
    title.textContent = "Video Title";
    below.appendChild(title);
    document.body.appendChild(below);

    const secondaryInner = document.createElement("div");
    secondaryInner.id = "secondary-inner";
    document.body.appendChild(secondaryInner);

    let currentSettings = { ...DEFAULT_SETTINGS };
    const onSettingsChange = vi.fn((next) => {
      currentSettings = next;
    });

    const tracksHtml = `<script>var ytInitialPlayerResponse={"captionTracks":[{"baseUrl":"https://www.youtube.com/api/timedtext?lang=de","languageCode":"de"}]};</script>`;
    const json3 = JSON.stringify({
      events: [{ tStartMs: 1000, dDurationMs: 3000, segs: [{ utf8: "Buch" }] }],
    });

    const controller = new YouTubeSubtitleController({
      doc: document,
      win: window,
      initialSettings: currentSettings,
      onSettingsChange,
      fetchPageHtml: vi.fn().mockResolvedValue(tracksHtml),
      fetchTrackText: vi.fn().mockResolvedValue(json3),
      sendMessage: vi.fn().mockResolvedValue({
        ok: true,
        data: {
          video_id: "vid1",
          gemini_enabled: false,
          cues: [makeEnrichedCue("Buch", 1000, 4000)],
        },
      } satisfies BackgroundResponse),
    });

    controller.start();
    const host = document.querySelector("[data-dc-overlay]") as HTMLElement;
    expect(host.parentElement).toBe(below);
    expect(below.firstElementChild).toBe(host);
    expect(host.getAttribute("data-mode")).toBe("below");
    expect(host.getAttribute("data-theme")).toBe("light");

    // Dark attribute sync via MutationObserver
    document.documentElement.setAttribute("dark", "");
    await Promise.resolve();
    expect(host.getAttribute("data-theme")).toBe("dark");
    document.documentElement.removeAttribute("dark");
    await Promise.resolve();
    expect(host.getAttribute("data-theme")).toBe("light");

    // Render cue, then gap leaves stale cue; navigate clears history
    await controller.handleNavigate("vid1");
    video.currentTime = 2;
    video.dispatchEvent(new Event("timeupdate"));
    video.currentTime = 10;
    video.dispatchEvent(new Event("timeupdate"));
    expect(host.shadowRoot!.querySelector(".dc-cue-stale")).not.toBeNull();

    // Alt+P cycles below -> side -> overlay -> below
    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "p", altKey: true }),
    );
    expect(onSettingsChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ placement: "side" }),
    );
    expect(host.parentElement).toBe(secondaryInner);
    expect(host.getAttribute("data-mode")).toBe("side");

    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "p", altKey: true }),
    );
    expect(onSettingsChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ placement: "overlay" }),
    );
    expect(host.parentElement?.id).toBe("movie_player");
    expect(host.getAttribute("data-mode")).toBe("overlay");
    expect(host.getAttribute("data-theme")).toBe("dark");

    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "p", altKey: true }),
    );
    expect(onSettingsChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ placement: "below" }),
    );
    expect(host.parentElement).toBe(below);
    expect(host.getAttribute("data-mode")).toBe("below");

    // Navigating to a video with no captions clears previous video's stale cue
    await controller.handleNavigate(null);
    expect(host.shadowRoot!.querySelector(".dc-cue-stale")).toBeNull();
    expect(host.shadowRoot!.querySelector(".dc-empty-hint")).not.toBeNull();

    controller.destroy();
  });

  it("falls back to overlay on missing #below, /shorts/, and fullscreenchange, then restores dock", () => {
    const { player } = setupYouTubeDom();
    const originalPath = window.location.pathname;

    const controller = new YouTubeSubtitleController({
      doc: document,
      win: window,
      initialSettings: { ...DEFAULT_SETTINGS, placement: "below" },
      onSettingsChange: vi.fn(),
      fetchPageHtml: vi.fn().mockResolvedValue(""),
      fetchTrackText: vi.fn().mockResolvedValue(""),
      sendMessage: vi.fn().mockResolvedValue({ ok: false, error: "off" }),
    });

    // Missing #below -> overlay fallback
    controller.start();
    const host = document.querySelector("[data-dc-overlay]") as HTMLElement;
    expect(host.parentElement).toBe(player);
    expect(host.getAttribute("data-mode")).toBe("overlay");
    expect(host.getAttribute("data-theme")).toBe("dark");

    // #below appears -> snaps into #below
    const below = document.createElement("div");
    below.id = "below";
    document.body.appendChild(below);
    controller.applySettings({ ...DEFAULT_SETTINGS, placement: "below" });
    expect(host.parentElement).toBe(below);
    expect(host.getAttribute("data-mode")).toBe("below");

    // Enter fullscreen -> overlay with dark theme
    Object.defineProperty(document, "fullscreenElement", {
      value: player,
      configurable: true,
    });
    document.dispatchEvent(new Event("fullscreenchange"));
    expect(host.parentElement).toBe(player);
    expect(host.getAttribute("data-mode")).toBe("overlay");
    expect(host.getAttribute("data-theme")).toBe("dark");

    // Exit fullscreen -> restores #below
    Object.defineProperty(document, "fullscreenElement", {
      value: null,
      configurable: true,
    });
    document.dispatchEvent(new Event("fullscreenchange"));
    expect(host.parentElement).toBe(below);
    expect(host.getAttribute("data-mode")).toBe("below");

    // Shorts URL -> overlay fallback
    window.history.replaceState({}, "", "/shorts/abc123");
    controller.applySettings({ ...DEFAULT_SETTINGS, placement: "below" });
    expect(host.parentElement).toBe(player);
    expect(host.getAttribute("data-mode")).toBe("overlay");

    window.history.replaceState({}, "", originalPath);
    controller.destroy();
  });

  it("handles English-only video tracks by aligning with source_lang 'en' and sending ENRICH_CUES", async () => {
    const { player, video } = setupYouTubeDom();
    const tracksHtml = `<script>var ytInitialPlayerResponse={"captionTracks":[{"baseUrl":"https://www.youtube.com/api/timedtext?lang=en","languageCode":"en"}]};</script>`;
    const json3 = JSON.stringify({
      events: [
        {
          tStartMs: 1000,
          dDurationMs: 3000,
          segs: [{ utf8: "I drink coffee." }],
        },
      ],
    });
    const sendMessage = vi.fn().mockResolvedValue({
      ok: true,
      data: {
        video_id: "en-vid",
        gemini_enabled: true,
        cues: [makeEnrichedCue("Ich trinke Kaffee.", 1000, 4000)],
      },
    } satisfies BackgroundResponse);

    const controller = new YouTubeSubtitleController({
      doc: document,
      win: window,
      initialSettings: DEFAULT_SETTINGS,
      onSettingsChange: vi.fn(),
      fetchPageHtml: vi.fn().mockResolvedValue(tracksHtml),
      fetchTrackText: vi.fn().mockResolvedValue(json3),
      sendMessage,
    });

    controller.start();
    await controller.handleNavigate("en-vid");
    video.dispatchEvent(new Event("timeupdate"));

    expect(sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "ENRICH_CUES",
        videoId: "en-vid",
        cues: [
          expect.objectContaining({
            text_de: "",
            text_en: "I drink coffee.",
            source_lang: "en",
          }),
        ],
      }),
    );

    const host = player.querySelector("[data-dc-overlay]") as HTMLElement;
    expect(
      host.shadowRoot!.querySelector(".dc-line-de")?.textContent,
    ).toContain("Buch");

    controller.destroy();
  });

  it("normalizes live DOM captions and sends source_lang 'auto'", async () => {
    const { player } = setupYouTubeDom();
    const sendMessage = vi.fn().mockResolvedValue({
      ok: true,
      data: {
        video_id: "live-en",
        gemini_enabled: false,
        cues: [
          {
            index: 0,
            start_ms: 0,
            end_ms: 3500,
            text_de: "",
            text_en: "So today I'm taking Japan's food",
            text_vi: "",
            translation_source: "needs_gemini",
            tokens: [],
          },
        ],
      },
    } satisfies BackgroundResponse);

    const controller = new YouTubeSubtitleController({
      doc: document,
      win: window,
      initialSettings: DEFAULT_SETTINGS,
      onSettingsChange: vi.fn(),
      fetchPageHtml: vi.fn().mockResolvedValue("<html>no tracks</html>"),
      fetchTrackText: vi.fn().mockResolvedValue(""),
      sendMessage,
      liveDebounceMs: 0,
    });

    controller.start();
    await controller.handleNavigate("live-en");

    const seg = player.querySelector(".ytp-caption-segment") as HTMLElement;
    seg.textContent = "So today I ' m taking Japan ' s food";
    await new Promise((r) => setTimeout(r, 20));

    expect(sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "ENRICH_CUES",
        cues: [
          expect.objectContaining({
            text_de: "So today I'm taking Japan's food",
            source_lang: "auto",
          }),
        ],
      }),
    );

    controller.destroy();
  });

  it("steps fontSize across sm -> md -> lg -> xl via docked A+ and A− buttons", () => {
    setupYouTubeDom();
    const below = document.createElement("div");
    below.id = "below";
    document.body.appendChild(below);

    const onSettingsChange = vi.fn();
    const controller = new YouTubeSubtitleController({
      doc: document,
      win: window,
      initialSettings: { ...DEFAULT_SETTINGS, fontSize: "sm" },
      onSettingsChange,
      fetchPageHtml: vi.fn().mockResolvedValue(""),
      fetchTrackText: vi.fn().mockResolvedValue(""),
      sendMessage: vi.fn().mockResolvedValue({ ok: false, error: "off" }),
    });

    controller.start();
    const host = document.querySelector("[data-dc-overlay]") as HTMLElement;
    const root = host.shadowRoot!;

    (root.querySelector(".dc-btn-font-inc") as HTMLButtonElement).click();
    expect(host.getAttribute("data-size")).toBe("md");
    expect(onSettingsChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ fontSize: "md" }),
    );

    (root.querySelector(".dc-btn-font-inc") as HTMLButtonElement).click();
    expect(host.getAttribute("data-size")).toBe("lg");

    (root.querySelector(".dc-btn-font-inc") as HTMLButtonElement).click();
    expect(host.getAttribute("data-size")).toBe("xl");
    expect(onSettingsChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ fontSize: "xl" }),
    );

    (root.querySelector(".dc-btn-font-dec") as HTMLButtonElement).click();
    expect(host.getAttribute("data-size")).toBe("lg");
    expect(onSettingsChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ fontSize: "lg" }),
    );

    controller.destroy();
  });

  it("includes cleaned videoTitle (stripped of ' - YouTube') on track and live ENRICH_CUES", async () => {
    const { player } = setupYouTubeDom();
    document.title = "German Coffee Vlog - YouTube";
    const tracksHtml = `<script>var ytInitialPlayerResponse={"captionTracks":[{"baseUrl":"https://www.youtube.com/api/timedtext?lang=de","languageCode":"de"}]};</script>`;
    const json3 = JSON.stringify({
      events: [{ tStartMs: 1000, dDurationMs: 3000, segs: [{ utf8: "Buch" }] }],
    });
    const sendMessage = vi.fn().mockResolvedValue({
      ok: true,
      data: {
        video_id: "title-vid-1",
        gemini_enabled: false,
        cues: [makeEnrichedCue("Buch")],
      },
    } satisfies BackgroundResponse);

    const controller = new YouTubeSubtitleController({
      doc: document,
      win: window,
      initialSettings: DEFAULT_SETTINGS,
      onSettingsChange: vi.fn(),
      fetchPageHtml: vi.fn().mockResolvedValue(tracksHtml),
      fetchTrackText: vi.fn().mockResolvedValue(json3),
      sendMessage,
      liveDebounceMs: 0,
    });

    controller.start();
    await controller.handleNavigate("title-vid-1");
    expect(sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "ENRICH_CUES",
        videoId: "title-vid-1",
        videoTitle: "German Coffee Vlog",
      }),
    );

    // Live observer path
    sendMessage.mockClear();
    const liveController = new YouTubeSubtitleController({
      doc: document,
      win: window,
      initialSettings: DEFAULT_SETTINGS,
      onSettingsChange: vi.fn(),
      fetchPageHtml: vi.fn().mockResolvedValue("<html>no tracks</html>"),
      fetchTrackText: vi.fn().mockResolvedValue(""),
      sendMessage,
      liveDebounceMs: 0,
    });
    controller.destroy();
    liveController.start();
    await liveController.handleNavigate("title-vid-2");
    const seg = player.querySelector(".ytp-caption-segment") as HTMLElement;
    seg.textContent = "Hallo Berlin";
    await new Promise((r) => setTimeout(r, 20));
    expect(sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "ENRICH_CUES",
        videoId: "title-vid-2",
        videoTitle: "German Coffee Vlog",
      }),
    );
    liveController.destroy();
  });

  it("wires onLookupWord and slow TTS rate=0.75 through background messages", async () => {
    const { player, video } = setupYouTubeDom();
    const tracksHtml = `<script>var ytInitialPlayerResponse={"captionTracks":[{"baseUrl":"https://www.youtube.com/api/timedtext?lang=de","languageCode":"de"}]};</script>`;
    const json3 = JSON.stringify({
      events: [{ tStartMs: 1000, dDurationMs: 3000, segs: [{ utf8: "müde" }] }],
    });
    const sendMessage = vi.fn().mockImplementation((msg: BackgroundRequest) => {
      if (msg.type === "ENRICH_CUES") {
        return Promise.resolve({
          ok: true,
          data: {
            video_id: "lookup-vid",
            gemini_enabled: true,
            cues: [
              {
                index: 0,
                start_ms: 1000,
                end_ms: 4000,
                text_de: "Ich bin müde.",
                text_en: "I am tired.",
                text_vi: "Tôi mệt.",
                tokens: [
                  {
                    text: "müde",
                    is_noun: false,
                    lemma: "müde",
                    article: null,
                    plural: null,
                    omitted_article: false,
                    grammar_role: null,
                    en: null,
                    vi: null,
                  },
                ],
              },
            ],
          },
        } satisfies BackgroundResponse);
      }
      if ((msg as { type: string }).type === "LOOKUP_WORD") {
        return Promise.resolve({
          ok: true,
          data: {
            word: "müde",
            lemma: "müde",
            pos: "adjective",
            article: "",
            plural: "",
            en: "tired",
            vi: "mệt mỏi",
            note_en: "",
            note_vi: "",
            source: "gemini",
          },
        } satisfies BackgroundResponse);
      }
      if (msg.type === "SPEAK_TTS") {
        return Promise.resolve({
          ok: true,
          data: { audioBase64: btoa("wav"), mimeType: "audio/wav" },
        } satisfies BackgroundResponse);
      }
      return Promise.resolve({ ok: false, error: "unexpected" });
    });

    const controller = new YouTubeSubtitleController({
      doc: document,
      win: window,
      initialSettings: DEFAULT_SETTINGS,
      onSettingsChange: vi.fn(),
      fetchPageHtml: vi.fn().mockResolvedValue(tracksHtml),
      fetchTrackText: vi.fn().mockResolvedValue(json3),
      playAudioBase64: vi.fn().mockResolvedValue(undefined),
      sendMessage,
    });

    controller.start();
    await controller.handleNavigate("lookup-vid");
    video.dispatchEvent(new Event("timeupdate"));

    const root = (player.querySelector("[data-dc-overlay]") as HTMLElement)
      .shadowRoot!;
    (root.querySelector("button.dc-token-word") as HTMLButtonElement).click();
    await Promise.resolve();
    await Promise.resolve();

    expect(sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "LOOKUP_WORD",
        word: "müde",
        sentence_de: "Ich bin müde.",
      }),
    );

    (root.querySelector(".dc-btn-speak-slow") as HTMLButtonElement).click();
    await Promise.resolve();
    expect(sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "SPEAK_TTS",
        text: "müde",
        rate: 0.75,
      }),
    );

    controller.destroy();
  });

  it("enriches long videos progressively in 20-cue windows starting near currentTime (#9)", async () => {
    const { video } = setupYouTubeDom();
    video.currentTime = 45; // around cue index 22 (each cue 2s)
    const tracksHtml = `<script>var ytInitialPlayerResponse={"captionTracks":[{"baseUrl":"https://www.youtube.com/api/timedtext?lang=de","languageCode":"de"}]};</script>`;
    const events = Array.from({ length: 45 }, (_, i) => ({
      tStartMs: i * 2000,
      dDurationMs: 1800,
      segs: [{ utf8: `Satz ${i}` }],
    }));
    const enrichBatches: number[][] = [];
    const sendMessage = vi.fn().mockImplementation((msg: BackgroundRequest) => {
      if (msg.type === "ENRICH_CUES") {
        enrichBatches.push(msg.cues.map((c) => c.index));
        return Promise.resolve({
          ok: true,
          data: {
            video_id: "long-vid",
            gemini_enabled: false,
            cues: msg.cues.map((c) => ({
              ...c,
              translation_source: "youtube",
              tokens: [],
            })),
          },
        } satisfies BackgroundResponse);
      }
      return Promise.resolve({ ok: false, error: "unexpected" });
    });

    const controller = new YouTubeSubtitleController({
      doc: document,
      win: window,
      initialSettings: DEFAULT_SETTINGS,
      onSettingsChange: vi.fn(),
      fetchPageHtml: vi.fn().mockResolvedValue(tracksHtml),
      fetchTrackText: vi.fn().mockResolvedValue(JSON.stringify({ events })),
      sendMessage,
    });

    controller.start();
    await controller.handleNavigate("long-vid");

    expect(enrichBatches.length).toBe(4);
    expect(enrichBatches[0].length).toBeLessThanOrEqual(6);
    expect(enrichBatches[0]).toContain(22);
    const covered = new Set(enrichBatches.flat());
    expect(covered.size).toBe(45);

    controller.destroy();
  });

  it("supports Shorts player, late live observer mount, live Replay, and Home SPA exit (#6, #7, #17)", async () => {
    vi.useFakeTimers();
    const originalPath = window.location.pathname;
    window.history.replaceState({}, "", "/shorts/short1");

    const sendMessage = vi.fn().mockResolvedValue({
      ok: true,
      data: {
        video_id: "short1",
        gemini_enabled: false,
        cues: [makeEnrichedCue("Hallo Shorts", 5000, 8000)],
      },
    } satisfies BackgroundResponse);

    const controller = new YouTubeSubtitleController({
      doc: document,
      win: window,
      initialSettings: DEFAULT_SETTINGS,
      onSettingsChange: vi.fn(),
      fetchPageHtml: vi.fn().mockResolvedValue("<html>no tracks</html>"),
      fetchTrackText: vi.fn().mockResolvedValue(""),
      sendMessage,
      liveDebounceMs: 0,
    });

    // Player does NOT exist yet when navigation fires
    controller.start();
    await controller.handleNavigate("short1");

    // Mount active Shorts player late
    document.body.innerHTML = `
      <ytd-reel-video-renderer is-active>
        <div id="shorts-player">
          <video></video>
          <div class="ytp-caption-window-container">
            <span class="ytp-caption-segment"></span>
          </div>
        </div>
      </ytd-reel-video-renderer>
    `;
    const video = document.querySelector("video") as HTMLVideoElement;
    let currentTime = 6;
    Object.defineProperty(video, "currentTime", {
      get: () => currentTime,
      set: (v: number) => {
        currentTime = v;
      },
      configurable: true,
    });

    // Poll interval attaches to late-mounted Shorts player and starts pending live observer
    vi.advanceTimersByTime(1000);
    const seg = document.querySelector(".ytp-caption-segment") as HTMLElement;
    seg.textContent = "Hallo Shorts";
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(10);
    await Promise.resolve();
    await Promise.resolve();

    expect(sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "ENRICH_CUES",
        cues: [expect.objectContaining({ text_de: "Hallo Shorts" })],
      }),
    );

    // Live Replay (Alt+ArrowLeft) seeks back to live cue start_ms (#17)
    currentTime = 9.5;
    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowLeft", altKey: true }),
    );
    expect(currentTime).toBeCloseTo(5.0, 2);

    // Navigate back to YouTube Home -> urlPollTimer cleans up
    window.history.replaceState({}, "", "/");
    vi.advanceTimersByTime(1000);
    await Promise.resolve();
    const shortsPlayer = document.querySelector(
      "#shorts-player",
    ) as HTMLElement;
    expect(shortsPlayer.classList.contains("dc-hide-native-captions")).toBe(
      false,
    );

    window.history.replaceState({}, "", originalPath);
    controller.destroy();
  });

  it("switches to No-Captions Active Study Mode after 3.5s with zero tracks and zero live cues", async () => {
    vi.useFakeTimers();
    const originalUrl = window.location.pathname + window.location.search;
    window.history.replaceState({}, "", "/watch?v=nosubs-vid");
    const { player } = setupYouTubeDom();
    const sendMessage = vi.fn().mockImplementation((msg: BackgroundRequest) => {
      if (msg.type === "FETCH_HABIT_QUIZ") {
        return Promise.resolve({
          ok: true,
          data: {
            source: "offline",
            cards: [
              {
                id: "c1",
                lemma: "Termin",
                article: "der",
                plural: "die Termine",
                en: "appointment",
                vi: "lịch hẹn",
                example_de: "Ich habe morgen einen Termin.",
                example_en: "I have an appointment tomorrow.",
                example_vi: "Ngày mai tôi có lịch hẹn.",
                prompt: 'What does "der Termin" mean?',
                options: ["appointment", "key", "bill", "work"],
                correct_answer: "appointment",
              },
            ],
          },
        } satisfies BackgroundResponse);
      }
      return Promise.resolve({ ok: false, offline: true, error: "off" });
    });

    const controller = new YouTubeSubtitleController({
      doc: document,
      win: window,
      initialSettings: DEFAULT_SETTINGS,
      onSettingsChange: vi.fn(),
      fetchPageHtml: vi.fn().mockResolvedValue("<html>no tracks</html>"),
      fetchTrackText: vi.fn().mockResolvedValue(""),
      sendMessage,
      noSubsDelayMs: 3500,
    });

    controller.start();
    await controller.handleNavigate("nosubs-vid");
    await vi.advanceTimersByTimeAsync(3500);
    await Promise.resolve();
    await Promise.resolve();

    expect(player.classList.contains("dc-hide-native-captions")).toBe(false);
    const root = (player.querySelector("[data-dc-overlay]") as HTMLElement)
      .shadowRoot!;
    expect(root.textContent).toContain("No captions on this video");
    expect(root.textContent).toContain("Termin");
    expect(root.textContent).toContain("der");

    window.history.replaceState({}, "", originalUrl || "/");
    controller.destroy();
  });

  it("prefetches tlang=de and tlang=en in parallel on a Vietnamese-only video and renders trilingual cues immediately", async () => {
    const { player, video } = setupYouTubeDom();
    const tracksHtml = `<script>var ytInitialPlayerResponse={"captionTracks":[{"baseUrl":"https://www.youtube.com/api/timedtext?v=vi1&lang=vi","languageCode":"vi","isTranslatable":true}]};</script>`;
    const viJson3 = JSON.stringify({
      events: [
        {
          tStartMs: 1000,
          dDurationMs: 3000,
          segs: [{ utf8: "Hôm nay tôi uống cà phê." }],
        },
      ],
    });
    const deJson3 = JSON.stringify({
      events: [
        {
          tStartMs: 1000,
          dDurationMs: 3000,
          segs: [{ utf8: "Heute trinke ich Kaffee." }],
        },
      ],
    });
    const enJson3 = JSON.stringify({
      events: [
        {
          tStartMs: 1000,
          dDurationMs: 3000,
          segs: [{ utf8: "Today I drink coffee." }],
        },
      ],
    });

    const fetchedUrls: string[] = [];
    const fetchTrackText = vi.fn().mockImplementation((track) => {
      fetchedUrls.push(track.baseUrl);
      if (track.baseUrl.includes("tlang=de")) return Promise.resolve(deJson3);
      if (track.baseUrl.includes("tlang=en")) return Promise.resolve(enJson3);
      return Promise.resolve(viJson3);
    });

    let resolveEnrich!: (res: BackgroundResponse) => void;
    let notifyEnrichStarted!: () => void;
    const enrichStarted = new Promise<void>((resolve) => {
      notifyEnrichStarted = resolve;
    });
    const sendMessage = vi.fn().mockImplementation(
      () =>
        new Promise<BackgroundResponse>((resolve) => {
          resolveEnrich = resolve;
          notifyEnrichStarted();
        }),
    );

    const controller = new YouTubeSubtitleController({
      doc: document,
      win: window,
      initialSettings: DEFAULT_SETTINGS,
      onSettingsChange: vi.fn(),
      fetchPageHtml: vi.fn().mockResolvedValue(tracksHtml),
      fetchTrackText,
      sendMessage,
    });

    controller.start();
    const navPromise = controller.handleNavigate("vi1");
    await enrichStarted;
    video.dispatchEvent(new Event("timeupdate"));

    // All 3 tracks fetched upfront via parallel tlang
    expect(fetchedUrls.some((u) => u.includes("tlang=de"))).toBe(true);
    expect(fetchedUrls.some((u) => u.includes("tlang=en"))).toBe(true);
    expect(
      fetchedUrls.some((u) => u.includes("lang=vi") && !u.includes("tlang=")),
    ).toBe(true);

    // Rendered immediately BEFORE Local Brain ENRICH_CUES resolves
    const root = (player.querySelector("[data-dc-overlay]") as HTMLElement)
      .shadowRoot!;
    expect(root.querySelector(".dc-line-de")?.textContent).toContain(
      "Heute trinke ich Kaffee.",
    );
    expect(root.querySelector(".dc-line-vi")?.textContent).toBe(
      "Hôm nay tôi uống cà phê.",
    );
    expect(root.querySelector(".dc-line-en")?.textContent).toBe(
      "Today I drink coffee.",
    );

    resolveEnrich({
      ok: true,
      data: {
        video_id: "vi1",
        gemini_enabled: true,
        cues: [makeEnrichedCue("Heute trinke ich Kaffee.", 1000, 4000)],
      },
    });
    await navPromise;
    controller.destroy();
  });

  it("extracts captionTracks directly from initial page DOM scripts before calling fetchPageHtml", async () => {
    const originalUrl = window.location.pathname + window.location.search;
    window.history.replaceState({}, "", "/watch?v=domtrack1");
    setupYouTubeDom();
    const script = document.createElement("script");
    script.textContent = `var ytInitialPlayerResponse = {"captionTracks":[{"baseUrl":"https://www.youtube.com/api/timedtext?v=domtrack1&lang=de","languageCode":"de"}]};`;
    document.body.appendChild(script);

    const fetchPageHtml = vi.fn().mockResolvedValue("<html></html>");
    const fetchTrackText = vi.fn().mockResolvedValue(
      JSON.stringify({
        events: [
          { tStartMs: 1000, dDurationMs: 2000, segs: [{ utf8: "Hallo DOM" }] },
        ],
      }),
    );

    const controller = new YouTubeSubtitleController({
      doc: document,
      win: window,
      initialSettings: DEFAULT_SETTINGS,
      onSettingsChange: vi.fn(),
      fetchPageHtml,
      fetchTrackText,
      sendMessage: vi.fn().mockResolvedValue({
        ok: true,
        data: {
          video_id: "domtrack1",
          gemini_enabled: false,
          cues: [makeEnrichedCue("Hallo DOM", 1000, 3000)],
        },
      } satisfies BackgroundResponse),
    });

    controller.start();
    await Promise.resolve();
    await Promise.resolve();
    expect(fetchPageHtml).not.toHaveBeenCalled();
    expect(fetchTrackText).toHaveBeenCalled();

    window.history.replaceState({}, "", originalUrl || "/");
    controller.destroy();
  });

  it("matches macOS Option e.code shortcuts, prevents Alt+ArrowLeft Back, preserves pausedByExtension across word clicks, and closes inspector on disable (#11)", async () => {
    const originalUrl = window.location.pathname + window.location.search;
    window.history.replaceState({}, "", "/watch?v=opt-vid");
    const { player, video, pauseSpy, playSpy, setPaused } = setupYouTubeDom();
    const onSettingsChange = vi.fn();
    const tracksHtml = `<script>var ytInitialPlayerResponse={"captionTracks":[{"baseUrl":"https://www.youtube.com/api/timedtext?lang=de","languageCode":"de"}]};</script>`;
    const json3 = JSON.stringify({
      events: [{ tStartMs: 1000, dDurationMs: 3000, segs: [{ utf8: "Buch" }] }],
    });

    const controller = new YouTubeSubtitleController({
      doc: document,
      win: window,
      initialSettings: DEFAULT_SETTINGS,
      onSettingsChange,
      fetchPageHtml: vi.fn().mockResolvedValue(tracksHtml),
      fetchTrackText: vi.fn().mockResolvedValue(json3),
      sendMessage: vi.fn().mockResolvedValue({
        ok: true,
        data: {
          video_id: "opt-vid",
          gemini_enabled: false,
          cues: [
            {
              index: 0,
              start_ms: 1000,
              end_ms: 4000,
              text_de: "Buch Tisch",
              text_en: "Book Table",
              text_vi: "Sách Bàn",
              tokens: [
                {
                  text: "Buch",
                  is_noun: true,
                  lemma: "Buch",
                  article: "das",
                  plural: "die Bücher",
                  omitted_article: true,
                  grammar_role: "noun",
                  en: "book",
                  vi: "sách",
                },
                {
                  text: "Tisch",
                  is_noun: true,
                  lemma: "Tisch",
                  article: "der",
                  plural: "die Tische",
                  omitted_article: true,
                  grammar_role: "noun",
                  en: "table",
                  vi: "bàn",
                },
              ],
            },
          ],
        },
      } satisfies BackgroundResponse),
    });

    controller.start();
    await controller.handleNavigate("opt-vid");
    video.dispatchEvent(new Event("timeupdate"));

    // macOS Option+D produces key="∂" with code="KeyD"
    document.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "∂",
        code: "KeyD",
        altKey: true,
        cancelable: true,
      }),
    );
    expect(onSettingsChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ enabled: false }),
    );
    controller.applySettings({ ...DEFAULT_SETTINGS, enabled: true });

    // macOS Option+A produces key="å" with code="KeyA"
    document.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "å",
        code: "KeyA",
        altKey: true,
        cancelable: true,
      }),
    );
    expect(onSettingsChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ showAllArticles: true }),
    );

    // macOS Option+P produces key="π" with code="KeyP"
    document.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "π",
        code: "KeyP",
        altKey: true,
        cancelable: true,
      }),
    );
    expect(onSettingsChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ placement: "side" }),
    );

    // Alt+ArrowLeft MUST preventDefault even when no active cue matches
    video.currentTime = 99;
    video.dispatchEvent(new Event("timeupdate"));
    await controller.handleNavigate("no-cues-yet");
    const backEv = new KeyboardEvent("keydown", {
      key: "ArrowLeft",
      code: "ArrowLeft",
      altKey: true,
      cancelable: true,
    });
    document.dispatchEvent(backEv);
    expect(backEv.defaultPrevented).toBe(true);

    // Clicking word A then word B must preserve pausedByExtension = true and resume on Escape
    await controller.handleNavigate("opt-vid");
    video.currentTime = 2;
    video.dispatchEvent(new Event("timeupdate"));
    setPaused(false);
    const root = (player.querySelector("[data-dc-overlay]") as HTMLElement)
      .shadowRoot!;
    const nouns = root.querySelectorAll(".dc-token-noun");
    (nouns[0] as HTMLButtonElement).click();
    expect(pauseSpy).toHaveBeenCalledTimes(1);
    (nouns[1] as HTMLButtonElement).click();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(playSpy).toHaveBeenCalledTimes(1);

    // Disabling extension closes inspector without auto-resuming
    playSpy.mockClear();
    setPaused(false);
    (nouns[0] as HTMLButtonElement).click();
    controller.applySettings({ ...DEFAULT_SETTINGS, enabled: false });
    expect(root.querySelector(".dc-popover")).toBeNull();
    expect(playSpy).not.toHaveBeenCalled();

    window.history.replaceState({}, "", originalUrl || "/");
    controller.destroy();
  });

  it("resets offline pill on navigate, downgrades stuck pending cues on enrich failure, and clears empty live captions (#16)", async () => {
    vi.useFakeTimers();
    const { player, video } = setupYouTubeDom();
    const enOnlyHtml = `<script>var ytInitialPlayerResponse={"captionTracks":[{"baseUrl":"https://www.youtube.com/api/timedtext?lang=en","languageCode":"en","isTranslatable":false}]};</script>`;
    const enJson3 = JSON.stringify({
      events: [
        { tStartMs: 1000, dDurationMs: 3000, segs: [{ utf8: "Hello world" }] },
      ],
    });

    const controller = new YouTubeSubtitleController({
      doc: document,
      win: window,
      initialSettings: DEFAULT_SETTINGS,
      onSettingsChange: vi.fn(),
      fetchPageHtml: vi.fn().mockResolvedValue(enOnlyHtml),
      fetchTrackText: vi.fn().mockResolvedValue(enJson3),
      sendMessage: vi.fn().mockResolvedValue({
        ok: false,
        offline: true,
        error: "offline",
      }),
      liveDebounceMs: 0,
    });

    controller.start();
    await controller.handleNavigate("fail-vid");
    video.dispatchEvent(new Event("timeupdate"));

    const root = (player.querySelector("[data-dc-overlay]") as HTMLElement)
      .shadowRoot!;
    expect(root.querySelector(".dc-offline-pill")).not.toBeNull();
    expect(root.textContent).not.toContain("Translating to German...");

    // Navigating to next video clears stale offline pill immediately
    await controller.handleNavigate(null);
    expect(root.querySelector(".dc-offline-pill")).toBeNull();

    // Empty live caption clears overlay and allows repeating same phrase later
    const liveSend = vi.fn().mockResolvedValue({
      ok: true,
      data: {
        video_id: "live-repeat",
        gemini_enabled: false,
        cues: [makeEnrichedCue("Hallo")],
      },
    } satisfies BackgroundResponse);
    controller.destroy();

    const liveController = new YouTubeSubtitleController({
      doc: document,
      win: window,
      initialSettings: DEFAULT_SETTINGS,
      onSettingsChange: vi.fn(),
      fetchPageHtml: vi.fn().mockResolvedValue("<html>no tracks</html>"),
      fetchTrackText: vi.fn().mockResolvedValue(""),
      sendMessage: liveSend,
      liveDebounceMs: 0,
    });
    liveController.start();
    await liveController.handleNavigate("live-repeat");

    const seg = player.querySelector(".ytp-caption-segment") as HTMLElement;
    const liveRoot = (player.querySelector("[data-dc-overlay]") as HTMLElement)
      .shadowRoot!;
    seg.textContent = "Hallo";
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(10);
    expect(liveSend).toHaveBeenCalledTimes(1);

    seg.textContent = "";
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(10);
    expect(liveRoot.querySelector(".dc-card")).toBeNull();

    seg.textContent = "Hallo";
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(10);
    expect(liveSend).toHaveBeenCalledTimes(2);

    liveController.destroy();
  });
});
