import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WebReaderController } from "../src/reader/webReaderController";
import { DEFAULT_SETTINGS, type BackgroundRequest } from "../src/types";

describe("WebReaderController", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("NEVER mutates contenteditable, textarea, input, code, pre, or role=textbox elements", async () => {
    document.body.innerHTML = `
      <div id="compose" contenteditable="true">Please check the appointment and message.</div>
      <textarea id="ta">appointment message station</textarea>
      <input id="inp" value="appointment message" />
      <pre id="pre"><code>const appointment = "message";</code></pre>
      <div id="slack" role="textbox">We have a meeting about the contract.</div>
      <p id="article">I have an appointment tomorrow and sent a message about the station.</p>
    `;

    const controller = new WebReaderController({
      doc: document,
      win: window,
      initialSettings: {
        ...DEFAULT_SETTINGS,
        readingImmersionEnabled: true,
      },
      sendMessage: async (msg: BackgroundRequest) => {
        if (msg.type === "FETCH_WORDLIST") {
          return {
            ok: true,
            data: {
              source: "offline",
              words: [
                {
                  lemma: "Termin",
                  article: "der",
                  plural: "die Termine",
                  en: "appointment",
                  vi: "lịch hẹn",
                  example_de: "Ich habe einen Termin.",
                },
                {
                  lemma: "Nachricht",
                  article: "die",
                  plural: "die Nachrichten",
                  en: "message",
                  vi: "tin nhắn",
                  example_de: "Danke für die Nachricht.",
                },
                {
                  lemma: "Bahnhof",
                  article: "der",
                  plural: "die Bahnhöfe",
                  en: "station",
                  vi: "nhà ga",
                  example_de: "Wir treffen uns am Bahnhof.",
                },
                {
                  lemma: "Besprechung",
                  article: "die",
                  plural: "die Besprechungen",
                  en: "meeting",
                  vi: "cuộc họp",
                  example_de: "Die Besprechung beginnt um zehn.",
                },
                {
                  lemma: "Vertrag",
                  article: "der",
                  plural: "die Verträge",
                  en: "contract",
                  vi: "hợp đồng",
                  example_de: "Der Vertrag ist fertig.",
                },
              ],
            },
          };
        }
        return { ok: false, offline: true, error: "off" };
      },
    });

    await controller.start();

    expect(document.querySelectorAll("#compose .dc-inline-word")).toHaveLength(
      0,
    );
    expect(document.querySelectorAll("#ta .dc-inline-word")).toHaveLength(0);
    expect(document.querySelectorAll("#inp .dc-inline-word")).toHaveLength(0);
    expect(document.querySelectorAll("#pre .dc-inline-word")).toHaveLength(0);
    expect(document.querySelectorAll("#slack .dc-inline-word")).toHaveLength(0);

    const inlineSpans = document.querySelectorAll("#article .dc-inline-word");
    expect(inlineSpans.length).toBe(3);

    // Click inline word -> opens Shadow DOM popover with German meaning + Listen + Save
    (inlineSpans[0] as HTMLElement).click();
    const host = document.querySelector("[data-dc-reader]") as HTMLElement;
    expect(host?.shadowRoot).not.toBeNull();
    expect(host.shadowRoot!.textContent).toContain("Termin");
    expect(host.shadowRoot!.textContent).toContain("der");
    expect(host.shadowRoot!.textContent).toContain("lịch hẹn");

    // destroy() restores clean original text nodes
    controller.destroy();
    expect(document.querySelectorAll(".dc-inline-word")).toHaveLength(0);
    expect(document.getElementById("article")?.textContent).toBe(
      "I have an appointment tomorrow and sent a message about the station.",
    );
  });

  it("caps inline highlights at 6 unique lemmas per page", async () => {
    document.body.innerHTML = `
      <article>
        <p>appointment message station time question answer work apartment bill key</p>
        <p>appointment message station time question answer</p>
      </article>
    `;

    const controller = new WebReaderController({
      doc: document,
      win: window,
      initialSettings: {
        ...DEFAULT_SETTINGS,
        readingImmersionEnabled: true,
      },
      sendMessage: async () => ({ ok: false, offline: true, error: "off" }),
    });

    await controller.start();
    const spans = document.querySelectorAll(".dc-inline-word");
    expect(spans.length).toBe(6);

    const lemmas = new Set(
      Array.from(spans).map((el) => el.getAttribute("data-dc-lemma")),
    );
    expect(lemmas.size).toBe(6);
    controller.destroy();
  });

  it("opens helper card via Alt+Click with LOOKUP_WORD fallback and supports Save to Deck", async () => {
    document.body.innerHTML = `<p id="p">Das ist ein Termin.</p>`;
    const savedPayloads: unknown[] = [];

    const controller = new WebReaderController({
      doc: document,
      win: window,
      initialSettings: {
        ...DEFAULT_SETTINGS,
        readingImmersionEnabled: false,
      },
      sendMessage: async (msg) => {
        if (msg.type === "LOOKUP_WORD") {
          return { ok: false, offline: true, error: "offline" };
        }
        if (msg.type === "SAVE_VOCAB") {
          savedPayloads.push(msg.payload);
          return {
            ok: true,
            data: {
              vocab_id: "v1",
              already_saved: false,
              stage_code: "A1",
              lemma: msg.payload.lemma,
              article: msg.payload.article ?? "",
              plural: "",
              en: msg.payload.en ?? "",
              vi: msg.payload.vi ?? "",
              example_de: "",
              example_en: "",
              example_vi: "",
            },
          };
        }
        return { ok: false, offline: true, error: "off" };
      },
    });

    await controller.start();
    await controller.inspectWord("Termin", "Das ist ein Termin.");

    const root = (document.querySelector("[data-dc-reader]") as HTMLElement)
      .shadowRoot!;
    expect(root.textContent).toContain("Termin");
    expect(root.textContent).toContain("appointment");
    expect(root.textContent).toContain("lịch hẹn");

    (root.querySelector(".dc-reader-save") as HTMLButtonElement).click();
    await Promise.resolve();
    await Promise.resolve();
    expect(savedPayloads).toHaveLength(1);
    expect(savedPayloads[0]).toMatchObject({
      lemma: "Termin",
      article: "der",
      en: "appointment",
    });

    controller.destroy();
  });

  it("prevents DE selection pill from self-destructing on mousedown and Shadow DOM mouseup (#3)", async () => {
    document.body.innerHTML = `<p id="p">We have an appointment tomorrow.</p>`;
    const p = document.getElementById("p")!;
    const textNode = p.firstChild!;
    const range = document.createRange();
    range.setStart(textNode, 11);
    range.setEnd(textNode, 22);
    range.getBoundingClientRect = () =>
      ({
        left: 100,
        top: 80,
        right: 180,
        bottom: 100,
        width: 80,
        height: 20,
      }) as DOMRect;
    const mockSelection = {
      toString: () => "appointment",
      anchorNode: textNode,
      rangeCount: 1,
      getRangeAt: () => range,
    };
    vi.spyOn(window, "getSelection").mockReturnValue(
      mockSelection as unknown as Selection,
    );

    const controller = new WebReaderController({
      doc: document,
      win: window,
      initialSettings: {
        ...DEFAULT_SETTINGS,
        readingImmersionEnabled: false,
      },
      sendMessage: async () => ({ ok: false, offline: true, error: "offline" }),
    });
    await controller.start();

    document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    const host = document.querySelector("[data-dc-reader]") as HTMLElement;
    expect(host?.shadowRoot).not.toBeNull();
    const pill = host.shadowRoot!.querySelector(
      ".dc-sel-pill",
    ) as HTMLButtonElement;
    expect(pill).not.toBeNull();

    // mousedown on pill must call preventDefault() so selection is not collapsed
    const downEvent = new MouseEvent("mousedown", {
      bubbles: true,
      cancelable: true,
    });
    pill.dispatchEvent(downEvent);
    expect(downEvent.defaultPrevented).toBe(true);

    // Even if selection cleared before mouseup inside our Shadow DOM, pill must survive
    mockSelection.toString = () => "";
    pill.dispatchEvent(
      new MouseEvent("mouseup", { bubbles: true, composed: true }),
    );
    const hostAfter = document.querySelector("[data-dc-reader]") as HTMLElement;
    expect(hostAfter?.shadowRoot?.querySelector(".dc-sel-pill")).not.toBeNull();

    controller.destroy();
  });
});
