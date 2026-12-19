import { DOMWrapper, flushPromises, mount } from "@vue/test-utils";
import { afterEach, describe, expect, test, vi } from "vitest";
import { setCellValue } from "@sheetcraft/core/workbook";
import { ref } from "vue";
import AssistantDialog from "../../../modules/ai-assistant/AssistantDialog.vue";
import type {
  AssistantCell,
  AssistantSelection,
} from "../../../modules/ai-assistant/assistant-selection";
import { createAppI18n } from "../../../shared/i18n";
import { workspace } from "../../app/extension-workspace";

const mounted: Array<{ unmount(): void }> = [];
type Locale = "zh-CN" | "en-US";

const labels = {
  "en-US": {
    endpoint: "Model service address",
    model: "Model name",
    key: "Temporary key (optional)",
    preview: "Preview request",
    send: "Confirm and send",
    apply: "Confirm and apply",
    cancel: "Cancel",
  },
  "zh-CN": {
    endpoint: "模型服务地址",
    model: "模型名称",
    key: "临时密钥（选填）",
    preview: "预览请求",
    send: "确认并发送",
    apply: "确认并应用",
    cancel: "取消",
  },
} as const;

function createSelection(cells: readonly AssistantCell[], columnCount = 1) {
  const current = ref(true);
  const selection = {
    cells,
    size: { rowCount: cells.length / columnCount, columnCount },
    signal: new AbortController().signal,
    isCurrent: () => current.value,
    previewClean: vi.fn((_values: readonly string[]) => [
      { address: "Data!B2", before: "  text ", after: "text" },
    ]),
    approve: vi.fn(() => {
      current.value = false; // The host changes the workbook revision synchronously.
      return true;
    }),
    dispose: vi.fn(),
  } satisfies AssistantSelection;
  return { selection, current };
}

function dialog(selection: AssistantSelection, locale: Locale = "en-US") {
  const openSelection = vi.fn(() => selection);
  const wrapper = mount(AssistantDialog, {
    attachTo: document.body,
    global: { plugins: [createAppI18n(locale)] },
    props: { visible: true, openSelection },
  });
  mounted.push(wrapper);
  return { wrapper, openSelection, body: new DOMWrapper(document.body) };
}

async function click(body: DOMWrapper<HTMLElement>, caption: string) {
  const button = body.findAll("button").find((entry) => entry.text() === caption);
  expect(button, caption).toBeDefined();
  await button!.trigger("click");
  await flushPromises();
}

async function enterConnection(body: DOMWrapper<HTMLElement>, locale: Locale = "en-US") {
  const text = labels[locale];
  await body.get('input[aria-label="' + text.endpoint + '"]').setValue("http://127.0.0.1:45887/v1");
  await body.get('input[aria-label="' + text.model + '"]').setValue("selected-model");
  await body.get('input[aria-label="' + text.key + '"]').setValue("temporary-test-key");
}

async function choosePurpose(body: DOMWrapper<HTMLElement>, task: "clean" | "chart" | "report") {
  const control = body
    .findAll<HTMLInputElement>('input[type="radio"]')
    .find((input) => input.element.value === task);
  expect(control, task).toBeDefined();
  const label = control!.element.closest("label");
  expect(label, task).not.toBeNull();
  await new DOMWrapper(label!).trigger("click");
}

function modelResponse(content: unknown): Response {
  return new Response(
    JSON.stringify({
      choices: [
        { finish_reason: "stop", message: { role: "assistant", content: JSON.stringify(content) } },
      ],
    }),
  );
}

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("AI assistant confirmation workflow", () => {
  test.each(["en-US", "zh-CN"] as const)(
    "previews data and model before an explanation in %s",
    async (locale) => {
      const { selection } = createSelection([{ address: "Data!E4", value: "=SUM(A1:A3)" }]);
      const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
        modelResponse({
          explanations: ["<script>Displayed as text</script>"],
        }),
      );
      vi.stubGlobal("fetch", fetch);
      const { openSelection, body } = dialog(selection, locale);
      const text = labels[locale];

      expect(fetch).not.toHaveBeenCalled();
      await enterConnection(body, locale);
      await click(body, text.preview);
      expect(openSelection).toHaveBeenCalledExactlyOnceWith("explain");
      expect(fetch).not.toHaveBeenCalled();
      expect(body.text()).toContain("Data!E4");
      expect(body.text()).toContain("=SUM(A1:A3)");
      expect(body.text()).toContain("selected-model");
      expect(body.text()).toContain("http://127.0.0.1:45887/v1/chat/completions");
      expect(body.text()).not.toContain("temporary-test-key");

      await click(body, text.send);
      expect(fetch).toHaveBeenCalledTimes(1);
      const bodyJson = JSON.parse(String(fetch.mock.calls[0]![1]?.body));
      expect(JSON.parse(bodyJson.messages[1].content)).toEqual({ formulas: ["=SUM(A1:A3)"] });
      expect(body.text()).toContain("<script>Displayed as text</script>");
      expect(body.find(".assistant-dialog script").exists()).toBe(false);
      expect(body.find(".t-dialog__footer").exists()).toBe(false);
      expect(selection.approve).not.toHaveBeenCalled();
      expect(selection.dispose).toHaveBeenCalledTimes(1);
    },
  );

  test("shows cleaning differences independently and approves at most once", async () => {
    const { selection } = createSelection([{ address: "Data!B2", value: "  text " }]);
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValue(modelResponse({ texts: ["text"] }));
    vi.stubGlobal("fetch", fetch);
    const { openSelection, body } = dialog(selection);
    await enterConnection(body);
    await choosePurpose(body, "clean");
    await click(body, labels["en-US"].preview);
    expect(openSelection).toHaveBeenCalledExactlyOnceWith("clean");
    await click(body, labels["en-US"].send);
    expect(selection.previewClean).toHaveBeenCalledExactlyOnceWith(["text"]);
    expect(selection.approve).not.toHaveBeenCalled();
    expect(body.get('[aria-label="Review text changes"]').get("dd").element.textContent).toBe(
      "  text ",
    );
    expect(body.text()).toContain("Data!B2");

    const apply = body.findAll("button").find((button) => button.text() === labels["en-US"].apply)!;
    await Promise.all([apply.trigger("click"), apply.trigger("click")]);
    await flushPromises();
    expect(selection.approve).toHaveBeenCalledTimes(1);
    expect(selection.dispose).toHaveBeenCalledTimes(1);
    expect(body.text()).toContain("Text changes applied.");
  });

  test("invalidates a clean preview before an old apply button could commit", async () => {
    const { selection, current } = createSelection([{ address: "Data!B2", value: "  text " }]);
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof globalThis.fetch>().mockResolvedValue(modelResponse({ texts: ["text"] })),
    );
    const { body } = dialog(selection);
    await enterConnection(body);
    await choosePurpose(body, "clean");
    await click(body, labels["en-US"].preview);
    await click(body, labels["en-US"].send);
    const oldApply = body
      .findAll("button")
      .find((button) => button.text() === labels["en-US"].apply)!;
    expect(oldApply.exists()).toBe(true);
    current.value = false;
    await flushPromises();
    await oldApply.trigger("click");
    expect(selection.approve).not.toHaveBeenCalled();
    expect(selection.dispose).toHaveBeenCalledTimes(1);
    expect(body.text()).toContain("The selection or its contents changed.");
  });

  test.each(["cancel", "selection changed", "close"] as const)(
    "ignores a delayed response after %s",
    async (stop) => {
      const { selection, current } = createSelection([{ address: "Data!B2", value: "text" }]);
      let reply!: (response: Response) => void;
      const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(
        () =>
          new Promise<Response>((resolve) => {
            reply = resolve;
          }),
      );
      vi.stubGlobal("fetch", fetch);
      const { wrapper, body } = dialog(selection);
      await enterConnection(body);
      await choosePurpose(body, "clean");
      await click(body, labels["en-US"].preview);
      await click(body, labels["en-US"].send);
      expect(fetch).toHaveBeenCalledTimes(1);
      const signal = fetch.mock.calls[0]![1]!.signal!;
      expect(signal.aborted).toBe(false);

      if (stop === "cancel") await click(body, labels["en-US"].cancel);
      else if (stop === "selection changed") {
        current.value = false;
        await flushPromises();
        expect(body.text()).toContain("The selection or its contents changed.");
      } else {
        await wrapper.setProps({ visible: false });
        await wrapper.setProps({ visible: true });
      }
      expect(signal.aborted).toBe(true);
      expect(selection.dispose).toHaveBeenCalledTimes(1);
      reply(modelResponse({ texts: ["old result"] }));
      await flushPromises();
      expect(selection.previewClean).not.toHaveBeenCalled();
      expect(selection.approve).not.toHaveBeenCalled();
      expect(body.text()).not.toContain("old result");
      if (stop === "close") {
        expect(
          body.get<HTMLInputElement>('input[aria-label="' + labels["en-US"].key + '"]').element
            .value,
        ).toBe("");
      }
    },
  );

  test("explains selection restrictions without sending or displaying host exception details", async () => {
    const { selection } = createSelection([{ address: "Data!B2", value: "sensitive" }]);
    const spy = vi.fn<typeof globalThis.fetch>();
    vi.stubGlobal("fetch", spy);
    const { wrapper, body } = dialog(selection);
    await enterConnection(body);
    await wrapper.setProps({
      openSelection() {
        throw new Error("internal key and selected content");
      },
    });
    await click(body, labels["en-US"].preview);
    expect(body.text()).toContain("Select 1–100 cells containing formulas");
    expect(body.text()).not.toContain("internal key and selected content");
    expect(spy).not.toHaveBeenCalled();
  });

  test("ends a hung request at grant expiry and accepts only a freshly confirmed retry", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    const { extensions, sheet, c } = workspace();
    setCellValue(sheet, { row: 0, column: 0 }, "  first ");
    setCellValue(sheet, { row: 1, column: 0 }, "  second ");
    const assistant = extensions.authorize("assistant", ["read", "preview", "commit"]);
    let replyOld!: (response: Response) => void;
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            replyOld = resolve;
          }),
      )
      .mockResolvedValueOnce(modelResponse({ texts: ["first", "second"] }));
    vi.stubGlobal("fetch", fetch);
    const { wrapper, body } = dialog(createSelection([]).selection);
    await wrapper.setProps({
      openSelection: () => assistant.openAssistantSelection("clean", "clean"),
    });
    await enterConnection(body);
    await choosePurpose(body, "clean");
    await click(body, labels["en-US"].preview);
    await vi.advanceTimersByTimeAsync(49_999);
    await click(body, labels["en-US"].send);

    const signal = fetch.mock.calls[0]![1]!.signal!;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(signal.aborted).toBe(false);
    expect(body.text()).toContain("Waiting for the selected model");
    await vi.advanceTimersByTimeAsync(1);
    expect(signal.aborted).toBe(true);
    expect(body.text()).toContain("Selection access ended.");
    expect(body.text()).not.toContain("Waiting for the selected model");
    expect(body.text()).not.toContain("temporary-test-key");
    expect(fetch).toHaveBeenCalledTimes(1);

    await click(body, labels["en-US"].preview);
    await click(body, labels["en-US"].send);
    replyOld(modelResponse({ texts: ["old first", "old second"] }));
    await flushPromises();
    expect(fetch).toHaveBeenCalledTimes(2);
    const review = body.get('[aria-label="Review text changes"]');
    expect(review.text()).toContain("first");
    expect(review.text()).toContain("second");
    expect(review.text()).not.toContain("old first");
    expect(c.session.history.undoStack).toHaveLength(0);
    await click(body, labels["en-US"].apply);
    expect(c.session.history.undoStack).toHaveLength(1);
  });

  test("rejects over-limit selections and formula-ineligible cells at preview", async () => {
    const { selection } = createSelection(
      Array.from({ length: 101 }, (_, index) => ({ address: "A" + (index + 1), value: "=1" })),
    );
    const fetch = vi.fn<typeof globalThis.fetch>();
    vi.stubGlobal("fetch", fetch);
    const { wrapper, body } = dialog(selection);
    await enterConnection(body);
    await click(body, labels["en-US"].preview);
    expect(body.text()).toContain("Select 1–100 cells containing formulas");
    expect(selection.dispose).toHaveBeenCalledTimes(1);

    const invalid = createSelection([{ address: "A1", value: "text instead of formula" }]);
    await wrapper.setProps({ openSelection: () => invalid.selection });
    await click(body, labels["en-US"].preview);
    expect(invalid.selection.dispose).toHaveBeenCalledTimes(1);
    expect(fetch).not.toHaveBeenCalled();
  });

  test("handles malformed model replies without offering to apply an edit", async () => {
    const { selection } = createSelection([{ address: "Data!B2", value: "text" }]);
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      modelResponse({
        texts: ["malicious"],
        range: "Data!A1:Z100",
        approve: true,
      }),
    );
    vi.stubGlobal("fetch", fetch);
    const { body } = dialog(selection);
    await enterConnection(body);
    await choosePurpose(body, "clean");
    await click(body, labels["en-US"].preview);
    await click(body, labels["en-US"].send);
    expect(body.text()).toContain("The model reply did not match the requested format.");
    expect(body.text()).not.toContain("Data!A1:Z100");
    expect(selection.previewClean).not.toHaveBeenCalled();
    expect(selection.approve).not.toHaveBeenCalled();
  });

  test("chart and report suggestions never create an approval action", async () => {
    const first = createSelection(
      ["Label", "Sales", "Volume", "North", 4, 8].map((value, index) => ({
        address: `Data!${"BCD"[index % 3]}${2 + Math.floor(index / 3)}`,
        value,
      })),
      3,
    );
    const second = createSelection(
      ["Label", "Sales", "Volume", "North", 4, 8].map((value, index) => ({
        address: `Data!${"CD"[index % 2]}${4 + Math.floor(index / 2)}`,
        value,
      })),
      2,
    );
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(
        modelResponse({ type: "column", title: "Sales trend", rationale: "Compare sales." }),
      )
      .mockResolvedValueOnce(
        modelResponse({
          title: "Sales report",
          summary: "Compare sales by region.",
          bullets: ["Group by region."],
        }),
      );
    vi.stubGlobal("fetch", fetch);
    const { wrapper, body } = dialog(first.selection);
    await enterConnection(body);
    await choosePurpose(body, "chart");
    await click(body, labels["en-US"].preview);
    expect(body.text()).toContain("selection size (2 × 3)");
    await click(body, labels["en-US"].send);
    const chartRequest = JSON.parse(String(fetch.mock.calls[0]![1]?.body));
    expect(JSON.parse(chartRequest.messages[1].content)).toEqual({
      rowCount: 2,
      columnCount: 3,
      rows: [
        ["Label", "Sales", "Volume"],
        ["North", 4, 8],
      ],
    });
    expect(body.text()).toContain("Sales trend");
    expect(body.text()).toContain("Column");
    expect(body.find(".t-dialog__footer").exists()).toBe(false);
    expect(first.selection.approve).not.toHaveBeenCalled();

    await wrapper.setProps({ visible: false });
    await wrapper.setProps({ visible: true, openSelection: () => second.selection });
    await choosePurpose(body, "report");
    await click(body, labels["en-US"].preview);
    expect(body.text()).toContain("selection size (3 × 2)");
    await click(body, labels["en-US"].send);
    const reportRequest = JSON.parse(String(fetch.mock.calls[1]![1]?.body));
    expect(JSON.parse(reportRequest.messages[1].content)).toEqual({
      rowCount: 3,
      columnCount: 2,
      rows: [
        ["Label", "Sales"],
        ["Volume", "North"],
        [4, 8],
      ],
    });
    expect(body.text()).toContain("Sales report");
    expect(body.text()).toContain("Group by region.");
    expect(body.find(".t-dialog__footer").exists()).toBe(false);
    expect(second.selection.approve).not.toHaveBeenCalled();
  });
});
