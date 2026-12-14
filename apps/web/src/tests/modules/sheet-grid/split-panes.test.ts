import { mount } from "@vue/test-utils";
import { nextTick, ref } from "vue";
import { beforeAll, describe, expect, test, vi } from "vitest";
import { createSheetGeometry } from "@sheetcraft/sheet-engine/geometry";
import type { SheetViewMode } from "@sheetcraft/sheet-engine/page-layout";
import { createSheetViewportLayout } from "@sheetcraft/sheet-engine/viewport-layout";
import {
  createColumnVisibilityIndex,
  createRowVisibilityIndex,
} from "@sheetcraft/sheet-engine/visibility";
import {
  createSheetRenderFrame,
  getSurfaceCell,
} from "../../../modules/sheet-rendering/sheet-render-frame";
import { useSheetSplitPanes } from "../../../modules/sheet-grid/composables/useSheetSplitPanes";
import SheetSplitHandles from "../../../modules/sheet-grid/components/SheetSplitHandles.vue";
import ViewToolbar from "../../../modules/view-tools/components/ViewToolbar.vue";
import { createAppI18n, loadLocaleMessages } from "../../../shared/i18n";

let enMessages!: Awaited<ReturnType<typeof loadLocaleMessages>>;
let zhMessages!: Awaited<ReturnType<typeof loadLocaleMessages>>;

beforeAll(async () => {
  [enMessages, zhMessages] = await Promise.all([
    loadLocaleMessages("en-US"),
    loadLocaleMessages("zh-CN"),
  ]);
});

function createPointerEvent(
  type: "pointerdown" | "pointermove" | "pointerup" | "pointercancel",
  options: MouseEventInit & { pointerId?: number; button?: number },
): PointerEvent {
  const event = new MouseEvent(type, { button: 0, ...options }) as PointerEvent;
  Object.defineProperty(event, "pointerId", { value: options.pointerId ?? 1 });
  return event;
}

function createSplitToolbarI18n(locale: "en-US" | "zh-CN" = "en-US") {
  const base = locale === "zh-CN" ? zhMessages : enMessages;
  const splitMessages =
    locale === "zh-CN"
      ? {
          split: "拆分窗格",
          unsplit: "取消拆分",
          splitTooltip: "将窗口拆分为可独立滚动的窗格",
        }
      : {
          split: "Split",
          unsplit: "Remove Split",
          splitTooltip: "Split window into independently scrollable panes",
        };
  return createAppI18n(locale, {
    [locale]: {
      ...base,
      viewTools: {
        ...base.viewTools,
        ...splitMessages,
      },
    },
  });
}

describe("sheet-render-frame with split panes", () => {
  test("projects column and row headers for all split panes using each pane scroll and clip", () => {
    const geometry = createSheetGeometry({
      rowCount: 16,
      columnCount: 10,
      rowHeight: 20,
      columnWidth: 40,
    });
    const layout = createSheetViewportLayout({
      geometry,
      rows: createRowVisibilityIndex({ rowCount: 16, defaultRowHeight: 20 }),
      columns: createColumnVisibilityIndex({ columnCount: 10, defaultColumnWidth: 40 }),
      split: {
        splitX: 80,
        splitY: 40,
        scrollX: { primary: 40, secondary: 120 },
        scrollY: { primary: 20, secondary: 100 },
      },
      viewportSize: { width: 200, height: 120 },
    });

    const frame = createSheetRenderFrame(layout, { width: 36, height: 24 }, 1);

    expect(frame.columnHeaders[0]?.clip).toEqual({ x: 36, y: 0, width: 80, height: 24 });
    expect(frame.columnHeaders[1]?.clip).toEqual({ x: 116, y: 0, width: 120, height: 24 });
    expect(frame.columnHeaders[0]?.items).toEqual([
      { index: 1, offset: 36, size: 40 },
      { index: 2, offset: 76, size: 40 },
    ]);
    expect(frame.columnHeaders[1]?.items).toEqual([
      { index: 3, offset: 116, size: 40 },
      { index: 4, offset: 156, size: 40 },
      { index: 5, offset: 196, size: 40 },
    ]);

    expect(frame.rowHeaders[0]?.clip).toEqual({ x: 0, y: 24, width: 36, height: 40 });
    expect(frame.rowHeaders[1]?.clip).toEqual({ x: 0, y: 64, width: 36, height: 80 });
    expect(frame.rowHeaders[0]?.items).toEqual([
      { index: 1, offset: 24, size: 20 },
      { index: 2, offset: 44, size: 20 },
    ]);
    expect(frame.rowHeaders[1]?.items).toEqual([
      { index: 5, offset: 64, size: 20 },
      { index: 6, offset: 84, size: 20 },
      { index: 7, offset: 104, size: 20 },
      { index: 8, offset: 124, size: 20 },
    ]);

    // Hit testing resolves exact pane cell
    expect(getSurfaceCell(frame, { x: 37, y: 25 })).toEqual({ row: 1, column: 1 });
    expect(getSurfaceCell(frame, { x: 117, y: 25 })).toEqual({ row: 1, column: 3 });
    expect(getSurfaceCell(frame, { x: 37, y: 65 })).toEqual({ row: 5, column: 1 });
    expect(getSurfaceCell(frame, { x: 117, y: 65 })).toEqual({ row: 5, column: 3 });
  });

  test("projects headers cleanly for 2-way horizontal and vertical splits", () => {
    const geometry = createSheetGeometry({
      rowCount: 12,
      columnCount: 8,
      rowHeight: 20,
      columnWidth: 40,
    });
    const rows = createRowVisibilityIndex({ rowCount: 12, defaultRowHeight: 20 });
    const columns = createColumnVisibilityIndex({ columnCount: 8, defaultColumnWidth: 40 });

    const horizontalFrame = createSheetRenderFrame(
      createSheetViewportLayout({
        geometry,
        rows,
        columns,
        split: {
          splitX: 0,
          splitY: 40,
          scrollX: { primary: 0, secondary: 40 },
          scrollY: { primary: 20, secondary: 80 },
        },
        viewportSize: { width: 160, height: 100 },
      }),
      { width: 36, height: 24 },
      1,
    );
    expect(horizontalFrame.columnHeaders[0]?.clip.width).toBe(0);
    expect(horizontalFrame.columnHeaders[1]?.items.map((c) => c.index)).toEqual([1, 2, 3, 4]);
    expect(horizontalFrame.rowHeaders[0]?.items.map((r) => r.index)).toEqual([1, 2]);
    expect(horizontalFrame.rowHeaders[1]?.items.map((r) => r.index)).toEqual([4, 5, 6]);

    const verticalFrame = createSheetRenderFrame(
      createSheetViewportLayout({
        geometry,
        rows,
        columns,
        split: {
          splitX: 80,
          splitY: 0,
          scrollX: { primary: 40, secondary: 160 },
          scrollY: { primary: 0, secondary: 40 },
        },
        viewportSize: { width: 200, height: 100 },
      }),
      { width: 36, height: 24 },
      1,
    );
    expect(verticalFrame.rowHeaders[0]?.clip.height).toBe(0);
    expect(verticalFrame.rowHeaders[1]?.items.map((r) => r.index)).toEqual([2, 3, 4, 5, 6]);
    expect(verticalFrame.columnHeaders[0]?.items.map((c) => c.index)).toEqual([1, 2]);
    expect(verticalFrame.columnHeaders[1]?.items.map((c) => c.index)).toEqual([4, 5, 6]);
  });
});

describe("useSheetSplitPanes", () => {
  test("toggles 4-way, 2-way, and A1 fallback splits and handles unfreezing", () => {
    const sheetId = ref("sheet-1");
    const viewMode = ref<SheetViewMode>("normal");
    const freezePanes = ref({ rows: 1, columns: 1 });
    const unfreeze = vi.fn(() => {
      freezePanes.value = { rows: 0, columns: 0 };
    });

    const panes = useSheetSplitPanes({
      getSheetId: () => sheetId.value,
      getViewMode: () => viewMode.value,
      getFreezePanes: () => freezePanes.value,
      getCellOffset: (address) => ({ x: address.column * 80, y: address.row * 24 }),
    });

    // Unfreezes first when frozen, then places split at active cell's top-left
    panes.toggleSplit(
      { row: 4, column: 3 },
      { width: 800, height: 600 },
      freezePanes.value,
      unfreeze,
    );
    expect(unfreeze).toHaveBeenCalledTimes(1);
    expect(panes.splitActive.value).toBe(true);
    expect(panes.split.value).toEqual({
      splitX: 240,
      splitY: 96,
      scrollX: { primary: 0, secondary: 240 },
      scrollY: { primary: 0, secondary: 96 },
    });

    // Second toggle clears split
    panes.toggleSplit({ row: 4, column: 3 }, { width: 800, height: 600 });
    expect(panes.splitActive.value).toBe(false);
    expect(panes.split.value).toBeUndefined();

    // A1 falls back to ~50% width and height
    panes.toggleSplit({ row: 0, column: 0 }, { width: 800, height: 600 });
    expect(panes.split.value).toMatchObject({ splitX: 400, splitY: 300 });
    panes.clearSplit();

    // row === 0 -> vertical-only split; col === 0 -> horizontal-only split
    panes.toggleSplit({ row: 0, column: 2 }, { width: 800, height: 600 });
    expect(panes.split.value).toMatchObject({ splitX: 160, splitY: 0 });
    panes.clearSplit();

    panes.toggleSplit({ row: 3, column: 0 }, { width: 800, height: 600 });
    expect(panes.split.value).toMatchObject({ splitX: 0, splitY: 72 });
  });

  test("maintains per-sheet state and clears on sheet switch, non-normal view, and freeze activation", () => {
    const sheetId = ref("sheet-1");
    const viewMode = ref<SheetViewMode>("normal");
    const freezePanes = ref({ rows: 0, columns: 0 });

    const panes = useSheetSplitPanes({
      getSheetId: () => sheetId.value,
      getViewMode: () => viewMode.value,
      getFreezePanes: () => freezePanes.value,
    });

    panes.toggleSplit({ row: 2, column: 2 }, { width: 800, height: 600 });
    expect(panes.splitActive.value).toBe(true);

    // Switching to another sheet has no split (per-sheet state isolated)
    sheetId.value = "sheet-2";
    expect(panes.splitActive.value).toBe(false);
    expect(panes.split.value).toBeUndefined();

    // Switching back retains sheet-1's view-only split state
    sheetId.value = "sheet-1";
    expect(panes.splitActive.value).toBe(true);

    // Entering non-normal view clears split permanently
    viewMode.value = "page-layout";
    expect(panes.splitActive.value).toBe(false);
    viewMode.value = "normal";
    expect(panes.splitActive.value).toBe(false);

    // Activating freeze clears split permanently
    panes.toggleSplit({ row: 2, column: 2 }, { width: 800, height: 600 });
    expect(panes.splitActive.value).toBe(true);
    freezePanes.value = { rows: 1, columns: 0 };
    expect(panes.splitActive.value).toBe(false);
    freezePanes.value = { rows: 0, columns: 0 };
    expect(panes.splitActive.value).toBe(false);
  });

  test("snaps near-edge divider drags to 0, clears axes on double-click, routes wheel scroll, and tracks focusedPane", () => {
    const panes = useSheetSplitPanes();
    panes.setSplitPosition({ splitX: 200, splitY: 150 }, { width: 800, height: 600 });
    expect(panes.split.value).toMatchObject({ splitX: 200, splitY: 150 });

    // Record focused pane from click points
    expect(panes.focusPaneAtPoint({ x: 50, y: 50 })).toBe("topLeft");
    expect(panes.focusedPane.value).toBe("topLeft");
    expect(panes.focusPaneAtPoint({ x: 300, y: 50 })).toBe("top");
    expect(panes.focusPaneAtPoint({ x: 50, y: 200 })).toBe("left");
    expect(panes.focusPaneAtPoint({ x: 300, y: 200 })).toBe("body");

    // Wheel scroll routes to the exact quadrant and clamps to [0, maxScroll]
    panes.scrollSplitPaneByPoint(
      { x: 50, y: 50 },
      100,
      80,
      { width: 2000, height: 1500 },
      { width: 800, height: 600 },
    );
    expect(panes.split.value?.scrollX).toEqual({ primary: 100, secondary: 200 });
    expect(panes.split.value?.scrollY).toEqual({ primary: 80, secondary: 150 });

    panes.scrollSplitPaneByPoint(
      { x: 500, y: 400 },
      99999,
      -5000,
      { width: 2000, height: 1500 },
      { width: 800, height: 600 },
    );
    expect(panes.split.value?.scrollX).toEqual({ primary: 100, secondary: 1400 }); // 2000 - (800 - 200)
    expect(panes.split.value?.scrollY).toEqual({ primary: 80, secondary: 0 });

    // Snap < 8px and near opposite edge to 0
    panes.setSplitPosition({ splitX: 5 }, { width: 800, height: 600 });
    expect(panes.split.value?.splitX).toBe(0);
    expect(panes.split.value?.splitY).toBe(150);

    panes.setSplitPosition({ splitX: 300 }, { width: 800, height: 600 });
    panes.setSplitPosition({ splitX: 795 }, { width: 800, height: 600 });
    expect(panes.split.value?.splitX).toBe(0);

    // Double-click clear axis
    panes.setSplitPosition({ splitX: 250, splitY: 180 }, { width: 800, height: 600 });
    panes.clearSplitAxis("row");
    expect(panes.split.value).toMatchObject({ splitX: 250, splitY: 0 });
    panes.clearSplitAxis("column");
    expect(panes.split.value).toBeUndefined();
    expect(panes.focusedPane.value).toBe("body");
  });
});

describe("SheetSplitHandles", () => {
  test("renders dividers, intersection grip, and scrollbars, and emits drag, double-click, and scroll events", async () => {
    const i18n = createSplitToolbarI18n("en-US");
    const wrapper = mount(SheetSplitHandles, {
      global: { plugins: [i18n] },
      props: {
        split: {
          splitX: 200,
          splitY: 120,
          scrollX: { primary: 40, secondary: 200 },
          scrollY: { primary: 20, secondary: 120 },
        },
        headerSize: { width: 48, height: 28 },
        viewportSize: { width: 800, height: 600 },
        contentSize: { width: 2400, height: 1800 },
      },
    });

    const columnDivider = wrapper.get('[data-split-handle="column"]');
    const rowDivider = wrapper.get('[data-split-handle="row"]');
    const intersection = wrapper.get('[data-split-handle="intersection"]');

    expect(wrapper.find('[data-split-scrollbar="x-primary"]').exists()).toBe(true);
    expect(wrapper.find('[data-split-scrollbar="x-secondary"]').exists()).toBe(true);
    expect(wrapper.find('[data-split-scrollbar="y-primary"]').exists()).toBe(true);
    expect(wrapper.find('[data-split-scrollbar="y-secondary"]').exists()).toBe(true);

    // Double click removes axis
    await rowDivider.trigger("dblclick");
    await columnDivider.trigger("dblclick");
    expect(wrapper.emitted("clearAxis")).toEqual([["row"], ["column"]]);

    // Drag vertical divider
    columnDivider.element.dispatchEvent(
      createPointerEvent("pointerdown", { clientX: 248, clientY: 100 }),
    );
    window.dispatchEvent(createPointerEvent("pointermove", { clientX: 320, clientY: 100 }));
    window.dispatchEvent(createPointerEvent("pointerup", { clientX: 320, clientY: 100 }));
    await nextTick();
    expect(wrapper.emitted("splitPositionChange")?.[0]).toEqual([{ splitX: 272 }]);

    // Drag near edge snaps to 0
    rowDivider.element.dispatchEvent(
      createPointerEvent("pointerdown", { clientX: 200, clientY: 148 }),
    );
    window.dispatchEvent(createPointerEvent("pointerup", { clientX: 200, clientY: 32 }));
    await nextTick();
    expect(wrapper.emitted("splitPositionChange")?.[1]).toEqual([{ splitY: 0 }]);

    // Drag intersection moves both axes; Escape cancels without emitting
    intersection.element.dispatchEvent(
      createPointerEvent("pointerdown", { clientX: 248, clientY: 148 }),
    );
    window.dispatchEvent(createPointerEvent("pointermove", { clientX: 300, clientY: 200 }));
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await nextTick();
    expect(wrapper.emitted("splitPositionChange")).toHaveLength(2);

    // Drag intersection commits both
    intersection.element.dispatchEvent(
      createPointerEvent("pointerdown", { clientX: 248, clientY: 148 }),
    );
    window.dispatchEvent(createPointerEvent("pointerup", { clientX: 298, clientY: 198 }));
    await nextTick();
    expect(wrapper.emitted("splitPositionChange")?.[2]).toEqual([{ splitX: 250, splitY: 170 }]);

    // Drag scrollbar thumb emits scrollAxis
    const xThumb = wrapper.get('[data-split-thumb="x-primary"]');
    xThumb.element.dispatchEvent(createPointerEvent("pointerdown", { clientX: 50, clientY: 595 }));
    window.dispatchEvent(createPointerEvent("pointermove", { clientX: 90, clientY: 595 }));
    window.dispatchEvent(createPointerEvent("pointerup", { clientX: 90, clientY: 595 }));
    await nextTick();
    const scrollEvents = wrapper.emitted("scrollAxis");
    expect(scrollEvents?.length).toBeGreaterThan(0);
    expect(scrollEvents?.[0]?.[0]).toMatchObject({ axis: "x", branch: "primary" });

    wrapper.unmount();
  });
});

describe("ViewToolbar Split button", () => {
  test("renders inside view-freeze group, toggles split in normal view, and disables outside normal view", async () => {
    const toggleSplit = vi.fn();
    const i18n = createSplitToolbarI18n("en-US");
    const wrapper = mount(ViewToolbar, {
      global: { plugins: [i18n] },
      props: {
        actions: {
          setViewMode: vi.fn(),
          toggleFullscreen: vi.fn(),
          fitSelection: vi.fn(),
          freeze: vi.fn(),
          unfreeze: vi.fn(),
          toggleSplit,
        },
        viewMode: "normal",
        showFormulaBar: true,
        showHeaders: true,
        showGridLines: true,
        eyeComfortEnabled: false,
        highlightEnabled: false,
        highlightColor: "#22a06b",
        fullscreen: false,
        fullscreenAvailable: true,
        zoom: 100,
        freezeDisabled: false,
        activeCell: { row: 2, column: 2 },
        freezePanes: { rows: 0, columns: 0 },
        splitActive: false,
      },
    });

    const freezeGroup = wrapper.get('[data-ribbon-group="view-freeze"]');
    const splitButton = freezeGroup.get('[data-view-tool="split"]');
    expect(splitButton.attributes("aria-disabled")).toBe("false");
    expect(splitButton.attributes("aria-pressed")).toBe("false");
    expect(splitButton.attributes("aria-label")).toBe("Split");
    expect(splitButton.attributes("title")).toBe(
      "Split window into independently scrollable panes",
    );

    await splitButton.trigger("click");
    expect(toggleSplit).toHaveBeenCalledTimes(1);

    await wrapper.setProps({ splitActive: true });
    expect(splitButton.attributes("aria-pressed")).toBe("true");
    expect(splitButton.attributes("aria-label")).toBe("Remove Split");

    await wrapper.setProps({ viewMode: "page-layout" });
    expect(splitButton.attributes("aria-disabled")).toBe("true");
    await splitButton.trigger("click");
    expect(toggleSplit).toHaveBeenCalledTimes(1);

    wrapper.unmount();
  });
});
