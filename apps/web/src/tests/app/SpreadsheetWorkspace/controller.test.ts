import {
  createApplyCellStyleCommand,
  createBatchCommandsCommand,
  createBatchSetCellContentsCommand,
  createResizeSheetDimensionCommand,
  createSetCellContentCommand,
  createSetSheetFilterCommand,
  createSetWorkbookCalculationCommand,
  createSetFloatingImageCommand,
  createSetSheetFloatingImagesCommand,
  planFloatingPictureToCell,
} from "@sheetcraft/core/commands";
import { framedPicture } from "../../modules/sheet-images/framed-picture-fixture";
import { serializeWorkbook } from "@sheetcraft/core/serialization";
import { defineComponent, h, isReactive, toRaw } from "vue";
import { mount } from "@vue/test-utils";
import { afterEach, describe, expect, test, vi } from "vitest";
import { createSequentialIdFactory } from "@sheetcraft/core/runtime";
import {
  createWorkbook,
  getActiveSheet,
  getCellStyle,
  getCellComputedValue,
  getCellContent,
  getCellValue,
  getWorkbookSheets,
  setCellStyle,
  setCellContent,
  setCellValue,
} from "@sheetcraft/core/workbook";
import { createSheetGridViewState } from "@sheetcraft/sheet-engine/view-state";
import { useSpreadsheetWorkspaceController } from "../../../app/composables/useSpreadsheetWorkspaceController";
import { useSheetDisplaySnapshot } from "../../../modules/sheet-rendering/canvas/sheet-display-snapshot";
import { createAppI18n } from "../../../shared/i18n";
import { createTypedEventBus, type TypedEventBus } from "../../../shared/runtime/typed-event-bus";
import type { WorkspaceEvents } from "../../../shared/runtime/workspace-runtime";

type Controller = ReturnType<typeof useSpreadsheetWorkspaceController>;

let wrapper: ReturnType<typeof mount> | undefined;

function mountController(events?: TypedEventBus<WorkspaceEvents>): Controller {
  let controller: Controller | undefined;
  wrapper = mount(
    defineComponent({
      setup() {
        controller = useSpreadsheetWorkspaceController({
          idFactory: createSequentialIdFactory(),
          events,
        });
        return () => h("div");
      },
    }),
    { global: { plugins: [createAppI18n()] } },
  );
  if (!controller) {
    throw new Error("Workspace controller did not initialize.");
  }
  return controller;
}

afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  vi.useRealTimers();
});

describe("spreadsheet workspace controller", () => {
  test("keeps the filter extent update separate from a complete empty formula delta", () => {
    const c = mountController();
    const sheet = c.activeSheet.value;
    const start = { row: 0, column: 0 };
    setCellContent(sheet, start, { kind: "formula", formula: { source: "=1+2" } });
    const display = useSheetDisplaySnapshot({
      getSheet: () => c.activeSheet.value,
      getEvaluator: () => c.activeSheetEvaluator.value,
      getRevision: () => c.workbookRevision.value,
      getStructureRevision: () => c.structureRevision.value,
      getMutationDelta: c.getSheetMutationDelta,
    });
    expect(display.value.getComputedValue(start)).toBe(3);
    const before = c.workbookRevision.value;
    expect(
      c.executeCommand(
        createSetSheetFilterCommand(sheet.id, {
          range: { start, end: { row: 200, column: 2 } },
          columns: [],
        }),
      ),
    ).toBe(true);
    expect(c.getSheetMutationDelta(sheet.id, before, c.workbookRevision.value)).toMatchObject({
      full: false,
      nonCellChanged: true,
      changedCells: [],
      changedFormulaCells: [],
    });
    expect(display.value.contentExtent.rowCount).toBe(201);
    expect(c.undo()).toBe(true);
    expect(display.value.contentExtent.rowCount).toBe(1);

    // Redo the filter and edit outside it before the next display read.
    const beyond = { row: 300, column: 4 };
    expect(c.redo()).toBe(true);
    expect(
      c.executeCommand(
        createSetCellContentCommand(sheet.id, beyond, { kind: "literal", value: 9 }),
      ),
    ).toBe(true);
    expect(display.value.contentExtent).toMatchObject({ rowCount: 301, columnCount: 5 });
    expect(display.value.getComputedValue(beyond)).toBe(9);
    expect(c.undo()).toBe(true);
    expect(c.undo()).toBe(true);
    expect(display.value.contentExtent).toMatchObject({ rowCount: 1, columnCount: 1 });
    expect(display.value.getComputedValue(start)).toBe(3);
  });

  test("refreshes totals, conditional styles and filter extent on apply, undo and redo", () => {
    const c = mountController();
    const sheet = c.activeSheet.value;
    const total = { row: 0, column: 1 };
    const start = { row: 0, column: 0 };
    const end = { row: 35, column: 3 };
    setCellValue(sheet, { row: 1, column: 0 }, 1);
    setCellValue(sheet, { row: 2, column: 0 }, 2);
    setCellContent(sheet, total, { kind: "formula", formula: { source: "=SUBTOTAL(9,A2:A3)" } });
    sheet.conditionalFormats = [
      {
        id: "subtotal",
        anchor: total,
        ranges: [{ start: total, end: total }],
        condition: { kind: "formula", formula: "=B1>2" },
        style: { fillColor: "#FF0000" },
      },
    ];
    const display = useSheetDisplaySnapshot({
      getSheet: () => c.activeSheet.value,
      getEvaluator: () => c.activeSheetEvaluator.value,
      getRevision: () => c.workbookRevision.value,
      getStructureRevision: () => c.structureRevision.value,
      getMutationDelta: c.getSheetMutationDelta,
    });
    const check = (filtered: boolean) => {
      const snapshot = display.value;
      expect(snapshot.getComputedValue(total)).toBe(filtered ? 1 : 3);
      expect(snapshot.getCellStyle(total)?.fillColor).toBe(filtered ? undefined : "#ff0000");
      expect(snapshot.contentExtent.rowCount).toBe(filtered ? 36 : 3);
    };
    check(false);
    expect(
      c.executeCommand(
        createSetSheetFilterCommand(sheet.id, {
          range: { start, end },
          columns: [{ column: 0, allowedValues: [{ kind: "number", value: 1 }] }],
        }),
      ),
    ).toBe(true);
    check(true);
    expect(c.undo()).toBe(true);
    check(false);
    expect(c.redo()).toBe(true);
    check(true);
  });

  test("limits display work to invalidated scalar formulas across coalesced edits and undo", () => {
    const c = mountController();
    const sheet = c.activeSheet.value;
    const at = (row: number, column: number) => ({ row, column });
    for (let row = 0; row < 600; row++) {
      setCellValue(sheet, at(row, 0), row + 1);
      setCellContent(sheet, at(row, 1), {
        kind: "formula",
        formula: { source: `=A${row + 1}*2` },
      });
    }
    sheet.conditionalFormats = [
      {
        id: "fill",
        anchor: at(0, 1),
        ranges: [{ start: at(0, 1), end: at(599, 1) }],
        condition: { kind: "formula", formula: "=B1>100" },
        style: { fillColor: "#FF0000" },
      },
    ];
    const display = useSheetDisplaySnapshot({
      getSheet: () => c.activeSheet.value,
      getEvaluator: () => c.activeSheetEvaluator.value,
      getRevision: () => c.workbookRevision.value,
      getStructureRevision: () => c.structureRevision.value,
      getMutationDelta: c.getSheetMutationDelta,
    });
    const first = display.value;
    const before = c.workbookRevision.value;
    expect(first.getComputedValue(at(0, 1))).toBe(2);
    expect(c.commitCell({ address: at(0, 0), input: "120" })).toBe(true);
    expect(c.commitCell({ address: at(2, 0), input: "7" })).toBe(true);
    const delta = c.getSheetMutationDelta(sheet.id, before, c.workbookRevision.value);
    expect(delta?.changedFormulaCells).toEqual([at(0, 0), at(0, 1), at(2, 0), at(2, 1)]);
    const read = vi.spyOn(c.activeSheetEvaluator.value, "getComputedValue");
    const second = display.value;
    expect(read).toHaveBeenCalledTimes(2);
    expect(second.getComputedValue(at(0, 1))).toBe(240);
    expect(second.getComputedValue(at(2, 1))).toBe(14);
    expect(second.getComputedValue(at(599, 1))).toBe(1200);
    expect(second.getCellStyle(at(0, 1))?.fillColor).toBe("#ff0000");
    expect(first.getComputedValue(at(0, 1))).toBe(2);
    expect(c.undo()).toBe(true);
    expect(display.value.getComputedValue(at(2, 1))).toBe(6);
  });

  test("plain overwrites reuse the display index across coalesced edits without a formula cache", () => {
    const c = mountController();
    const sheet = c.activeSheet.value;
    const a1 = { row: 0, column: 0 };
    for (let row = 0; row < 200; row++) setCellValue(sheet, { row, column: 0 }, row);
    const display = useSheetDisplaySnapshot({
      getSheet: () => c.activeSheet.value,
      getEvaluator: () => c.activeSheetEvaluator.value,
      getRevision: () => c.workbookRevision.value,
      getStructureRevision: () => c.structureRevision.value,
    });
    const first = display.value;
    const cells = toRaw(sheet.cells);
    const extent = vi.spyOn(cells, "keys");
    const scan = vi.spyOn(cells, Symbol.iterator);
    try {
      expect(c.commitCell({ address: a1, input: "13" })).toBe(true);
      expect(c.commitCell({ address: a1, input: "item" })).toBe(true);
      const current = display.value;
      expect(current.autoRowHeightCells).toBe(first.autoRowHeightCells);
      expect(current.getComputedValue(a1)).toBe("item");
      expect(current.evaluator).not.toBe(first.evaluator);
      expect(current.revision).toBe(c.workbookRevision.value);
      expect(extent).not.toHaveBeenCalled();
      expect(scan).not.toHaveBeenCalled();
    } finally {
      extent.mockRestore();
      scan.mockRestore();
    }
    // A subsequent plain overwrite may not mask an earlier unrendered insert.
    const added = { row: 299, column: 0 };
    c.commitCell({ address: added, input: "1" });
    c.commitCell({ address: added, input: "2" });
    expect(display.value.contentExtent.rowCount).toBe(300);
    c.undo();
    c.undo();
    expect(display.value.contentExtent.rowCount).toBe(200);
    c.redo();
    expect(display.value.contentExtent.rowCount).toBe(300);
    c.replaceWorkbook(createWorkbook({ id: "replacement", sheetId: sheet.id }));
    expect(display.value.contentExtent.rowCount).toBe(1);
  });

  test("retains formatted and multiline replacements in the height candidates", () => {
    const c = mountController();
    const sheet = c.activeSheet.value;
    const a1 = { row: 0, column: 0 };
    const a2 = { row: 1, column: 0 };
    for (let row = 0; row < 10; row++) setCellValue(sheet, { row, column: 0 }, row);
    setCellStyle(sheet, a1, { fontSize: 40 });
    const display = useSheetDisplaySnapshot({
      getSheet: () => c.activeSheet.value,
      getEvaluator: () => c.activeSheetEvaluator.value,
      getRevision: () => c.workbookRevision.value,
      getStructureRevision: () => c.structureRevision.value,
    });
    const initial = display.value.autoRowHeightCells;
    c.commitCell({ address: a1, input: "15" });
    expect(display.value.autoRowHeightCells).not.toBe(initial);
    expect(display.value.autoRowHeightCells.get("0:0")?.content).toMatchObject({ value: 15 });
    c.commitCell({ address: a2, input: "one\ntwo" });
    expect(display.value.autoRowHeightCells.has("1:0")).toBe(true);
    c.commitCell({ address: a2, input: "one" });
    expect(display.value.autoRowHeightCells.has("1:0")).toBe(false);
  });

  test("undo and redo of unstyled literal overwrites keep structureRevision stable while styled cell edits bump it", () => {
    const c = mountController();
    const sheet = c.activeSheet.value;
    const plain = { row: 0, column: 0 };
    const styled = { row: 1, column: 0 };
    setCellValue(sheet, plain, 10);
    setCellValue(sheet, styled, 10);
    setCellStyle(sheet, styled, { fontSize: 40 });
    const initialStructure = c.structureRevision.value;

    expect(c.commitCell({ address: plain, input: "25" })).toBe(true);
    expect(c.structureRevision.value).toBe(initialStructure);
    expect(c.undo()).toBe(true);
    expect(c.structureRevision.value).toBe(initialStructure);
    expect(c.redo()).toBe(true);
    expect(c.structureRevision.value).toBe(initialStructure);

    expect(c.commitCell({ address: styled, input: "25" })).toBe(true);
    const afterStyledEdit = c.structureRevision.value;
    expect(afterStyledEdit).toBeGreaterThan(initialStructure);
    expect(c.undo()).toBe(true);
    expect(c.structureRevision.value).toBeGreaterThan(afterStyledEdit);
    const afterStyledUndo = c.structureRevision.value;
    expect(c.redo()).toBe(true);
    expect(c.structureRevision.value).toBeGreaterThan(afterStyledUndo);
  });
  test("a failing listener cannot interrupt off-sheet edits, later listeners or history", () => {
    const onError = vi.fn();
    const events = createTypedEventBus<WorkspaceEvents>(onError);
    const controller = mountController(events);
    controller.replaceWorkbook(createWorkbook({ id: "replacement", sheetId: "target" }));
    const target = controller.activeSheet.value;
    controller.addSheet();
    const activeSheetId = controller.activeSheet.value.id;
    expect(activeSheetId).not.toBe(target.id);
    const revision = controller.workbookRevision.value;
    const error = new Error("listener failed");
    const received: WorkspaceEvents["command:executed"][] = [];
    events.on("command:executed", () => {
      throw error;
    });
    events.on("command:executed", (event) => received.push(event));

    const address = { row: 1, column: 2 };
    expect(controller.commitCell({ sheetId: target.id, address, input: "42" })).toBe(true);
    expect(getCellValue(target, address)).toBe(42);
    expect(controller.undo()).toBe(true);
    expect(getCellContent(target, address)).toBeNull();
    expect(controller.redo()).toBe(true);
    expect(getCellValue(target, address)).toBe(42);

    expect(onError).toHaveBeenCalledTimes(3);
    expect(onError).toHaveBeenCalledWith(error, "command:executed");
    expect(received).toMatchObject(
      ["execute", "undo", "redo"].map((source, index) => ({
        source,
        operation: "cells.edit",
        generation: controller.workbookGeneration.value,
        revision: revision + index + 1,
        sheetId: activeSheetId,
        activeSheetId,
        targetSheetIds: [target.id],
      })),
    );
  });

  test("a replacement reports both the restored and newly edited sheet", () => {
    const events = createTypedEventBus<WorkspaceEvents>();
    const controller = mountController(events);
    const first = controller.activeSheet.value.id;
    controller.addSheet();
    const second = controller.activeSheet.value.id;
    const write = (id: string) =>
      createSetCellContentCommand(id, { row: 0, column: 0 }, { kind: "literal", value: 42 });
    const { token } = controller.executeReplaceableCommand(write(first));
    const received = vi.fn();
    events.on("command:executed", received);
    controller.executeReplaceableCommand(write(second), token);
    expect(received).toHaveBeenCalledWith(
      expect.objectContaining({
        source: "replaceable",
        targetSheetIds: [first, second],
      }),
    );
    expect(controller.executeCommand(write(second))).toBe(false);
    expect(received).toHaveBeenCalledTimes(1);
  });

  test("F9 recalculation reports a new calculation revision without recording an edit", () => {
    const events = createTypedEventBus<WorkspaceEvents>();
    const controller = mountController(events);
    controller.commitCell({ address: { row: 0, column: 0 }, input: "=1+1" });
    const revision = controller.workbookRevision.value;
    const generation = controller.workbookGeneration.value;
    const edited = vi.fn();
    const recalculated: WorkspaceEvents["calculation:recalculated"][] = [];
    events.on("command:executed", edited);
    events.on("calculation:recalculated", (event) => recalculated.push(event));

    controller.recalculate();
    controller.recalculate();

    expect(recalculated).toMatchObject([
      { generation, revision, calculationRevision: 1 },
      { generation, revision, calculationRevision: 2 },
    ]);
    expect(edited).not.toHaveBeenCalled();
    expect(controller.workbookRevision.value).toBe(revision);
    expect(controller.session.history.undoStack).toHaveLength(1);
  });

  test("unsupported frame reflection replacement preserves workbook, selection, history and generation", () => {
    const controller = mountController();
    controller.commitCell({ address: { row: 0, column: 0 }, input: "retained" });
    const oldWorkbook = controller.session.workbook;
    const before = serializeWorkbook(oldWorkbook),
      history = controller.session.history,
      generation = controller.workbookGeneration.value,
      revision = controller.workbookRevision.value,
      selection = controller.activeSheetViewState.value;
    const candidate = createWorkbook({ id: "candidate", sheetId: "new" });
    getActiveSheet(candidate).floatingImages = [
      {
        ...framedPicture(),
        hidden: true,
        transform: { appearance: { reflection: true } },
      },
    ];
    expect(() => controller.replaceWorkbook(candidate)).toThrow(/reflection/);
    expect(controller.session.workbook).toBe(oldWorkbook);
    expect(serializeWorkbook(controller.session.workbook)).toEqual(before);
    expect(controller.session.history).toBe(history);
    expect(controller.activeSheetViewState.value).toBe(selection);
    expect(controller.workbookGeneration.value).toBe(generation);
    expect(controller.workbookRevision.value).toBe(revision);
  });
  test("normal and replaceable live command ports accept supported frame ingress", () => {
    const controller = mountController(),
      sheet = controller.activeSheet.value;
    expect(
      controller.executeCommand(createSetFloatingImageCommand(sheet.id, framedPicture())),
    ).toBe(true);
    expect(
      controller.executeReplaceableCommand(
        createSetSheetFloatingImagesCommand(sheet.id, [{ ...framedPicture(), altText: "Updated" }]),
      ),
    ).toMatchObject({ changed: true, accepted: true });
    expect(sheet.floatingImages).toMatchObject([
      { id: "framed", altText: "Updated", frame: { kind: "object-frame-v1" } },
    ]);
    expect(serializeWorkbook(controller.session.workbook).version).toBe(116);
    expect(controller.session.history.undoStack).toHaveLength(2);
  });
  test("keeps formula source in the formula bar while the grid consumes its computed value", () => {
    const controller = mountController();
    const sheet = controller.activeSheet.value;
    setCellValue(sheet, { row: 0, column: 0 }, 4);
    controller.updateActiveSheetViewState(
      createSheetGridViewState({
        selection: {
          active: { row: 0, column: 1 },
          anchor: { row: 0, column: 1 },
          focus: { row: 0, column: 1 },
          mode: "cells",
        },
      }),
    );

    controller.commitCell({ address: { row: 0, column: 1 }, input: "=A1 * 2" });

    expect(controller.activeCellInput.value).toBe("=A1 * 2");
    expect(getCellContent(sheet, { row: 0, column: 1 })).toEqual({
      kind: "formula",
      formula: { source: "=A1 * 2" },
    });
    expect(getCellComputedValue(sheet, { row: 0, column: 1 })).toBe(8);
  });

  test("a numeric overwrite keeps independent formulas and updates range dependents across sheets", () => {
    const controller = mountController();
    const source = controller.activeSheet.value;
    const a1 = { row: 0, column: 0 };
    const b1 = { row: 0, column: 1 };
    setCellValue(source, a1, 2);
    setCellValue(source, b1, 7);
    controller.addSheet();
    const read = () =>
      [a1, b1].map((address) => controller.activeSheetEvaluator.value.getComputedValue(address));
    controller.commitCell({ address: a1, input: `=SUM('${source.name}'!A1:A2)*2` });
    controller.commitCell({ address: b1, input: `='${source.name}'!B1+1` });
    expect(read()).toEqual([4, 8]);
    expect(controller.commitCell({ sheetId: source.id, address: a1, input: "9" })).toBe(true);
    const reads = vi.spyOn(toRaw(source.cells), "get");
    try {
      expect(read()).toEqual([18, 8]);
      expect(reads).not.toHaveBeenCalledWith("0:1");
    } finally {
      reads.mockRestore();
    }
    expect(controller.undo()).toBe(true);
    expect(read()).toEqual([4, 8]);
    expect(controller.redo()).toBe(true);
    expect(read()).toEqual([18, 8]);
    controller.session.history.maxEntries = 0;
    controller.commitCell({ sheetId: source.id, address: a1, input: "3" });
    expect(read()).toEqual([6, 8]);
  });

  test("a 64-cell paste refreshes cross-sheet dependents and keeps no-op formulas cached", () => {
    const events = createTypedEventBus<WorkspaceEvents>();
    const controller = mountController(events);
    const summary = controller.activeSheet.value;
    controller.addSheet();
    const sheet = controller.activeSheet.value;
    const start = { row: 0, column: 0 };
    const end = { row: 7, column: 7 };
    const values = Array.from({ length: 8 }, (_, row) =>
      Array.from({ length: 8 }, (_, column) => {
        setCellValue(sheet, { row, column }, 1);
        return row === 0 && column === 1 ? 1 : 5;
      }),
    );
    setCellValue(sheet, { row: 0, column: 9 }, 10);
    const ref = `'${sheet.name}'!`;
    const formulas = [`=${ref}A1*2`, `=SUM(${ref}H7:H8)`, `=${ref}B1+${ref}J1`];
    formulas.forEach((source, column) => {
      setCellContent(summary, { row: 0, column }, { kind: "formula", formula: { source } });
    });
    const read = () => {
      const evaluator = controller.activeSheetEvaluator.value.forSheet!(summary.id);
      return formulas.map((_, column) => evaluator.getComputedValue({ row: 0, column }));
    };
    expect(read()).toEqual([2, 2, 11]);
    const changes = vi.fn();
    events.on("command:executed", changes);
    const paste = () =>
      controller.pasteCells({
        kind: "values",
        plan: { anchor: start, range: { start, end }, values },
      });
    expect(paste()).toEqual({ ok: true });
    const reads = vi.spyOn(toRaw(sheet.cells), "get");
    try {
      expect(read()).toEqual([10, 10, 11]);
      expect(reads).not.toHaveBeenCalledWith("0:1");
      expect(reads).not.toHaveBeenCalledWith("0:9");
    } finally {
      reads.mockRestore();
    }
    expect(paste()).toEqual({ ok: true });
    expect(changes).toHaveBeenCalledOnce();
    expect(changes).toHaveBeenCalledWith(
      expect.objectContaining({ operation: "cells.paste", targetSheetIds: [sheet.id] }),
    );
    expect(controller.undo()).toBe(true);
    expect(read()).toEqual([2, 2, 11]);
    expect(controller.redo()).toBe(true);
    expect(read()).toEqual([10, 10, 11]);
  });

  test.each([65, 100])(
    "keeps unrelated results for a %i-cell paste with sparse ranges",
    (count) => {
      const controller = mountController();
      const sheet = controller.activeSheet.value;
      const read = (row: number) =>
        controller.activeSheetEvaluator.value.getComputedValue({ row, column: 1 });
      for (let row = 0; row <= count; row++) {
        setCellValue(sheet, { row, column: 0 }, 1);
        const source = row === 0 ? `=SUM(A1:A${count})` : `=A${row + 1}*2`;
        setCellContent(sheet, { row, column: 1 }, { kind: "formula", formula: { source } });
      }
      for (let row = 0; row <= count; row++) expect(read(row)).toBe(row ? 2 : count);
      const start = { row: 0, column: 0 };
      const end = { row: count - 1, column: 0 };
      expect(
        controller.pasteCells({
          kind: "values",
          plan: {
            anchor: start,
            range: { start, end },
            values: Array.from({ length: count }, () => [3]),
          },
        }).ok,
      ).toBe(true);
      const reads = vi.spyOn(toRaw(sheet.cells), "get");
      try {
        expect(read(0)).toBe(3 * count);
        expect(read(count - 1)).toBe(6);
        expect(read(count)).toBe(2);
        expect(reads).not.toHaveBeenCalledWith(`${count}:0`);
      } finally {
        reads.mockRestore();
      }
      expect(controller.undo()).toBe(true);
      expect(read(0)).toBe(count);
      expect(controller.redo()).toBe(true);
      expect(read(0)).toBe(3 * count);
    },
  );

  test("fully recalculates after a batch exceeding the small-batch threshold with a small cache", () => {
    const controller = mountController();
    controller.addSheet();
    const sheet = controller.activeSheet.value;
    const count = 65;
    const command = createBatchSetCellContentsCommand(
      Array.from({ length: count }, (_, column) => {
        const address = { row: 0, column };
        setCellValue(sheet, address, 1);
        return { sheetId: sheet.id, address, content: { kind: "literal", value: 2 } };
      }),
    );
    const independent = { row: 1, column: 1 };
    setCellValue(sheet, { row: 1, column: 0 }, 7);
    setCellContent(sheet, independent, { kind: "formula", formula: { source: "=A2+1" } });
    const read = () => controller.activeSheetEvaluator.value.getComputedValue(independent);
    expect(read()).toBe(8);
    expect(controller.executeCommand(command)).toBe(true);
    const reads = vi.spyOn(toRaw(sheet.cells), "get");
    try {
      expect(read()).toBe(8);
      expect(reads).toHaveBeenCalledWith("1:0");
    } finally {
      reads.mockRestore();
    }
  });

  test.each([
    "style",
    "text input",
    "blank target",
    "previous formula",
    "mixed sheets",
    "disabled history",
    "merged sheet",
    "filtered sheet",
    "conditional formatting",
  ])(
    "keeps unrelated formulas cached while updating dependents after a batch with %s",
    (reason) => {
      const controller = mountController();
      const other = controller.activeSheet.value;
      controller.addSheet();
      const sheet = controller.activeSheet.value;
      const command = createBatchSetCellContentsCommand(
        Array.from({ length: 2 }, (_, column) => {
          const address = { row: 0, column };
          const target = reason === "mixed sheets" && column === 1 ? other : sheet;
          setCellValue(target, address, 1);
          return { sheetId: target.id, address, content: { kind: "literal", value: 2 } };
        }),
      );
      const first = command.changes[0]!;
      if (reason === "style") first.style = { bold: true };
      if (reason === "text input") first.content = { kind: "literal", value: "2" };
      if (reason === "blank target") setCellContent(sheet, first.address, null);
      if (reason === "previous formula")
        setCellContent(sheet, first.address, { kind: "formula", formula: { source: "=1" } });
      if (reason === "disabled history") controller.session.history.maxEntries = 0;
      const range = { start: { row: 3, column: 0 }, end: { row: 4, column: 0 } };
      if (reason === "merged sheet") sheet.mergedCells = [range];
      if (reason === "filtered sheet") sheet.filter = { range, columns: [] };
      if (reason === "conditional formatting")
        sheet.conditionalFormats = [
          {
            id: "rule",
            anchor: range.start,
            ranges: [range],
            condition: { kind: "cellValue", operator: "greaterThan", value: 1 },
            style: { bold: true },
          },
        ];
      const independent = { row: 1, column: 1 };
      const dependent = { row: 2, column: 0 };
      setCellValue(sheet, { row: 1, column: 0 }, 7);
      setCellContent(sheet, independent, { kind: "formula", formula: { source: "=A2+1" } });
      setCellContent(sheet, dependent, { kind: "formula", formula: { source: "=A1" } });
      const readIndependent = () =>
        controller.activeSheetEvaluator.value.getComputedValue(independent);
      const readDependent = () => controller.activeSheetEvaluator.value.getComputedValue(dependent);
      expect(readIndependent()).toBe(8);
      expect(readDependent()).toBe(reason === "blank target" ? null : 1);
      expect(controller.executeCommand(command)).toBe(true);
      const reads = vi.spyOn(toRaw(sheet.cells), "get");
      try {
        expect(readIndependent()).toBe(8);
        expect(reads).not.toHaveBeenCalledWith("1:0");
        expect(readDependent()).toBe(reason === "text input" ? "2" : 2);
      } finally {
        reads.mockRestore();
      }
    },
  );

  test("manual calculation freezes dependent cells until F9 after a numeric overwrite", () => {
    const controller = mountController();
    const address = { row: 0, column: 0 };
    const dependent = { row: 1, column: 0 };
    controller.commitCell({ address, input: "1" });
    controller.commitCell({ address: dependent, input: "=A1+2" });
    const read = () => controller.activeSheetEvaluator.value.getComputedValue(dependent);
    expect(read()).toBe(3);
    controller.executeCommand(
      createSetWorkbookCalculationCommand(controller.session.workbook, { mode: "manual" }),
    );
    controller.commitCell({ address, input: "10" });
    expect(read()).toBe(3);
    controller.recalculate();
    expect(read()).toBe(12);
  });

  test("keeps leading zeroes and formula-like input literal for a text-formatted cell", () => {
    const controller = mountController();
    const sheet = controller.activeSheet.value;
    const address = { row: 0, column: 0 };
    setCellStyle(sheet, address, { numberFormat: { kind: "text" } });

    controller.commitCell({ address, input: "0012" });
    expect(getCellContent(sheet, address)).toEqual({ kind: "literal", value: "0012" });
    expect(controller.session.history.undoStack).toHaveLength(1);

    controller.commitCell({ address, input: "'=A1+1" });
    expect(getCellContent(sheet, address)).toEqual({ kind: "literal", value: "=A1+1" });
    expect(controller.session.history.undoStack).toHaveLength(2);
    controller.undo();
    expect(getCellContent(sheet, address)).toEqual({ kind: "literal", value: "0012" });
  });

  test("rebases copied formula content and dispatches local cuts to the move command", () => {
    const controller = mountController();
    const sheet = controller.activeSheet.value;
    setCellValue(sheet, { row: 0, column: 0 }, 7);
    setCellContent(
      sheet,
      { row: 0, column: 1 },
      {
        kind: "formula",
        formula: { source: "=A1 + 1" },
      },
    );

    controller.pasteCells({
      kind: "all",
      plan: {
        anchor: { row: 1, column: 2 },
        range: { start: { row: 1, column: 2 }, end: { row: 1, column: 2 } },
        values: [[8]],
      },
      contents: [[{ kind: "formula", formula: { source: "=A1 + 1" } }]],
      sourceRange: { start: { row: 0, column: 1 }, end: { row: 0, column: 1 } },
    });
    expect(getCellContent(sheet, { row: 1, column: 2 })).toEqual({
      kind: "formula",
      formula: { source: "=B2 + 1" },
    });

    controller.pasteCells({
      kind: "all",
      plan: {
        anchor: { row: 2, column: 3 },
        range: { start: { row: 2, column: 3 }, end: { row: 2, column: 3 } },
        values: [[8]],
      },
      moveSource: { start: { row: 0, column: 1 }, end: { row: 0, column: 1 } },
    });
    expect(getCellContent(sheet, { row: 0, column: 1 })).toBeNull();
    expect(getCellContent(sheet, { row: 2, column: 3 })).toEqual({
      kind: "formula",
      formula: { source: "=A1 + 1" },
    });
  });

  test("inserts Core's AutoSum recommendation as one reversible formula edit", () => {
    const controller = mountController();
    const sheet = controller.activeSheet.value;
    setCellValue(sheet, { row: 0, column: 2 }, 2);
    setCellValue(sheet, { row: 1, column: 2 }, 3);
    controller.updateActiveSheetViewState(
      createSheetGridViewState({
        selection: {
          active: { row: 2, column: 2 },
          anchor: { row: 2, column: 2 },
          focus: { row: 2, column: 2 },
          mode: "cells",
        },
      }),
    );

    controller.autoSum();

    expect(getCellContent(sheet, { row: 2, column: 2 })).toEqual({
      kind: "formula",
      formula: { source: "=SUM(C1:C2)" },
    });
    expect(getCellComputedValue(sheet, { row: 2, column: 2 })).toBe(5);
    expect(controller.workspaceStatusText.value).toBe("Inserted =SUM(C1:C2)");
    expect(controller.session.history.undoStack).toHaveLength(1);
    expect(controller.undo()).toBe(true);
    expect(getCellContent(sheet, { row: 2, column: 2 })).toBeNull();
  });

  test("uses each sheet view state as the single source of selection", () => {
    const controller = mountController();
    const firstSheetId = controller.activeSheet.value.id;
    const firstViewState = createSheetGridViewState({
      selection: {
        active: { row: 3, column: 2 },
        anchor: { row: 1, column: 1 },
        focus: { row: 4, column: 5 },
        mode: "cells",
      },
      scrollPosition: { x: 120, y: 240 },
    });

    controller.updateActiveSheetViewState(firstViewState);
    expect(controller.activeAddress.value).toEqual({ row: 3, column: 2 });
    expect(controller.activeSelectionRange.value).toEqual({
      start: { row: 1, column: 1 },
      end: { row: 4, column: 5 },
    });

    controller.addSheet();
    expect(controller.activeAddress.value).toEqual({ row: 0, column: 0 });
    controller.selectSheet(firstSheetId);
    expect(controller.activeSheetViewState.value).toEqual(firstViewState);
    expect(controller.viewStates.size).toBe(1);
  });

  test("keeps selection-derived state stable for scroll-only view updates", () => {
    const controller = mountController();
    const selection = {
      active: { row: 3, column: 2 },
      anchor: { row: 1, column: 1 },
      focus: { row: 4, column: 5 },
      mode: "cells" as const,
    };
    controller.updateActiveSheetViewState(
      createSheetGridViewState({
        selection,
        scrollPosition: { x: 120, y: 240 },
        gridExtent: { rowCount: 120, columnCount: 40 },
      }),
    );

    const initialSelection = controller.activeSheetViewState.value?.selection;
    const initialAddress = controller.activeAddress.value;
    const initialSummary = controller.activeSelectionSummary.value;
    const initialStyle = controller.activeSelectionStyle.value;
    const initialDataToolState = controller.dataToolState.value;

    controller.updateActiveSheetViewState(
      createSheetGridViewState({
        selection: {
          ...selection,
          active: { ...selection.active },
          anchor: { ...selection.anchor },
          focus: { ...selection.focus },
        },
        scrollPosition: { x: 480, y: 720 },
        gridExtent: { rowCount: 240, columnCount: 80 },
      }),
    );

    expect(controller.activeSheetViewState.value?.selection).toBe(initialSelection);
    expect(controller.activeSheetViewState.value?.scrollPosition).toEqual({ x: 480, y: 720 });
    expect(controller.activeSheetViewState.value?.gridExtent).toEqual({
      rowCount: 240,
      columnCount: 80,
    });
    expect(controller.activeAddress.value).toBe(initialAddress);
    expect(controller.activeSelectionSummary.value).toBe(initialSummary);
    expect(controller.activeSelectionStyle.value).toBe(initialStyle);
    expect(controller.dataToolState.value).toBe(initialDataToolState);

    controller.updateActiveSheetViewState(
      createSheetGridViewState({
        selection: {
          active: { row: 8, column: 6 },
          anchor: { row: 8, column: 6 },
          focus: { row: 9, column: 7 },
          mode: "cells",
        },
        scrollPosition: { x: 480, y: 720 },
        gridExtent: { rowCount: 240, columnCount: 80 },
      }),
    );

    expect(controller.activeSheetViewState.value?.selection).not.toBe(initialSelection);
    expect(controller.activeAddress.value).toEqual({ row: 8, column: 6 });
    expect(controller.activeAddress.value).not.toBe(initialAddress);
    expect(controller.activeSelectionSummary.value).not.toBe(initialSummary);
    expect(controller.activeSelectionStyle.value).not.toBe(initialStyle);
    expect(controller.dataToolState.value).not.toBe(initialDataToolState);
  });

  test.each([false, true])(
    "shows the initial cell format while applying changes to the whole selection (reverse: %s)",
    (reverse) => {
      const controller = mountController();
      const sheet = controller.activeSheet.value;
      const topLeft = { row: 0, column: 0 };
      const bottomRight = { row: 1, column: 1 };
      setCellStyle(sheet, topLeft, {
        fontFamily: "Arial",
        fontSize: 10,
        bold: true,
        numberFormat: { kind: "text" },
      });
      setCellStyle(sheet, bottomRight, {
        fontFamily: "Cambria",
        fontSize: 18,
        numberFormat: { kind: "percent", fractionDigits: 2 },
      });
      const first = reverse ? bottomRight : topLeft;
      controller.updateActiveSheetViewState(
        createSheetGridViewState({
          selection: {
            active: first,
            anchor: first,
            focus: reverse ? topLeft : bottomRight,
            mode: "cells",
          },
        }),
      );

      expect(controller.activeSelectionStyle.value).toMatchObject({
        fontFamily: { value: reverse ? "Cambria" : "Arial", mixed: false },
        fontSize: { value: reverse ? 18 : 10, mixed: false },
        bold: reverse ? "off" : "on",
        numberFormat: { value: getCellStyle(sheet, first)?.numberFormat, mixed: false },
      });
      expect(controller.captureCellFormatSelection()?.state.fontSize.mixed).toBe(true);

      controller.applyCellStyle({ fontSize: 22 });
      for (const row of [0, 1]) {
        for (const column of [0, 1]) {
          expect(getCellStyle(sheet, { row, column })?.fontSize).toBe(22);
        }
      }
      expect(getCellStyle(sheet, { row: 2, column: 2 })).toBeUndefined();
      expect(controller.activeSelectionStyle.value.fontSize.value).toBe(22);
      controller.undo();
      expect(controller.activeSelectionStyle.value.fontSize.value).toBe(reverse ? 18 : 10);
    },
  );

  test("freezes toolbar aggregates only during a drag and keeps the command range live", () => {
    const controller = mountController();
    const sheet = controller.activeSheet.value;
    for (let column = 0; column < 100; column += 1) {
      setCellValue(sheet, { row: 0, column }, column + 1);
    }
    controller.updateActiveSheetViewState(
      createSheetGridViewState({
        selection: {
          active: { row: 0, column: 0 },
          anchor: { row: 0, column: 0 },
          focus: { row: 0, column: 79 },
          mode: "cells",
        },
      }),
    );
    expect(controller.activeSelectionSummary.value).toMatchObject({ count: 80, sum: 3240 });
    controller.setSelectionDragging(true);
    const summaryDuringDrag = controller.activeSelectionSummary.value;

    controller.updateActiveSheetViewState(
      createSheetGridViewState({
        selection: {
          active: { row: 0, column: 0 },
          anchor: { row: 0, column: 0 },
          focus: { row: 0, column: 99 },
          mode: "cells",
        },
      }),
    );
    expect(controller.activeSelectionSummary.value).toBe(summaryDuringDrag);
    expect(controller.activeSelectionRange.value.end.column).toBe(99);
    controller.setSelectionDragging(false);
    expect(controller.activeSelectionSummary.value).toMatchObject({ count: 100, sum: 5050 });

    controller.commitCell({ address: { row: 0, column: 0 }, input: "10" });
    expect(controller.activeSelectionSummary.value).toMatchObject({ count: 100, sum: 5059 });
  });

  test("preserves deleted sheet view state so undo restores the same viewport", () => {
    const controller = mountController();
    const firstSheetId = controller.activeSheet.value.id;
    const firstViewState = createSheetGridViewState({
      selection: {
        active: { row: 8, column: 4 },
        anchor: { row: 8, column: 4 },
        focus: { row: 10, column: 6 },
        mode: "cells",
      },
      scrollPosition: { x: 80, y: 300 },
    });
    controller.updateActiveSheetViewState(firstViewState);
    controller.addSheet();
    controller.selectSheet(firstSheetId);

    controller.deleteSheet(firstSheetId);
    expect(controller.viewStates.has(firstSheetId)).toBe(true);
    expect(controller.session.workbook.sheets.has(firstSheetId)).toBe(false);

    expect(controller.undo()).toBe(true);
    expect(controller.activeSheet.value.id).toBe(firstSheetId);
    expect(controller.activeSheetViewState.value).toEqual(firstViewState);
  });

  test("discards deleted sheet view state after its history entry is evicted", () => {
    const controller = mountController();
    const firstSheetId = controller.activeSheet.value.id;
    controller.updateActiveSheetViewState(
      createSheetGridViewState({ scrollPosition: { x: 40, y: 160 } }),
    );
    controller.addSheet();
    controller.selectSheet(firstSheetId);
    controller.session.history.maxEntries = 1;

    controller.deleteSheet(firstSheetId);
    expect(controller.viewStates.has(firstSheetId)).toBe(true);

    controller.renameSheet({ sheetId: controller.activeSheet.value.id, name: "Retained" });
    expect(controller.viewStates.has(firstSheetId)).toBe(false);
  });

  test("duplicates and reorders sheets through one reversible Core command each", () => {
    const controller = mountController();
    const sourceSheetId = controller.activeSheet.value.id;
    controller.addSheet();
    controller.addSheet();
    controller.selectSheet(sourceSheetId);
    controller.session.history.undoStack.splice(0);
    controller.session.history.redoStack.splice(0);
    const initialSheetIds = getWorkbookSheets(controller.session.workbook).map((sheet) => sheet.id);

    controller.duplicateSheet(sourceSheetId);

    const duplicateSheetId = controller.activeSheet.value.id;
    expect(getWorkbookSheets(controller.session.workbook).map((sheet) => sheet.id)).toEqual([
      sourceSheetId,
      duplicateSheetId,
      ...initialSheetIds.slice(1),
    ]);
    expect(controller.activeSheet.value.name).toBe("Sheet1 (2)");
    expect(controller.workspaceStatusText.value).toBe("Duplicated Sheet1 (2)");
    expect(controller.session.history.undoStack).toHaveLength(1);

    expect(controller.undo()).toBe(true);
    expect(controller.activeSheet.value.id).toBe(sourceSheetId);
    expect(controller.redo()).toBe(true);
    expect(controller.activeSheet.value.id).toBe(duplicateSheetId);

    controller.moveSheet({ sheetId: sourceSheetId, toIndex: 2 });

    expect(getWorkbookSheets(controller.session.workbook).map((sheet) => sheet.id)).toEqual([
      duplicateSheetId,
      initialSheetIds[1],
      sourceSheetId,
      initialSheetIds[2],
    ]);
    expect(controller.activeSheet.value.id).toBe(duplicateSheetId);
    expect(controller.workspaceStatusText.value).toBe("Moved Sheet1 to position 3");
    expect(controller.session.history.undoStack).toHaveLength(2);

    expect(controller.undo()).toBe(true);
    expect(getWorkbookSheets(controller.session.workbook).map((sheet) => sheet.id)).toEqual([
      sourceSheetId,
      duplicateSheetId,
      ...initialSheetIds.slice(1),
    ]);
    expect(controller.activeSheet.value.id).toBe(duplicateSheetId);
  });

  test("pastes values without changing target formatting as one history entry", () => {
    const controller = mountController();
    const sheet = controller.activeSheet.value;
    const target = { row: 2, column: 3 };
    setCellValue(sheet, target, "target");
    setCellStyle(sheet, target, { bold: true });

    controller.pasteCells({
      kind: "values",
      plan: {
        anchor: target,
        range: { start: target, end: target },
        values: [["source"]],
      },
    });

    expect(getCellValue(sheet, target)).toBe("source");
    expect(getCellStyle(sheet, target)).toEqual({ bold: true });
    expect(controller.session.history.undoStack).toHaveLength(1);
    expect(controller.undo()).toBe(true);
    expect(getCellValue(sheet, target)).toBe("target");
    expect(getCellStyle(sheet, target)).toEqual({ bold: true });
  });

  test("pastes exact formatting without changing target values as one history entry", () => {
    const controller = mountController();
    const sheet = controller.activeSheet.value;
    const first = { row: 4, column: 2 };
    const second = { row: 4, column: 3 };
    setCellValue(sheet, first, "keep first");
    setCellValue(sheet, second, "keep second");
    setCellStyle(sheet, first, { italic: true });
    setCellStyle(sheet, second, { bold: true });

    controller.pasteCells({
      kind: "formats",
      plan: {
        anchor: first,
        range: { start: first, end: second },
        values: [["ignored", "ignored"]],
      },
      styles: [[{ bold: true }, null]],
    });

    expect(getCellValue(sheet, first)).toBe("keep first");
    expect(getCellValue(sheet, second)).toBe("keep second");
    expect(getCellStyle(sheet, first)).toEqual({ bold: true });
    expect(getCellStyle(sheet, second)).toBeUndefined();
    expect(controller.session.history.undoStack).toHaveLength(1);
    expect(controller.undo()).toBe(true);
    expect(getCellValue(sheet, first)).toBe("keep first");
    expect(getCellStyle(sheet, first)).toEqual({ italic: true });
    expect(getCellStyle(sheet, second)).toEqual({ bold: true });
  });

  test("adjusts decimals across a mixed selection as one reversible formatting entry", () => {
    const controller = mountController();
    const sheet = controller.activeSheet.value;
    const first = { row: 2, column: 1 };
    const second = { row: 2, column: 2 };
    setCellValue(sheet, first, 0.125);
    setCellStyle(sheet, first, { numberFormat: { kind: "number", fractionDigits: 2 } });
    setCellStyle(sheet, second, {
      numberFormat: { kind: "currency", currency: "CNY", fractionDigits: 4 },
    });
    controller.updateActiveSheetViewState(
      createSheetGridViewState({
        selection: { active: first, anchor: first, focus: second, mode: "cells" },
      }),
    );

    controller.adjustNumberFormatDecimals(-1);

    expect(controller.activeCellInput.value).toBe("0.125");
    expect(getCellStyle(sheet, first)?.numberFormat).toEqual({ kind: "number", fractionDigits: 1 });
    expect(getCellStyle(sheet, second)?.numberFormat).toEqual({
      kind: "currency",
      currency: "CNY",
      fractionDigits: 3,
    });
    expect(controller.session.history.undoStack).toHaveLength(1);

    expect(controller.undo()).toBe(true);
    expect(getCellStyle(sheet, first)?.numberFormat?.fractionDigits).toBe(2);
    expect(getCellStyle(sheet, second)?.numberFormat?.fractionDigits).toBe(4);
  });

  test("paints captured formatting across a target selection without changing values", () => {
    const controller = mountController();
    const sheet = controller.activeSheet.value;
    const sourceStart = { row: 1, column: 1 };
    const sourceEnd = { row: 1, column: 2 };
    const targetStart = { row: 4, column: 4 };
    const targetEnd = { row: 5, column: 7 };
    setCellStyle(sheet, sourceStart, { bold: true, fillColor: "#123456" });
    setCellStyle(sheet, sourceEnd, { italic: true });
    setCellValue(sheet, targetStart, "keep first");
    setCellValue(sheet, targetEnd, "keep last");
    controller.updateActiveSheetViewState(
      createSheetGridViewState({
        selection: {
          active: sourceStart,
          anchor: sourceStart,
          focus: sourceEnd,
          mode: "cells",
        },
      }),
    );

    controller.activateFormatPainter();
    expect(controller.formatPainterActive.value).toBe(true);
    controller.applyFormatPainterTarget({ start: targetStart, end: targetEnd });

    expect(getCellValue(sheet, targetStart)).toBe("keep first");
    expect(getCellValue(sheet, targetEnd)).toBe("keep last");
    expect(getCellStyle(sheet, { row: 4, column: 4 })).toEqual({
      bold: true,
      fillColor: "#123456",
    });
    expect(getCellStyle(sheet, { row: 4, column: 5 })).toEqual({ italic: true });
    expect(getCellStyle(sheet, { row: 5, column: 4 })).toEqual({
      bold: true,
      fillColor: "#123456",
    });
    expect(controller.session.history.undoStack).toHaveLength(1);
    expect(controller.formatPainterActive.value).toBe(false);

    expect(controller.undo()).toBe(true);
    expect(getCellStyle(sheet, targetStart)).toBeUndefined();
    expect(getCellStyle(sheet, targetEnd)).toBeUndefined();
  });

  test("keeps format painter armed when the target range cannot tile the captured format", () => {
    const controller = mountController();
    const sheet = controller.activeSheet.value;
    const sourceStart = { row: 1, column: 1 };
    const sourceEnd = { row: 1, column: 2 };
    setCellStyle(sheet, sourceStart, { bold: true });
    controller.updateActiveSheetViewState(
      createSheetGridViewState({
        selection: {
          active: sourceStart,
          anchor: sourceStart,
          focus: sourceEnd,
          mode: "cells",
        },
      }),
    );

    controller.activateFormatPainter();
    controller.applyFormatPainterTarget({
      start: { row: 4, column: 4 },
      end: { row: 4, column: 6 },
    });

    expect(controller.formatPainterActive.value).toBe(true);
    expect(controller.session.history.undoStack).toHaveLength(0);
    expect(controller.workspaceStatusText.value).toBe(
      "The target selection does not fit the copied formatting.",
    );

    controller.cancelFormatPainter();
    expect(controller.formatPainterActive.value).toBe(false);
  });
});

test("embedding cannot bypass a destination duplicate-entry reject rule", () => {
  const controller = mountController(),
    sheet = controller.activeSheet.value;
  const image = framedPicture();
  sheet.floatingImages = [image];
  const address = planFloatingPictureToCell(sheet, image.id)!.address;
  const other = { ...address, column: address.column + 1 };
  sheet.duplicateRules = [
    { id: "reject-images", kind: "reject", range: { start: address, end: other } },
  ];
  setCellContent(sheet, other, {
    kind: "image",
    image: { assetId: "existing", altText: "Existing" },
  });
  const before = serializeWorkbook(controller.session.workbook);
  expect(controller.convertFloatingImageToCell(image.id)).toBe(false);
  expect(serializeWorkbook(controller.session.workbook)).toEqual(before);
  expect(controller.session.history.undoStack).toHaveLength(0);
});

describe("reactive decoupling, history reactivity, and sheet mutation delta buffer", () => {
  test("keeps session.workbook unproxied across init and replaceWorkbook while updating historyRevision/canUndo/canRedo/activeCellInput", () => {
    const controller = mountController();
    expect(isReactive(controller.session.workbook)).toBe(false);
    expect(isReactive(controller.activeSheet.value)).toBe(false);
    expect(controller.historyRevision.value).toBe(0);
    expect(controller.canUndo.value).toBe(false);
    expect(controller.canRedo.value).toBe(false);
    expect(controller.activeCellInput.value).toBe("");

    expect(controller.commitCell({ address: { row: 0, column: 0 }, input: "hello" })).toBe(true);
    expect(controller.historyRevision.value).toBe(1);
    expect(controller.canUndo.value).toBe(true);
    expect(controller.canRedo.value).toBe(false);
    expect(controller.activeCellInput.value).toBe("hello");

    expect(controller.undo()).toBe(true);
    expect(controller.historyRevision.value).toBe(2);
    expect(controller.canUndo.value).toBe(false);
    expect(controller.canRedo.value).toBe(true);
    expect(controller.activeCellInput.value).toBe("");

    expect(controller.redo()).toBe(true);
    expect(controller.historyRevision.value).toBe(3);
    expect(controller.canUndo.value).toBe(true);
    expect(controller.canRedo.value).toBe(false);
    expect(controller.activeCellInput.value).toBe("hello");

    controller.replaceWorkbook(createWorkbook({ idFactory: createSequentialIdFactory() }));
    expect(isReactive(controller.session.workbook)).toBe(false);
    expect(controller.historyRevision.value).toBe(0);
    expect(controller.canUndo.value).toBe(false);
    expect(controller.canRedo.value).toBe(false);
  });

  test("records bounded per-sheet deltas, dimension undo/redo, batch unions, and 512-cell/32-entry caps", () => {
    const controller = mountController();
    const sheetId = controller.activeSheet.value.id;

    const r0 = controller.workbookRevision.value;
    expect(controller.commitCell({ address: { row: 0, column: 0 }, input: "10" })).toBe(true);
    const r1 = controller.workbookRevision.value;
    expect(controller.commitCell({ address: { row: 1, column: 2 }, input: "20" })).toBe(true);
    const r2 = controller.workbookRevision.value;

    const mergedDelta = controller.getSheetMutationDelta(sheetId, r0, r2);
    expect(mergedDelta).toEqual({
      fromRevision: r0,
      toRevision: r2,
      full: false,
      nonCellChanged: false,
      changedCells: [
        { row: 0, column: 0 },
        { row: 1, column: 2 },
      ],
      changedWidthColumns: [],
      changedHeightRows: [],
    });

    // Resize column and undo/redo via restoreSheetDimensionState
    expect(
      controller.executeCommand(createResizeSheetDimensionCommand(sheetId, "column", 3, 180)),
    ).toBe(true);
    const r3 = controller.workbookRevision.value;
    expect(controller.getSheetMutationDelta(sheetId, r2, r3)).toEqual({
      fromRevision: r2,
      toRevision: r3,
      full: false,
      nonCellChanged: true,
      changedCells: [],
      changedWidthColumns: [3],
      changedHeightRows: [],
    });

    expect(controller.undo()).toBe(true);
    const r4 = controller.workbookRevision.value;
    expect(controller.getSheetMutationDelta(sheetId, r3, r4)).toEqual({
      fromRevision: r3,
      toRevision: r4,
      full: false,
      nonCellChanged: true,
      changedCells: [],
      changedWidthColumns: [3],
      changedHeightRows: [],
    });

    expect(controller.redo()).toBe(true);
    const r5 = controller.workbookRevision.value;
    expect(controller.getSheetMutationDelta(sheetId, r4, r5)).toEqual({
      fromRevision: r4,
      toRevision: r5,
      full: false,
      nonCellChanged: true,
      changedCells: [],
      changedWidthColumns: [3],
      changedHeightRows: [],
    });

    // Batch commands union cleanly
    expect(
      controller.executeCommand(
        createBatchCommandsCommand([
          createSetCellContentCommand(
            sheetId,
            { row: 4, column: 0 },
            { kind: "literal", value: 1 },
          ),
          createApplyCellStyleCommand(
            sheetId,
            { start: { row: 5, column: 0 }, end: { row: 5, column: 0 } },
            { bold: true },
          ),
        ]),
      ),
    ).toBe(true);
    const r6 = controller.workbookRevision.value;
    const batchDelta = controller.getSheetMutationDelta(sheetId, r5, r6);
    expect(batchDelta?.full).toBe(false);
    expect(batchDelta?.changedCells).toEqual(
      expect.arrayContaining([
        { row: 4, column: 0 },
        { row: 5, column: 0 },
      ]),
    );

    // > 512 cells caps to full: true
    expect(
      controller.executeCommand(
        createApplyCellStyleCommand(
          sheetId,
          { start: { row: 0, column: 0 }, end: { row: 25, column: 25 } },
          { italic: true },
        ),
      ),
    ).toBe(true);
    const r7 = controller.workbookRevision.value;
    expect(controller.getSheetMutationDelta(sheetId, r6, r7)?.full).toBe(true);

    // Exceed 32 entries -> oldest revision evicted
    for (let i = 0; i < 35; i += 1) {
      expect(controller.commitCell({ address: { row: 0, column: 0 }, input: String(i) })).toBe(
        true,
      );
    }
    expect(controller.getSheetMutationDelta(sheetId, r0, r1)).toBeUndefined();
    expect(
      controller.getSheetMutationDelta(
        sheetId,
        controller.workbookRevision.value - 1,
        controller.workbookRevision.value,
      ),
    ).toBeDefined();

    // replaceWorkbook clears ring buffer
    const lastRev = controller.workbookRevision.value;
    controller.replaceWorkbook(createWorkbook({ idFactory: createSequentialIdFactory() }));
    expect(controller.getSheetMutationDelta(sheetId, lastRev - 1, lastRev)).toBeUndefined();
  });
});
