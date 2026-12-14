import { DOMWrapper, mount } from "@vue/test-utils";
import { afterEach, describe, expect, test, vi } from "vitest";
import { defineComponent, effectScope, reactive, ref } from "vue";
import { captureCellFill } from "@sheetcraft/core/cell-autofill";
import {
  createWorkbookSession,
  executeReplaceableWorkbookCommand,
  redoWorkbookCommand,
  undoWorkbookCommand,
} from "@sheetcraft/core/history";
import { createSequentialIdFactory } from "@sheetcraft/core/runtime";
import {
  getActiveSheet,
  getCellStyle,
  getCellValue,
  setCellStyle,
  setCellValue,
  type CellRange,
} from "@sheetcraft/core/workbook";
import type { SheetViewportLayout } from "@sheetcraft/sheet-engine/viewport-layout";
import { createCellFillActions } from "../../../modules/sheet-grid/cell-fill-actions";
import SheetFillDragContextMenu from "../../../modules/sheet-grid/components/SheetFillDragContextMenu.vue";
import { useFillDrag } from "../../../modules/sheet-grid/composables/useFillDrag";
import { useSheetAutoFill } from "../../../modules/sheet-grid/composables/useSheetAutoFill";
import { createAppI18n } from "../../../shared/i18n";

const wrappers: Array<{ unmount(): void }> = [];

afterEach(() => {
  window.dispatchEvent(new MouseEvent("mouseup", { buttons: 0 }));
  for (const wrapper of wrappers.splice(0)) wrapper.unmount();
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

function createI18nWithFillDragMenuKeys() {
  const i18n = createAppI18n("en-US");
  i18n.global.mergeLocaleMessage("en-US", {
    fillDragMenu: {
      copy: "Copy Cells",
      series: "Fill Series",
      formatsOnly: "Fill Formatting Only",
      withoutFormatting: "Fill Without Formatting",
      dateDay: "Fill Days",
      dateWeekday: "Fill Weekdays",
      dateMonth: "Fill Months",
      dateYear: "Fill Years",
      linearTrend: "Linear Trend",
      growthTrend: "Growth Trend",
      flashFill: "Flash Fill",
    },
  });
  return i18n;
}

function createMockLayout(): SheetViewportLayout {
  return {
    getCellViewportRect: () => ({ x: 0, y: 0, width: 20, height: 20 }),
    getPaneForAddress: () => "body",
    panes: { body: { clip: { x: 0, y: 0, width: 200, height: 200 } } },
    getRangeFragments: () => [],
  } as unknown as SheetViewportLayout;
}

describe("useFillDrag right-button drag and contextmenu suppression", () => {
  test("tracks right-drag, passes triggerButton=2 + pointer coords, suppresses contextmenu, and cleans up", () => {
    vi.useFakeTimers();
    try {
      const scope = effectScope();
      const commit = vi.fn();
      const drag = scope.run(() =>
        useFillDrag({
          getBounds: () => ({ rowCount: 20, columnCount: 10 }),
          getCaptureTarget: () => document.body,
          getCellAtClientPoint: (x) => ({ row: Math.floor(x / 10), column: 1 }),
          getSourceRange: () => ({
            start: { row: 1, column: 1 },
            end: { row: 2, column: 1 },
          }),
          getScroller: () => null,
          getViewportSize: () => ({ width: 320, height: 240 }),
          onCommit: commit,
          onEnsureGridExtentContains: vi.fn(),
          onEnsureGridExtentCoversViewport: vi.fn(),
          onScrollPositionChange: vi.fn(),
        }),
      )!;

      try {
        drag.start(
          new MouseEvent("mousedown", { button: 2, buttons: 2, clientX: 15, clientY: 15 }),
        );
        window.dispatchEvent(
          new MouseEvent("mousemove", { button: 2, buttons: 2, clientX: 45, clientY: 20 }),
        );

        const duringDragContext = new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
        });
        const bubbleSpy = vi.fn();
        document.body.addEventListener("contextmenu", bubbleSpy);
        document.body.dispatchEvent(duringDragContext);
        expect(duringDragContext.defaultPrevented).toBe(true);
        expect(bubbleSpy).not.toHaveBeenCalled();

        window.dispatchEvent(
          new MouseEvent("mouseup", { button: 2, buttons: 0, clientX: 45, clientY: 88 }),
        );
        expect(commit).toHaveBeenCalledWith(
          expect.objectContaining({
            direction: "down",
            target: { start: { row: 3, column: 1 }, end: { row: 4, column: 1 } },
          }),
          { copy: false, triggerButton: 2, clientX: 45, clientY: 88 },
        );

        // Contextmenu fired right on release tick is suppressed
        const onReleaseContext = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
        document.body.dispatchEvent(onReleaseContext);
        expect(onReleaseContext.defaultPrevented).toBe(true);
        expect(bubbleSpy).not.toHaveBeenCalled();

        // Subsequent contextmenu after release tick is not suppressed
        vi.runAllTimers();
        const laterContext = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
        document.body.dispatchEvent(laterContext);
        expect(laterContext.defaultPrevented).toBe(false);
        expect(bubbleSpy).toHaveBeenCalledTimes(1);
        document.body.removeEventListener("contextmenu", bubbleSpy);
      } finally {
        scope.stop();
      }
    } finally {
      vi.useRealTimers();
    }
  });

  test("Escape cancels right-drag without calling onCommit", () => {
    const scope = effectScope();
    const commit = vi.fn();
    const drag = scope.run(() =>
      useFillDrag({
        getBounds: () => ({ rowCount: 20, columnCount: 10 }),
        getCaptureTarget: () => document.body,
        getCellAtClientPoint: (x) => ({ row: Math.floor(x / 10), column: 1 }),
        getSourceRange: () => ({
          start: { row: 1, column: 1 },
          end: { row: 2, column: 1 },
        }),
        getScroller: () => null,
        getViewportSize: () => ({ width: 320, height: 240 }),
        onCommit: commit,
        onEnsureGridExtentContains: vi.fn(),
        onEnsureGridExtentCoversViewport: vi.fn(),
        onScrollPositionChange: vi.fn(),
      }),
    )!;
    try {
      drag.start(new MouseEvent("mousedown", { button: 2, buttons: 2, clientX: 15 }));
      window.dispatchEvent(new MouseEvent("mousemove", { button: 2, buttons: 2, clientX: 45 }));
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
      expect(commit).not.toHaveBeenCalled();
      expect(drag.preview.value).toBeUndefined();
    } finally {
      scope.stop();
    }
  });
});

describe("useSheetAutoFill right-click context fill detection", () => {
  function mountAutoFillHarness(options: {
    range: CellRange;
    setupSheet: (sheet: ReturnType<typeof getActiveSheet>) => void;
    cellAtClientPoint?: (x: number, y: number) => { row: number; column: number } | null;
  }) {
    const session = reactive(createWorkbookSession({ idFactory: createSequentialIdFactory() }));
    const sheet = getActiveSheet(session.workbook);
    options.setupSheet(sheet);
    const selected = ref(options.range);
    const revision = ref(0);
    const actions = createCellFillActions({
      getWorkbook: () => session.workbook,
      getSheetId: () => sheet.id,
      getRevision: () => revision.value,
      execute: (command, token) => {
        const result = executeReplaceableWorkbookCommand(session, token, command);
        if (result.changed) revision.value++;
        return result;
      },
    });
    let control!: ReturnType<typeof useSheetAutoFill>;
    const wrapper = mount(
      defineComponent({
        setup() {
          control = useSheetAutoFill({
            getSheet: () => sheet,
            getWorkbook: () => session.workbook,
            getRevision: () => revision.value,
            getRange: () => selected.value,
            getCanFill: () => true,
            getLayout: createMockLayout,
            getHeaderSize: () => ({ width: 0, height: 0 }),
            getRoot: () => document.body,
            getScroller: () => null,
            getViewportSize: () => ({ width: 200, height: 200 }),
            getScale: () => 1,
            getContentRowCount: () => 20,
            getCellAtClientPoint:
              options.cellAtClientPoint ??
              ((x, y) => ({ row: Math.floor(y / 20), column: Math.floor(x / 20) })),
            apply: actions.apply,
            onBeforeStart: vi.fn(),
            onResult: vi.fn(),
            onFeedback: vi.fn(),
            onEndSession: vi.fn(),
            onEnsureGridExtentContains: vi.fn(),
            onEnsureGridExtentCoversViewport: vi.fn(),
            onScrollPositionChange: vi.fn(),
            focusGrid: vi.fn(),
          });
          return () => null;
        },
      }),
      { global: { plugins: [createI18nWithFillDragMenuKeys()] } },
    );
    wrappers.push(wrapper);
    return { session, sheet, revision, actions, control, wrapper };
  }

  test("right-drag populates pendingContextFill without mutating workbook, and left-drag clears it", () => {
    const { session, sheet, control } = mountAutoFillHarness({
      range: { start: { row: 0, column: 0 }, end: { row: 1, column: 0 } },
      setupSheet: (current) => {
        setCellValue(current, { row: 0, column: 0 }, 2);
        setCellValue(current, { row: 1, column: 0 }, 4);
      },
    });

    control.start(
      new PointerEvent("pointerdown", { button: 2, buttons: 2, clientX: 10, clientY: 30 }),
    );
    window.dispatchEvent(
      new PointerEvent("pointermove", { button: 2, buttons: 2, clientX: 10, clientY: 70 }),
    );
    window.dispatchEvent(
      new PointerEvent("pointerup", { button: 2, buttons: 0, clientX: 10, clientY: 70 }),
    );

    expect(session.history.undoStack).toHaveLength(0);
    expect(getCellValue(sheet, { row: 2, column: 0 })).toBeNull();
    expect(control.pendingContextFill.value).not.toBeNull();
    expect(control.pendingContextFill.value?.clientX).toBe(10);
    expect(control.pendingContextFill.value?.clientY).toBe(70);
    expect(control.pendingContextFill.value?.direction).toBe("down");
    expect(control.pendingContextFill.value?.linearTrendAvailable).toBe(true);
    expect(control.pendingContextFill.value?.growthTrendAvailable).toBe(true);
    expect(control.pendingContextFill.value?.flashFillAvailable).toBe(false);

    // Left-drag clears pendingContextFill and commits normally
    control.start(
      new PointerEvent("pointerdown", { button: 0, buttons: 1, clientX: 10, clientY: 30 }),
    );
    window.dispatchEvent(
      new PointerEvent("pointermove", { button: 0, buttons: 1, clientX: 10, clientY: 70 }),
    );
    window.dispatchEvent(
      new PointerEvent("pointerup", { button: 0, buttons: 0, clientX: 10, clientY: 70 }),
    );
    expect(control.pendingContextFill.value).toBeNull();
    expect(getCellValue(sheet, { row: 2, column: 0 })).toBe(6);
    expect(getCellValue(sheet, { row: 3, column: 0 })).toBe(8);
  });

  test("detects non-positive growth exclusion and Flash Fill eligibility", () => {
    const zeroCase = mountAutoFillHarness({
      range: { start: { row: 0, column: 0 }, end: { row: 1, column: 0 } },
      setupSheet: (current) => {
        setCellValue(current, { row: 0, column: 0 }, 0);
        setCellValue(current, { row: 1, column: 0 }, 5);
      },
    });
    zeroCase.control.start(
      new PointerEvent("pointerdown", { button: 2, buttons: 2, clientX: 10, clientY: 30 }),
    );
    window.dispatchEvent(
      new PointerEvent("pointermove", { button: 2, buttons: 2, clientX: 10, clientY: 70 }),
    );
    window.dispatchEvent(
      new PointerEvent("pointerup", { button: 2, buttons: 0, clientX: 10, clientY: 70 }),
    );
    expect(zeroCase.control.pendingContextFill.value?.linearTrendAvailable).toBe(true);
    expect(zeroCase.control.pendingContextFill.value?.growthTrendAvailable).toBe(false);

    const flashCase = mountAutoFillHarness({
      range: { start: { row: 0, column: 1 }, end: { row: 0, column: 1 } },
      setupSheet: (current) => {
        setCellValue(current, { row: 0, column: 0 }, "Ada Lovelace");
        setCellValue(current, { row: 1, column: 0 }, "Grace Hopper");
        setCellValue(current, { row: 0, column: 1 }, "Ada");
      },
    });
    flashCase.control.start(
      new PointerEvent("pointerdown", { button: 2, buttons: 2, clientX: 30, clientY: 10 }),
    );
    window.dispatchEvent(
      new PointerEvent("pointermove", { button: 2, buttons: 2, clientX: 30, clientY: 30 }),
    );
    window.dispatchEvent(
      new PointerEvent("pointerup", { button: 2, buttons: 0, clientX: 30, clientY: 30 }),
    );
    expect(flashCase.control.pendingContextFill.value?.flashFillAvailable).toBe(true);
  });
});

describe("cell-fill-actions context fill methods", () => {
  function setupActions() {
    const session = reactive(createWorkbookSession({ idFactory: createSequentialIdFactory() }));
    const sheet = getActiveSheet(session.workbook);
    let revision = 0;
    const actions = createCellFillActions({
      getWorkbook: () => session.workbook,
      getSheetId: () => sheet.id,
      getRevision: () => revision,
      execute: (command, token) => {
        const result = executeReplaceableWorkbookCommand(session, token, command);
        if (result.changed) revision++;
        return result;
      },
    });
    return { session, sheet, actions };
  }

  test("fillMode, fillTrend (vertical & horizontal), flashFill, and cancelContextFill work with single undo", () => {
    const { session, sheet, actions } = setupActions();
    setCellValue(sheet, { row: 0, column: 0 }, 2);
    setCellValue(sheet, { row: 1, column: 0 }, 4);
    setCellStyle(sheet, { row: 0, column: 0 }, { bold: true });
    setCellValue(sheet, { row: 2, column: 0 }, 99);
    setCellStyle(sheet, { row: 2, column: 0 }, { italic: true });

    const plan = captureCellFill(
      session.workbook,
      sheet.id,
      { start: { row: 0, column: 0 }, end: { row: 1, column: 0 } },
      { start: { row: 0, column: 0 }, end: { row: 3, column: 0 } },
    );

    actions.cancelContextFill();
    expect(session.history.undoStack).toHaveLength(0);

    // Fill Formatting Only preserves values while copying style
    expect(actions.fillMode(plan, "fillFormatsOnly").ok).toBe(true);
    expect(getCellValue(sheet, { row: 2, column: 0 })).toBe(99);
    expect(getCellStyle(sheet, { row: 2, column: 0 })?.bold).toBe(true);
    expect(undoWorkbookCommand(session)).toBe(true);
    expect(getCellStyle(sheet, { row: 2, column: 0 })?.italic).toBe(true);

    // Linear Trend vertical
    expect(actions.fillTrend(plan, "linear").ok).toBe(true);
    expect(getCellValue(sheet, { row: 2, column: 0 })).toBe(6);
    expect(getCellValue(sheet, { row: 3, column: 0 })).toBe(8);
    expect(undoWorkbookCommand(session)).toBe(true);
    expect(getCellValue(sheet, { row: 2, column: 0 })).toBe(99);

    // Growth Trend horizontal
    setCellValue(sheet, { row: 5, column: 0 }, 3);
    setCellValue(sheet, { row: 5, column: 1 }, 6);
    const horizontalPlan = captureCellFill(
      session.workbook,
      sheet.id,
      { start: { row: 5, column: 0 }, end: { row: 5, column: 1 } },
      { start: { row: 5, column: 0 }, end: { row: 5, column: 3 } },
    );
    expect(actions.fillTrend(horizontalPlan, "growth").ok).toBe(true);
    expect(getCellValue(sheet, { row: 5, column: 2 })).toBeCloseTo(12, 6);
    expect(getCellValue(sheet, { row: 5, column: 3 })).toBeCloseTo(24, 6);
    expect(redoWorkbookCommand(session)).toBe(false);

    // Flash Fill
    setCellValue(sheet, { row: 0, column: 3 }, "Alice Smith");
    setCellValue(sheet, { row: 1, column: 3 }, "Bob Jones");
    setCellValue(sheet, { row: 0, column: 4 }, "Alice");
    const flashPlan = captureCellFill(
      session.workbook,
      sheet.id,
      { start: { row: 0, column: 4 }, end: { row: 0, column: 4 } },
      { start: { row: 0, column: 4 }, end: { row: 1, column: 4 } },
    );
    expect(actions.flashFill(flashPlan).ok).toBe(true);
    expect(getCellValue(sheet, { row: 1, column: 4 })).toBe("Bob");
  });
});

describe("SheetFillDragContextMenu", () => {
  test("renders conditional date, trend, and flash fill items and dismisses without side effects", async () => {
    const i18n = createI18nWithFillDragMenuKeys();
    const wrapper = mount(SheetFillDragContextMenu, {
      attachTo: document.body,
      global: { plugins: [i18n] },
      props: {
        clientX: 120,
        clientY: 160,
        availableModes: [
          "copy",
          "series",
          "fillFormatsOnly",
          "fillWithoutFormatting",
          "dateDay",
          "dateWeekday",
          "dateMonth",
          "dateYear",
        ],
        linearTrendAvailable: true,
        growthTrendAvailable: false,
        flashFillAvailable: true,
      },
    });
    wrappers.push(wrapper);

    const menu = new DOMWrapper(document.body).get("[data-fill-drag-context-menu]");
    expect(menu.findAll('[role="menuitem"]').map((item) => item.text())).toEqual([
      "Copy Cells",
      "Fill Series",
      "Fill Formatting Only",
      "Fill Without Formatting",
      "Fill Days",
      "Fill Weekdays",
      "Fill Months",
      "Fill Years",
      "Linear Trend",
      "Growth Trend",
      "Flash Fill",
    ]);
    expect(menu.get('[data-fill-drag-action="growth-trend"]').attributes("aria-disabled")).toBe(
      "true",
    );

    await menu.get('[data-fill-drag-action="linear-trend"]').trigger("click");
    expect(wrapper.emitted("selectTrend")).toEqual([["linear"]]);
    expect(wrapper.emitted("close")?.at(-1)).toEqual([true]);

    await menu.get('[data-fill-drag-action="flash-fill"]').trigger("click");
    expect(wrapper.emitted("selectFlashFill")).toEqual([[]]);

    // Escape closes without emitting any action
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await wrapper.vm.$nextTick();
    expect(wrapper.emitted("close")?.at(-1)).toEqual([true]);

    // Outside click dismisses
    document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    await wrapper.vm.$nextTick();
    expect(wrapper.emitted("close")?.at(-1)).toEqual([false]);
  });

  test("omits date units and Flash Fill when unavailable", () => {
    const i18n = createI18nWithFillDragMenuKeys();
    const wrapper = mount(SheetFillDragContextMenu, {
      attachTo: document.body,
      global: { plugins: [i18n] },
      props: {
        clientX: 40,
        clientY: 50,
        availableModes: ["copy", "fillFormatsOnly", "fillWithoutFormatting"],
        linearTrendAvailable: false,
        growthTrendAvailable: false,
        flashFillAvailable: false,
      },
    });
    wrappers.push(wrapper);

    const menu = new DOMWrapper(document.body).get("[data-fill-drag-context-menu]");
    expect(menu.find('[data-fill-drag-action="date-day"]').exists()).toBe(false);
    expect(menu.find('[data-fill-drag-action="flash-fill"]').exists()).toBe(false);
    expect(menu.get('[data-fill-drag-action="series"]').attributes("aria-disabled")).toBe("true");
    expect(menu.get('[data-fill-drag-action="linear-trend"]').attributes("aria-disabled")).toBe(
      "true",
    );
  });
});
