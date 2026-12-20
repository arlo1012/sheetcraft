import { createSheet, getCellValue, insertSheet } from "@sheetcraft/core/workbook";
import { flushPromises, mount } from "@vue/test-utils";
import { nextTick } from "vue";
import { afterEach, expect, onTestFinished, test, vi } from "vitest";
import WorkspaceSelectionPlugins from "../../app/hosts/WorkspaceSelectionPlugins.vue";
import { openOfficeMacroGrant } from "../../app/office-macro-grant";
import { openSelectionPluginLibrary } from "../../app/selection-plugin-library";
import AutomationDialog from "../../modules/automation/AutomationDialog.vue";
import { selectionTruncateExample } from "../../modules/plugin-sandbox";
import { createAppI18n } from "../../shared/i18n";
import { workspace } from "./extension-workspace";

const { runAutomation } = vi.hoisted(() => ({ runAutomation: vi.fn() }));
vi.mock("../../modules/automation/run-automation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../modules/automation/run-automation")>()),
  runAutomation,
}));
vi.mock("../../modules/plugin-sandbox", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../modules/plugin-sandbox")>()),
  createSelectionPluginSandbox: () => ({
    requestPreview: async () => ({ kind: "truncate" }),
    dispose() {},
  }),
}));

const first = { row: 0, column: 0 };
const output = { row: 1, column: 1 };
const permissions = ["read", "preview", "commit"] as const;
const editor = "[data-script-editor]";
const scriptPreview = "[data-script-preview]";
const scriptApprove = "[data-script-approve]";
const scriptDiff = "[data-script-diff]";

afterEach(() => {
  localStorage.clear();
  runAutomation.mockReset();
  vi.useRealTimers();
});

async function selectionPlugins() {
  vi.useFakeTimers();
  const { extensions, sheet, state } = workspace();
  await openSelectionPluginLibrary().install(selectionTruncateExample);
  const ui = mount(WorkspaceSelectionPlugins, {
    props: { openSelection: extensions.openNumberSelection },
    global: { plugins: [createAppI18n("en-US")] },
  });
  onTestFinished(() => ui.unmount());
  return { ui, sheet, state };
}

function automation() {
  vi.useFakeTimers();
  const { c, extensions, sheet, runtime, state } = workspace();
  sheet.name = "Payments";
  const summary = createSheet("Summary", "summary");
  insertSheet(c.session.workbook, summary);
  const script = extensions.authorize("local-script", permissions);
  runAutomation.mockImplementation(async ({ language }) =>
    language === "vba" ? [{ kind: "value", sheet: "Summary", ...output, value: 17 }] : [3, -2],
  );
  const ui = mount(AutomationDialog, {
    props: {
      openSelection: () => script.openScriptSelection("run"),
      openMacroSelection: (scope) =>
        openOfficeMacroGrant(
          runtime,
          { hasStableSelection: () => state.stable, apply: c.applyExtensionEdit },
          scope,
        ),
    },
    global: {
      plugins: [createAppI18n("en-US")],
      stubs: { TDialog: { template: '<section><slot /><slot name="footer" /></section>' } },
    },
  });
  onTestFinished(() => ui.unmount());
  return { c, ui, sheet, summary, state };
}

test.each(["expiry", "selection change"])(
  "the plug-in removes its preview immediately on %s and allows a fresh preview",
  async (reason) => {
    const { ui, sheet, state } = await selectionPlugins();
    await ui.get("[data-plugin-run]").trigger("click");
    await flushPromises();
    expect(ui.get("[data-plugin-diff]").text()).toContain("3.75 → 3");
    expect(ui.find("[data-plugin-approve]").exists()).toBe(true);
    if (reason === "expiry") {
      vi.advanceTimersByTime(59_999);
      await nextTick();
      expect(ui.find("[data-plugin-approve]").exists()).toBe(true);
      vi.advanceTimersByTime(1);
    } else {
      state.range.end = first;
    }
    await nextTick();
    expect(ui.find("[data-plugin-diff]").exists()).toBe(false);
    expect(ui.find("[data-plugin-approve]").exists()).toBe(false);
    expect(ui.get("[data-plugin-status]").text()).toContain("Preview again");
    expect(getCellValue(sheet, first)).toBe(3.75);

    await ui.get("[data-plugin-run]").trigger("click");
    await flushPromises();
    await ui.get("[data-plugin-approve]").trigger("click");
    expect(ui.get("[data-plugin-status]").text()).toContain("Selection updated");
    expect(getCellValue(sheet, first)).toBe(3);
  },
);

test.each(["JavaScript", "VBA"])(
  "%s expiry keeps the draft and withdraws approval",
  async (language) => {
    const { ui, sheet, summary } = automation();
    const isMacro = language === "VBA";
    if (isMacro) await ui.get("[data-script-vba]").trigger("click");
    const draft = isMacro ? "Sub Draft()\nEnd Sub" : "selection.map(value => Math.trunc(value));";
    await ui.get(editor).setValue(draft);
    await ui.get(scriptPreview).trigger("click");
    await flushPromises();
    expect(ui.get(scriptDiff).text()).toContain(isMacro ? "Summary!B2" : "3.75");
    vi.advanceTimersByTime(59_999);
    await nextTick();
    expect(ui.find(scriptApprove).exists()).toBe(true);
    vi.advanceTimersByTime(1);
    await nextTick();
    expect(ui.find(scriptDiff).exists()).toBe(false);
    expect(ui.find(scriptApprove).exists()).toBe(false);
    expect(ui.text()).toContain("Preview again");
    expect(ui.get<HTMLTextAreaElement>(editor).element.value).toBe(draft);
    expect(getCellValue(sheet, first)).toBe(3.75);
    expect(getCellValue(summary, output)).toBeNull();

    await ui.get(scriptPreview).trigger("click");
    await flushPromises();
    await ui.get(scriptApprove).trigger("click");
    expect(ui.text()).toContain("Changes applied");
    expect(ui.text()).not.toContain("Preview again");
    expect(getCellValue(isMacro ? summary : sheet, isMacro ? output : first)).toBe(
      isMacro ? 17 : 3,
    );
  },
);

test("a workbook edit revokes the reviewed VBA scope", async () => {
  const { c, ui, summary } = automation();
  await ui.get("[data-script-vba]").trigger("click");
  const write = ui.get<HTMLTextAreaElement>("[data-script-write]");
  await write.setValue("Summary!B2:B3");
  await ui.get(scriptPreview).trigger("click");
  await flushPromises();
  expect(ui.get(scriptDiff).text()).toContain("Summary!B2");

  expect(c.commitCell({ address: first, input: "1" })).toBe(true);
  await nextTick();
  expect(ui.find(scriptDiff).exists()).toBe(false);
  expect(ui.find(scriptApprove).exists()).toBe(false);
  expect(ui.text()).toContain("Preview again");
  expect(write.element.value).toBe("Summary!B2:B3");
  expect(getCellValue(summary, output)).toBeNull();
});

test("a revoked script task cannot erase a newer preview when its worker replies", async () => {
  const { ui, state } = automation();
  let finish!: (values: number[]) => void;
  runAutomation.mockReturnValueOnce(new Promise<number[]>((resolve) => (finish = resolve)));
  await ui.get(scriptPreview).trigger("click");
  expect(ui.find("[data-script-stop]").exists()).toBe(true);
  state.range.end = first;
  await nextTick();
  expect(ui.text()).toContain("Preview again");
  expect(ui.find("[data-script-stop]").exists()).toBe(false);

  runAutomation.mockResolvedValueOnce([3]);
  await ui.get(scriptPreview).trigger("click");
  await flushPromises();
  finish([3, -2]);
  await flushPromises();
  expect(ui.get(scriptDiff).text()).toContain("3.75");
  expect(ui.find(scriptApprove).exists()).toBe(true);
  await ui.get("[data-script-cancel]").trigger("click");
  expect(ui.find(scriptApprove).exists()).toBe(false);
  expect(ui.text()).not.toContain("Preview again");
});
