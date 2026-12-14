import { DOMWrapper, mount } from "@vue/test-utils";
import { computed, ref } from "vue";
import { afterEach, describe, expect, test, vi } from "vitest";
import { createSetSheetPropertiesCommand } from "@sheetcraft/core/commands";
import {
  createWorkbookSession,
  executeWorkbookCommand,
  redoWorkbookCommand,
  undoWorkbookCommand,
} from "@sheetcraft/core/history";
import { createSequentialIdFactory } from "@sheetcraft/core/runtime";
import {
  createSheet,
  getActiveSheet,
  getWorkbookSheets,
  insertSheet,
  renameSheet,
} from "@sheetcraft/core/workbook";
import { useWorkspaceControllerSheets } from "../../../app/composables/useWorkspaceControllerSheets";
import SheetTabMenu from "../../../modules/workbook/components/SheetTabMenu.vue";
import WorkbookFormulaBar from "../../../modules/workbook/components/WorkbookFormulaBar.vue";
import WorkbookSheetTabs from "../../../modules/workbook/components/WorkbookSheetTabs.vue";
import WorksheetOperationsMenu from "../../../modules/workbook/components/WorksheetOperationsMenu.vue";
import { createAppI18n } from "../../../shared/i18n";
import { createSheetTabActions } from "./components/WorkbookSheetTabs/fixture";

const wrappers: Array<{ unmount(): void }> = [];

afterEach(() => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount();
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

function createI18nWithNewKeys() {
  const i18n = createAppI18n("en-US");
  i18n.global.mergeLocaleMessage("en-US", {
    sheetTabs: {
      ungroup: "Ungroup Sheets",
      selectAll: "Select All Sheets",
      groupBadge: "Group ({count})",
      hideSelected: "Hide Selected ({count})",
      deleteSelected: "Delete Selected ({count})",
      unhideSelectAll: "Select all",
      unhideConfirm: "Unhide ({count})",
    },
    nameBox: {
      created: 'Defined name "{name}" created.',
      invalidName: "Invalid cell reference or defined name.",
    },
  });
  return i18n;
}

function createSheetsController(sheetNames = ["Sheet1", "Sheet2", "Sheet3"]) {
  const session = createWorkbookSession({
    idFactory: createSequentialIdFactory(),
  });
  if (sheetNames[0] && getActiveSheet(session.workbook).name !== sheetNames[0]) {
    renameSheet(session.workbook, session.workbook.activeSheetId, sheetNames[0]);
  }
  for (let i = 1; i < sheetNames.length; i++) {
    insertSheet(session.workbook, createSheet(sheetNames[i]!, session.idFactory("sheet")));
  }
  const workbookVersion = ref(0);
  const activeSheet = computed(() => {
    void workbookVersion.value;
    return getActiveSheet(session.workbook);
  });
  const sheets = computed(() => {
    void workbookVersion.value;
    return getWorkbookSheets(session.workbook);
  });
  const showWorkspaceStatus = vi.fn();
  const clearWorkspaceStatus = vi.fn();
  const cancelFormatPainter = vi.fn();
  const events = {
    emit: vi.fn(),
    on: vi.fn(() => () => {}),
    off: vi.fn(),
  };

  const controller = useWorkspaceControllerSheets({
    session,
    activeSheet,
    sheets,
    workbookVersion,
    events: events as never,
    execute: (command, operation) => {
      const changed = executeWorkbookCommand(session, command, operation);
      if (changed) workbookVersion.value += 1;
      return changed;
    },
    executeFeature: (createCommand, operation) => {
      const changed = executeWorkbookCommand(session, createCommand(), operation);
      if (changed) workbookVersion.value += 1;
      return changed;
    },
    cancelFormatPainter,
    showWorkspaceStatus,
    clearWorkspaceStatus,
  });

  return {
    session,
    workbookVersion,
    activeSheet,
    sheets,
    controller,
    events,
    undo: () => {
      const ok = undoWorkbookCommand(session);
      if (ok) workbookVersion.value += 1;
      return ok;
    },
    redo: () => {
      const ok = redoWorkbookCommand(session);
      if (ok) workbookVersion.value += 1;
      return ok;
    },
  };
}

describe("Name Box defined name creation and dropdown", () => {
  test("submits new defined names via navigate fallback or dedicated @create-name / onCreateDefinedName", async () => {
    const i18n = createI18nWithNewKeys();
    const fallbackBar = mount(WorkbookFormulaBar, {
      attachTo: document.body,
      global: { plugins: [i18n] },
      props: {
        address: { row: 0, column: 0 },
        addressLabel: "A1",
        inputValue: "",
        definedNames: [{ name: "ExistingRate", reference: "=Sheet1!$B$2" }],
      },
    });
    wrappers.push(fallbackBar);

    const fallbackInput = fallbackBar.get<HTMLInputElement>("[data-address-input]");
    await fallbackInput.setValue("SalesTotal");
    await fallbackInput.trigger("keydown", { key: "Enter" });
    expect(fallbackBar.emitted("navigate")).toEqual([["SalesTotal"]]);

    const onCreateDefinedName = vi.fn();
    const propBar = mount(WorkbookFormulaBar, {
      attachTo: document.body,
      global: { plugins: [i18n] },
      props: {
        address: { row: 0, column: 0 },
        addressLabel: "A1",
        inputValue: "",
        definedNames: [{ name: "ExistingRate", reference: "=Sheet1!$B$2" }],
        onCreateDefinedName,
      },
    });
    wrappers.push(propBar);

    const propInput = propBar.get<HTMLInputElement>("[data-address-input]");
    await propInput.setValue("Revenue2026");
    await propInput.trigger("keydown", { key: "Enter" });
    expect(onCreateDefinedName).toHaveBeenCalledExactlyOnceWith("Revenue2026");
    expect(propBar.emitted("navigate")).toBeUndefined();

    // Existing defined names and A1 references still navigate rather than recreate.
    await propInput.setValue("existingrate");
    await propInput.trigger("keydown", { key: "Enter" });
    await propInput.setValue("c10");
    await propInput.trigger("keydown", { key: "Enter" });
    await propInput.setValue("123invalid");
    await propInput.trigger("keydown", { key: "Enter" });
    expect(propBar.emitted("navigate")).toEqual([["ExistingRate"], ["C10"], ["123invalid"]]);
    expect(onCreateDefinedName).toHaveBeenCalledTimes(1);

    const emittedNames: string[] = [];
    const eventBar = mount(WorkbookFormulaBar, {
      attachTo: document.body,
      global: { plugins: [i18n] },
      props: {
        address: { row: 0, column: 0 },
        addressLabel: "A1",
        inputValue: "",
        definedNames: [{ name: "ExistingRate", reference: "=Sheet1!$B$2" }],
        onCreateName: (name: string) => emittedNames.push(name),
      },
    });
    wrappers.push(eventBar);
    const eventInput = eventBar.get<HTMLInputElement>("[data-address-input]");
    await eventInput.setValue("MarginPct");
    await eventInput.trigger("keydown", { key: "Enter" });
    expect(emittedNames).toEqual(["MarginPct"]);
    expect(eventBar.emitted("navigate")).toBeUndefined();
  });

  test("shows selectionDimensionLabel when unfocused and navigates from defined names dropdown", async () => {
    const i18n = createI18nWithNewKeys();
    const wrapper = mount(WorkbookFormulaBar, {
      attachTo: document.body,
      global: { plugins: [i18n] },
      props: {
        address: { row: 0, column: 0 },
        addressLabel: "A1",
        selectionDimensionLabel: "3R × 2C",
        inputValue: "",
        definedNames: [
          { name: "TaxRate", reference: "=Sheet1!$B$1" },
          { name: "Totals", reference: "=Sheet1!$A$1:$A$5" },
        ],
      },
    });
    wrappers.push(wrapper);

    const input = wrapper.get<HTMLInputElement>("[data-address-input]");
    expect(input.element.value).toBe("3R × 2C");
    await input.trigger("focus");
    expect(input.element.value).toBe("A1");
    await input.trigger("blur");
    expect(input.element.value).toBe("3R × 2C");

    await wrapper.get("[data-address-names-trigger]").trigger("click");
    const menu = new DOMWrapper(document.body).get(".workbook-formula-bar__address-menu");
    expect(menu.findAll("[data-address-defined-name]").map((item) => item.text())).toEqual([
      "TaxRate=Sheet1!$B$1",
      "Totals=Sheet1!$A$1:$A$5",
    ]);
    await menu.get('[data-address-defined-name="Totals"]').trigger("click");
    expect(wrapper.emitted("navigate")).toEqual([["Totals"]]);
  });
});

describe("useWorkspaceControllerSheets multi-sheet grouping and batch commands", () => {
  test("supports Ctrl/Shift tab grouping, active preservation within group, and reconciliation", () => {
    const { session, activeSheet, sheets, controller } = createSheetsController([
      "Sheet1",
      "Sheet2",
      "Sheet3",
      "Sheet4",
    ]);
    const id1 = sheets.value[0]!.id;
    const id2 = sheets.value[1]!.id;
    const id3 = sheets.value[2]!.id;
    const id4 = sheets.value[3]!.id;

    expect(controller.groupedSheetIds.value).toEqual([]);
    expect(controller.isGrouped.value).toBe(false);

    // Ctrl+Click adds Sheet3 to [Sheet1]
    controller.selectSheetGroup(id3, { ctrlKey: true });
    expect(controller.groupedSheetIds.value).toEqual([id1, id3]);
    expect(controller.isGrouped.value).toBe(true);
    expect(activeSheet.value.id).toBe(id1);

    // Plain click on tab already inside the group activates it without breaking group
    controller.selectSheetGroup(id3);
    expect(activeSheet.value.id).toBe(id3);
    expect(controller.groupedSheetIds.value).toEqual([id1, id3]);
    expect(controller.isGrouped.value).toBe(true);

    // Ctrl+Click on active grouped tab removes it and activates remaining grouped tab
    controller.selectSheetGroup(id3, { ctrlKey: true });
    expect(controller.groupedSheetIds.value).toEqual([id1]);
    expect(activeSheet.value.id).toBe(id1);
    expect(controller.isGrouped.value).toBe(false);

    // Shift+Click selects contiguous visible range
    controller.selectSheetGroup(id3, { shiftKey: true });
    expect(controller.groupedSheetIds.value).toEqual([id1, id2, id3]);
    expect(controller.isGrouped.value).toBe(true);

    // Deleting a non-active member reconciles the group
    controller.deleteSheet(id2);
    expect(controller.groupedSheetIds.value).toEqual([id1, id3]);
    expect(controller.isGrouped.value).toBe(true);

    // Plain click on ungrouped tab resets group to [id4]
    controller.selectSheetGroup(id4);
    expect(controller.groupedSheetIds.value).toEqual([id4]);
    expect(controller.isGrouped.value).toBe(false);
    expect(activeSheet.value.id).toBe(id4);

    // Select all visible sheets & ungroup
    controller.selectAllVisibleSheets();
    expect(controller.groupedSheetIds.value).toEqual([id1, id3, id4]);
    expect(controller.isGrouped.value).toBe(true);

    // Adding a sheet activates the new sheet and reconciles group
    controller.addSheet();
    expect(controller.isGrouped.value).toBe(false);
    expect(session.workbook.sheets.size).toBe(4);
  });

  test("executes atomic batch color, hide, unhide, and delete commands with single undo", () => {
    const { session, activeSheet, sheets, controller, undo, redo } = createSheetsController([
      "Sheet1",
      "Sheet2",
      "Sheet3",
    ]);
    const id1 = sheets.value[0]!.id;
    const id2 = sheets.value[1]!.id;
    const id3 = sheets.value[2]!.id;

    controller.selectSheetGroup(id2, { ctrlKey: true });
    expect(controller.colorGroupedSheets([id1, id2], "#12ab34")).toBe(true);
    expect(session.workbook.sheets.get(id1)?.properties.tabColor).toBe("#12AB34");
    expect(session.workbook.sheets.get(id2)?.properties.tabColor).toBe("#12AB34");
    expect(session.history.undoStack).toHaveLength(1);
    expect(undo()).toBe(true);
    expect(session.workbook.sheets.get(id1)?.properties.tabColor).toBeUndefined();
    expect(session.workbook.sheets.get(id2)?.properties.tabColor).toBeUndefined();
    expect(redo()).toBe(true);
    expect(session.workbook.sheets.get(id2)?.properties.tabColor).toBe("#12AB34");

    // Cannot hide all visible sheets
    expect(controller.hideGroupedSheets([id1, id2, id3])).toBe(false);

    // Batch hide [id1, id2] rotates active to id3 and clears group in 1 undo step
    expect(controller.hideGroupedSheets([id1, id2])).toBe(true);
    expect(session.workbook.sheets.get(id1)?.properties.hidden).toBe(true);
    expect(session.workbook.sheets.get(id2)?.properties.hidden).toBe(true);
    expect(activeSheet.value.id).toBe(id3);
    expect(controller.isGrouped.value).toBe(false);
    expect(undo()).toBe(true);
    expect(session.workbook.sheets.get(id1)?.properties.hidden).toBe(false);
    expect(session.workbook.sheets.get(id2)?.properties.hidden).toBe(false);
    expect(activeSheet.value.id).toBe(id1);

    // Batch unhide multiple sheets atomically
    expect(controller.hideGroupedSheets([id1, id2])).toBe(true);
    expect(controller.unhideSelectedSheets([id1, id2])).toBe(true);
    expect(session.workbook.sheets.get(id1)?.properties.hidden).toBe(false);
    expect(session.workbook.sheets.get(id2)?.properties.hidden).toBe(false);
    expect(activeSheet.value.id).toBe(id1);

    // Cannot delete all visible sheets
    expect(controller.deleteGroupedSheets([id1, id2, id3])).toBe(false);

    // Batch delete [id1, id2] leaves id3 in 1 undo step
    expect(controller.deleteGroupedSheets([id1, id2])).toBe(true);
    expect(sheets.value.map((sheet) => sheet.id)).toEqual([id3]);
    expect(activeSheet.value.id).toBe(id3);
    expect(undo()).toBe(true);
    expect(sheets.value.map((sheet) => sheet.id)).toEqual([id1, id2, id3]);
  });

  test("respects pinned visual order when Shift+Clicking and skips hidden sheets", () => {
    const { session, sheets, controller } = createSheetsController([
      "First",
      "Hidden",
      "Pinned",
      "Last",
    ]);
    const [firstSheet, hiddenSheet, pinnedSheet] = sheets.value;
    const firstId = firstSheet!.id;
    const hiddenId = hiddenSheet!.id;
    const pinnedId = pinnedSheet!.id;
    executeWorkbookCommand(
      session,
      createSetSheetPropertiesCommand(session.workbook, hiddenId, { hidden: true }),
    );
    executeWorkbookCommand(
      session,
      createSetSheetPropertiesCommand(session.workbook, pinnedId, { pinned: true }),
    );
    // Visual order is: Pinned, First, Last (skipping hidden)
    controller.selectSheetGroup(pinnedId, { shiftKey: true });
    expect(controller.groupedSheetIds.value).toEqual([pinnedId, firstId]);
  });
});

describe("WorkbookSheetTabs and SheetTabMenu grouped UI", () => {
  test("applies .is-grouped, shows group badge, keeps group on right-click, and routes batch menu actions", async () => {
    const i18n = createI18nWithNewKeys();
    const sheets = [
      createSheet("Alpha", "s1"),
      createSheet("Beta", "s2"),
      createSheet("Gamma", "s3"),
    ];
    const baseActions = createSheetTabActions();
    const hideMany = vi.fn();
    const deleteMany = vi.fn();
    const colorMany = vi.fn();
    const ungroup = vi.fn();
    const selectAll = vi.fn();
    const wrapper = mount(WorkbookSheetTabs, {
      attachTo: document.body,
      global: { plugins: [i18n] },
      props: {
        sheets,
        activeSheetId: "s1",
        actions: {
          ...baseActions,
          hideMany,
          deleteMany,
          colorMany,
          ungroup,
          selectAll,
        },
      },
    });
    wrappers.push(wrapper);

    await wrapper
      .get('[title="Beta (double-click to rename)"]')
      .trigger("click", { ctrlKey: true });
    expect(wrapper.get("[data-sheet-group-badge]").text()).toBe("Group (2)");
    expect(wrapper.get('[title="Alpha (double-click to rename)"]').classes()).toContain(
      "is-grouped",
    );
    expect(wrapper.get('[title="Beta (double-click to rename)"]').classes()).toContain(
      "is-grouped",
    );
    expect(wrapper.get('[title="Gamma (double-click to rename)"]').classes()).not.toContain(
      "is-grouped",
    );

    // Plain click inside group activates Beta without breaking the group
    await wrapper.get('[title="Beta (double-click to rename)"]').trigger("click");
    expect(baseActions.select).toHaveBeenCalledWith("s2");
    expect(wrapper.get("[data-sheet-group-badge]").text()).toBe("Group (2)");

    // Right-click a grouped tab keeps the group intact and shows batch menu
    await wrapper.get('[title="Alpha (double-click to rename)"]').trigger("contextmenu");
    const menu = new DOMWrapper(document.body).get('[role="menu"]');
    expect(menu.get('[data-sheet-tab-action="rename"]').attributes("aria-disabled")).toBe("true");
    expect(menu.get('[data-sheet-tab-action="duplicate"]').attributes("aria-disabled")).toBe(
      "true",
    );
    expect(menu.get('[data-sheet-tab-action="protect"]').attributes("aria-disabled")).toBe("true");
    expect(menu.get('[data-sheet-tab-action="move-left"]').attributes("aria-disabled")).toBe(
      "true",
    );
    expect(menu.get('[data-sheet-tab-action="move-right"]').attributes("aria-disabled")).toBe(
      "true",
    );
    expect(menu.get('[data-sheet-tab-action="hide"]').text()).toBe("Hide Selected (2)");
    expect(menu.get('[data-sheet-tab-action="delete"]').text()).toBe("Delete Selected (2)");
    expect(menu.get('[data-sheet-tab-action="select-all"]').text()).toBe("Select All Sheets");
    expect(menu.get('[data-sheet-tab-action="ungroup"]').text()).toBe("Ungroup Sheets");

    await menu.get('[data-sheet-tab-action="hide"]').trigger("click");
    expect(hideMany).toHaveBeenCalledExactlyOnceWith(["s1", "s2"]);

    await wrapper.get('[title="Alpha (double-click to rename)"]').trigger("contextmenu");
    await new DOMWrapper(document.body).get('[data-sheet-tab-action="delete"]').trigger("click");
    expect(deleteMany).toHaveBeenCalledExactlyOnceWith(["s1", "s2"]);

    await wrapper.get('[title="Alpha (double-click to rename)"]').trigger("contextmenu");
    await new DOMWrapper(document.body).get('[data-sheet-tab-action="ungroup"]').trigger("click");
    expect(ungroup).toHaveBeenCalledTimes(1);

    await wrapper.get('[title="Alpha (double-click to rename)"]').trigger("contextmenu");
    await new DOMWrapper(document.body)
      .get('[data-sheet-tab-action="select-all"]')
      .trigger("click");
    expect(selectAll).toHaveBeenCalledTimes(1);

    // Right-clicking an ungrouped tab shows single-sheet menu
    await wrapper.get('[title="Gamma (double-click to rename)"]').trigger("contextmenu");
    const singleMenu = new DOMWrapper(document.body).get('[role="menu"]');
    expect(singleMenu.get('[data-sheet-tab-action="rename"]').attributes("aria-disabled")).toBe(
      "false",
    );
    expect(singleMenu.find('[data-sheet-tab-action="ungroup"]').exists()).toBe(false);
    expect(singleMenu.get('[data-sheet-tab-action="delete"]').text()).toBe("Delete");
  });

  test("SheetTabMenu applies tab color when groupedCount > 1", async () => {
    const i18n = createI18nWithNewKeys();
    const sheet = createSheet("Alpha", "s1");
    const wrapper = mount(SheetTabMenu, {
      attachTo: document.body,
      global: { plugins: [i18n] },
      props: {
        sheet,
        anchor: null,
        sheetCount: 3,
        sheetIndex: 0,
        groupedCount: 2,
        isOpen: true,
      },
    });
    wrappers.push(wrapper);

    const menu = new DOMWrapper(document.body).get('[role="menu"]');
    await menu.get('[data-sheet-tab-action="tab-color"]').trigger("click");
    const panel = new DOMWrapper(document.body).get(".sheet-tab-color-panel");
    await panel.get("[data-color-swatch]").trigger("click");
    expect(wrapper.emitted("tabColor")?.[0]?.[0]).toMatch(/^#[0-9A-F]{6}$/);
  });
});

describe("WorksheetOperationsMenu multi-select Unhide dialog", () => {
  test("supports checkboxes, Select all, Unhide (N), and double-click quick single restore", async () => {
    const i18n = createI18nWithNewKeys();
    const s1 = createSheet("Main", "s1");
    const s2 = createSheet("HiddenA", "s2");
    s2.properties.hidden = true;
    const s3 = createSheet("HiddenB", "s3");
    s3.properties.hidden = true;

    const wrapper = mount(WorksheetOperationsMenu, {
      attachTo: document.body,
      global: { plugins: [i18n] },
      props: {
        sheets: [s1, s2, s3],
        activeSheetId: "s1",
      },
    });
    wrappers.push(wrapper);

    await wrapper.get('[data-ribbon-action="worksheet-operations"]').trigger("click");
    await new DOMWrapper(document.body).get('[data-worksheet-action="restore"]').trigger("click");

    const body = new DOMWrapper(document.body);
    const confirmBtn = body.get<HTMLButtonElement>(".t-dialog__confirm");
    expect(confirmBtn.text()).toBe("Unhide (0)");
    expect(confirmBtn.element.disabled).toBe(true);

    // Check first hidden sheet
    await body.get('[data-worksheet-unhide-checkbox="s2"]').trigger("click");
    expect(confirmBtn.text()).toBe("Unhide (1)");
    expect(confirmBtn.element.disabled).toBe(false);

    // Select all selects both
    await body.get("[data-worksheet-unhide-select-all]").trigger("click");
    expect(confirmBtn.text()).toBe("Unhide (2)");

    // Select all again clears both
    await body.get("[data-worksheet-unhide-select-all]").trigger("click");
    expect(confirmBtn.text()).toBe("Unhide (0)");
    expect(confirmBtn.element.disabled).toBe(true);

    // Check both and confirm
    await body.get("[data-worksheet-unhide-select-all]").trigger("click");
    await confirmBtn.trigger("click");
    expect(wrapper.emitted("unhideMultiple")).toEqual([[["s2", "s3"]]]);

    // Reopen and double-click single row for quick restore
    await wrapper.get('[data-ribbon-action="worksheet-operations"]').trigger("click");
    await body.get('[data-worksheet-action="restore"]').trigger("click");
    await body.get('[data-worksheet-unhide-row="s3"]').trigger("dblclick");
    expect(wrapper.emitted("restore")?.at(-1)).toEqual(["s3"]);
  });
});
