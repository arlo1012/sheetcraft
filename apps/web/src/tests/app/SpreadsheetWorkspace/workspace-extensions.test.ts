import { getCellNote, getCellValue } from "@sheetcraft/core/workbook";
import { createSheetGridViewState } from "@sheetcraft/sheet-engine/view-state";
import { flushPromises, mount } from "@vue/test-utils";
import { nextTick } from "vue";
import { expect, onTestFinished, test } from "vitest";
import SpreadsheetWorkspace from "../../../app/SpreadsheetWorkspace.vue";
import { createMemoryImageAssetStore } from "../../../modules/image-assets/imageAssetStore";
import SheetGrid from "../../../modules/sheet-grid/components/SheetGrid.vue";
import { createAppI18n } from "../../../shared/i18n";

test("a new note draft blocks selection tools and approval without invalidating the note", async () => {
  const workspace = mount(SpreadsheetWorkspace, {
    attachTo: document.body,
    props: {
      workbookStore: {
        load: async () => undefined,
        save: async () => ({ revision: 1, savedAt: 1 }),
        replace: async () => ({ revision: 1, savedAt: 1 }),
      },
      imageAssetStore: createMemoryImageAssetStore(),
    },
    global: { plugins: [createAppI18n("en-US")] },
  });
  onTestFinished(() => workspace.unmount());
  await flushPromises();
  const grid = workspace.getComponent(SheetGrid);
  const address = { row: 0, column: 0 };
  grid.vm.$emit("viewStateChange", createSheetGridViewState());
  grid.props("actions").cells.commitCell({ address, input: "3.75" });
  await nextTick();
  const { extensions } = workspace.vm;
  const grant = extensions.openNumberSelection();
  const plan = grant.tools.previewTruncate(grant.tools.readNumbers().revision)!;
  grid.props("actions").notes.edit(address);
  await nextTick();
  expect(grid.props("noteDraft")?.address).toEqual(address);
  expect(extensions.openNumberSelection).toThrow("selection-unavailable");
  expect(grant.tools.readNumbers).toThrow("selection-unavailable");
  expect(() => grant.approve(plan.planId)).toThrow("selection-unavailable");
  grid.props("actions").notes.save({ text: "Keep me", author: "Ada" });
  await nextTick();
  expect(getCellNote(grid.props("sheet"), address)?.text).toBe("Keep me");
  expect(getCellValue(grid.props("sheet"), address)).toBe(3.75);
});
