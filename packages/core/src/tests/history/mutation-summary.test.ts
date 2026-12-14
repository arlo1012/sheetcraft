import { describe, expect, test } from "vitest";
import {
  createAdjustCellIndentCommand,
  createAdjustCellNumberFormatDecimalsCommand,
  createApplyCellBordersCommand,
  createApplyCellFormatCommand,
  createApplyCellStyleCommand,
  createApplyTableCalculatedColumnCommand,
  createBatchSetCellContentsCommand,
  createClearCellRangeCommand,
  createClearSheetConditionalFormatsCommand,
  createClearSheetDataValidationsCommand,
  createClearSheetDuplicateRulesCommand,
  createCreateTableCommand,
  createDeleteFloatingImageCommand,
  createInsertPictureBatchCommand,
  createInsertSheetAxisCommand,
  createMarkCellHyperlinkVisitedCommand,
  createMergeCellsCommand,
  createReplaceSheetDrawingCollectionsCommand,
  createResetSheetDimensionSizesCommand,
  createResizeSheetDimensionCommand,
  createResizeSheetDimensionsCommand,
  createRestoreCellStylesCommand,
  createSetCellContentCommand,
  createSetCellHyperlinkCommand,
  createSetCellNotesCommand,
  createSetCellSparklinesCommand,
  createSetFloatingImageCommand,
  createSetSheetConditionalFormatsCommand,
  createSetSheetDataValidationsCommand,
  createSetSheetDefaultColumnWidthCommand,
  createSetSheetDimensionHiddenCommand,
  createSetSheetDimensionSizesCommand,
  createSetSheetDrawingsCommand,
  createSetSheetDuplicateRulesCommand,
  createSetSheetFloatingImagesCommand,
  createSetSheetFreezePanesCommand,
  createSetSheetPageDecorationCommand,
  createSetSheetPageSetupCommand,
  createSetSheetsWatermarkCommand,
  createSetWorkbookThemeCommand,
  createSetWorkbookWatermarkPresetsCommand,
  FULL_WORKBOOK_MUTATION,
  isSingleLineLiteralContent,
  mergeWorkbookCommandMutations,
  NON_CALC_WORKBOOK_MUTATION,
} from "../../commands/index.js";
import {
  executeReplaceableWorkbookCommandDetailed,
  executeWorkbookCommandDetailed,
  replayWorkbookHistoryDetailed,
} from "../../history.js";
import { createBuiltinTableStyles } from "../../table-styles.js";
import { DEFAULT_SHEET_PAGE_SETUP } from "../../page-setup.js";
import { DEFAULT_WORKBOOK_THEME } from "../../workbook-theme.js";
import {
  createSheet,
  getActiveSheet,
  insertSheet,
  setCellNamedStyle,
  setCellStyle,
  setCellValue,
  type CellAddress,
} from "../../workbook.js";
import { createTestWorkbookSession } from "../helpers.js";

describe("workbook command mutation summary", () => {
  test("isSingleLineLiteralContent matches single-line literal semantics", () => {
    expect(isSingleLineLiteralContent({ kind: "literal", value: 42 })).toBe(true);
    expect(isSingleLineLiteralContent({ kind: "literal", value: true })).toBe(true);
    expect(isSingleLineLiteralContent({ kind: "literal", value: "plain text" })).toBe(true);
    expect(isSingleLineLiteralContent(null)).toBe(false);
    expect(isSingleLineLiteralContent(undefined)).toBe(false);
    expect(isSingleLineLiteralContent({ kind: "formula", formula: { source: "=A1" } })).toBe(false);
    expect(
      isSingleLineLiteralContent({
        kind: "error",
        error: { kind: "formula-error", code: "VALUE" },
      }),
    ).toBe(false);
    expect(
      isSingleLineLiteralContent({
        kind: "image",
        image: { assetId: "img-1", altText: "Pic" },
      }),
    ).toBe(false);
    expect(
      isSingleLineLiteralContent({
        kind: "literal",
        value: "styled",
        fontRuns: [{ start: 0, end: 2, fontFamily: "Arial" }],
      }),
    ).toBe(false);
    for (const separator of ["\r", "\n", "\v", "\f", "\u0085", "\u2028", "\u2029"]) {
      expect(isSingleLineLiteralContent({ kind: "literal", value: `a${separator}b` })).toBe(false);
    }
  });

  test("mergeWorkbookCommandMutations combines invalidation levels, cells, and layout stability", () => {
    const a1 = { sheetId: "s1", address: { row: 0, column: 0 } };
    const b1 = { sheetId: "s1", address: { row: 0, column: 1 } };
    const noneStable = { calculationInvalidation: "none" as const, layoutStable: true };
    const cellsA1 = {
      calculationInvalidation: "cells" as const,
      changedContentCells: [a1],
      layoutStable: true,
    };
    const cellsA1B1 = {
      calculationInvalidation: "cells" as const,
      changedContentCells: [a1, b1],
      layoutStable: false,
    };

    expect(mergeWorkbookCommandMutations(noneStable, NON_CALC_WORKBOOK_MUTATION)).toEqual({
      calculationInvalidation: "none",
      layoutStable: false,
    });
    expect(mergeWorkbookCommandMutations(cellsA1, noneStable)).toEqual(cellsA1);
    expect(mergeWorkbookCommandMutations(cellsA1, cellsA1B1)).toEqual({
      calculationInvalidation: "cells",
      changedContentCells: [a1, b1],
      layoutStable: false,
    });
    expect(mergeWorkbookCommandMutations(cellsA1, FULL_WORKBOOK_MUTATION)).toEqual(
      FULL_WORKBOOK_MUTATION,
    );
  });

  test("tracks layout-stable literal overwrites, styled edits, multiline edits, inserts, and deletes across execute/undo/redo", () => {
    const session = createTestWorkbookSession();
    const sheet = getActiveSheet(session.workbook);
    const plain = { row: 0, column: 0 };
    const styled = { row: 1, column: 0 };
    const namedStyled = { row: 2, column: 0 };
    const added = { row: 3, column: 0 };

    setCellValue(sheet, plain, 10);
    setCellValue(sheet, styled, "old");
    setCellStyle(sheet, styled, { fontSize: 28 });
    setCellValue(sheet, namedStyled, 5);
    setCellNamedStyle(sheet, namedStyled, { bold: true }, { styleId: "good", includes: ["font"] });

    // Unstyled single-line number -> string -> number preserves layoutStable across execute, undo, redo.
    const edit1 = executeWorkbookCommandDetailed(
      session,
      createSetCellContentCommand(sheet.id, plain, { kind: "literal", value: "item" }),
    );
    expect(edit1).toEqual({
      changed: true,
      mutation: {
        calculationInvalidation: "cells",
        changedContentCells: [{ sheetId: sheet.id, address: plain }],
        layoutStable: true,
      },
    });
    expect(replayWorkbookHistoryDetailed(session, "undo")?.mutation).toEqual({
      calculationInvalidation: "cells",
      changedContentCells: [{ sheetId: sheet.id, address: plain }],
      layoutStable: true,
    });
    expect(replayWorkbookHistoryDetailed(session, "redo")?.mutation).toEqual({
      calculationInvalidation: "cells",
      changedContentCells: [{ sheetId: sheet.id, address: plain }],
      layoutStable: true,
    });

    // No-op returns changed: false.
    expect(
      executeWorkbookCommandDetailed(
        session,
        createSetCellContentCommand(sheet.id, plain, { kind: "literal", value: "item" }),
      ),
    ).toEqual({ changed: false });

    // Multiline literal breaks layout stability on both forward and undo/redo.
    const multiline = executeWorkbookCommandDetailed(
      session,
      createSetCellContentCommand(sheet.id, plain, { kind: "literal", value: "one\ntwo" }),
    );
    expect(multiline).toEqual({
      changed: true,
      mutation: {
        calculationInvalidation: "cells",
        changedContentCells: [{ sheetId: sheet.id, address: plain }],
        layoutStable: false,
      },
    });
    expect(replayWorkbookHistoryDetailed(session, "undo")?.mutation.layoutStable).toBe(false);

    // Styled and named-styled literal overwrites mark layoutStable: false.
    const styledEdit = executeWorkbookCommandDetailed(
      session,
      createSetCellContentCommand(sheet.id, styled, { kind: "literal", value: "new" }),
    );
    expect(styledEdit).toEqual({
      changed: true,
      mutation: {
        calculationInvalidation: "cells",
        changedContentCells: [{ sheetId: sheet.id, address: styled }],
        layoutStable: false,
      },
    });
    expect(replayWorkbookHistoryDetailed(session, "undo")?.mutation.layoutStable).toBe(false);

    const namedStyledEdit = executeWorkbookCommandDetailed(
      session,
      createSetCellContentCommand(sheet.id, namedStyled, { kind: "literal", value: 99 }),
    );
    expect(namedStyledEdit).toEqual({
      changed: true,
      mutation: {
        calculationInvalidation: "cells",
        changedContentCells: [{ sheetId: sheet.id, address: namedStyled }],
        layoutStable: false,
      },
    });

    // New cell insert and delete are content-cell invalidations with layoutStable: false.
    const inserted = executeWorkbookCommandDetailed(
      session,
      createSetCellContentCommand(sheet.id, added, { kind: "literal", value: 123 }),
    );
    expect(inserted).toEqual({
      changed: true,
      mutation: {
        calculationInvalidation: "cells",
        changedContentCells: [{ sheetId: sheet.id, address: added }],
        layoutStable: false,
      },
    });
    expect(replayWorkbookHistoryDetailed(session, "undo")?.mutation).toEqual({
      calculationInvalidation: "cells",
      changedContentCells: [{ sheetId: sheet.id, address: added }],
      layoutStable: false,
    });
    expect(replayWorkbookHistoryDetailed(session, "redo")?.mutation).toEqual({
      calculationInvalidation: "cells",
      changedContentCells: [{ sheetId: sheet.id, address: added }],
      layoutStable: false,
    });

    const deleted = executeWorkbookCommandDetailed(
      session,
      createSetCellContentCommand(sheet.id, added, null),
    );
    expect(deleted).toEqual({
      changed: true,
      mutation: {
        calculationInvalidation: "cells",
        changedContentCells: [{ sheetId: sheet.id, address: added }],
        layoutStable: false,
      },
    });

    // Style-only update inside setCellContents yields calculationInvalidation: "none".
    const styleOnly = executeWorkbookCommandDetailed(
      session,
      createBatchSetCellContentsCommand([
        {
          sheetId: sheet.id,
          address: plain,
          content: { kind: "literal", value: "item" },
          style: { bold: true },
        },
      ]),
    );
    expect(styleOnly).toEqual({
      changed: true,
      mutation: NON_CALC_WORKBOOK_MUTATION,
    });
  });

  test("classifies pure non-calculation commands as NON_CALC_WORKBOOK_MUTATION across execute and undo/redo", () => {
    const session = createTestWorkbookSession();
    const sheet = getActiveSheet(session.workbook);
    const a1: CellAddress = { row: 0, column: 0 };
    const a2: CellAddress = { row: 1, column: 0 };
    const range = { start: a1, end: a2 };
    setCellValue(sheet, a1, 10);
    setCellValue(sheet, a2, "Link target");

    const nonCalcCommands = [
      createApplyCellStyleCommand(sheet.id, range, { bold: true }),
      createApplyCellBordersCommand(sheet.id, range, {
        preset: "outer",
        border: { style: "thin", color: "#000000" },
      }),
      createApplyCellFormatCommand(sheet.id, range, { style: { italic: true } }),
      createAdjustCellNumberFormatDecimalsCommand(sheet.id, range, 1),
      createAdjustCellIndentCommand(sheet.id, range, 1),
      createRestoreCellStylesCommand(sheet.id, [{ address: a1, style: { fillColor: "#ffeeaa" } }]),
      createSetCellNotesCommand(sheet.id, [{ address: a1, note: { text: "Note" } }]),
      createSetCellHyperlinkCommand(sheet.id, a2, { target: "https://example.com" }),
      createMarkCellHyperlinkVisitedCommand(sheet.id, a2, true),
      createSetCellSparklinesCommand(sheet.id, [
        {
          address: { row: 0, column: 2 },
          sparkline: {
            type: "line",
            source: { start: a1, end: a2 },
            color: "#112233",
            negativeColor: "#cc0000",
            markers: false,
            axis: false,
            showHidden: false,
            empty: "gap",
          },
        },
      ]),
      createSetSheetFreezePanesCommand(sheet.id, { rows: 1, columns: 0 }),
      createSetSheetPageSetupCommand(sheet.id, {
        ...DEFAULT_SHEET_PAGE_SETUP,
        orientation: "landscape",
      }),
      createSetSheetPageDecorationCommand(sheet.id, { backgroundAssetId: "bg-1" }),
      createSetSheetsWatermarkCommand([sheet.id], {
        text: "CONFIDENTIAL",
        fontSize: 36,
        color: "#888888",
        opacity: 0.3,
        angle: -45,
      }),
      createSetWorkbookWatermarkPresetsCommand([
        {
          id: "preset-1",
          name: "Draft",
          watermark: {
            text: "DRAFT",
            fontSize: 36,
            color: "#888888",
            opacity: 0.3,
            angle: 0,
          },
        },
      ]),
      createSetSheetConditionalFormatsCommand(sheet.id, [
        {
          id: "cf-1",
          anchor: a1,
          ranges: [range],
          condition: { kind: "cellValue", operator: "greaterThan", value: 0 },
          style: { bold: true },
        },
      ]),
      createClearSheetConditionalFormatsCommand(sheet.id),
      createSetSheetDataValidationsCommand(sheet.id, [
        {
          id: "dv-1",
          range,
          type: "list",
          list: ["open", "closed"],
          allowBlank: false,
          errorStyle: "stop",
        },
      ]),
      createClearSheetDataValidationsCommand(sheet.id),
      createSetSheetDuplicateRulesCommand(sheet.id, [
        { id: "dup-1", kind: "highlight", range, fillColor: "#ff0000" },
      ]),
      createClearSheetDuplicateRulesCommand(sheet.id, "highlight"),
      createSetFloatingImageCommand(sheet.id, {
        id: "img-1",
        assetId: "asset-1",
        altText: "Image",
        anchor: a1,
        offsetX: 0,
        offsetY: 0,
        width: 100,
        height: 80,
      }),
      createDeleteFloatingImageCommand(sheet.id, "img-1"),
      createSetSheetFloatingImagesCommand(sheet.id, [
        {
          id: "img-2",
          assetId: "asset-2",
          altText: "Image 2",
          anchor: a1,
          offsetX: 0,
          offsetY: 0,
          width: 120,
          height: 90,
        },
      ]),
      createInsertPictureBatchCommand(sheet.id, {
        cells: [],
        rowHeights: [{ index: 0, size: 60 }],
        images: [
          {
            id: "img-3",
            assetId: "asset-3",
            altText: "Image 3",
            anchor: a1,
            offsetX: 0,
            offsetY: 0,
            width: 80,
            height: 60,
          },
        ],
      }),
      createSetSheetDrawingsCommand(sheet.id, [
        {
          id: "shape-1",
          kind: "shape",
          name: "Shape 1",
          text: "",
          shape: "rectangle",
          fill: "#ffffff",
          stroke: "#000000",
          strokeWidth: 1,
          color: "#000000",
          fontSize: 12,
          bold: false,
          italic: false,
          rotation: 0,
          anchor: a1,
          offsetX: 0,
          offsetY: 0,
          width: 100,
          height: 50,
        },
      ]),
      createResizeSheetDimensionCommand(sheet.id, "row", 1, 40),
      createResizeSheetDimensionsCommand(sheet.id, "column", [0, 1], 120),
      createSetSheetDimensionSizesCommand(sheet.id, "row", [{ index: 2, size: 48 }]),
      createResetSheetDimensionSizesCommand(sheet.id, "row", [2]),
      createSetSheetDefaultColumnWidthCommand(sheet.id, 110),
      createSetWorkbookThemeCommand({
        ...DEFAULT_WORKBOOK_THEME,
        accentColors: [
          "#ff0000",
          ...DEFAULT_WORKBOOK_THEME.accentColors.slice(1),
        ] as typeof DEFAULT_WORKBOOK_THEME.accentColors,
      }),
    ];

    for (const command of nonCalcCommands) {
      const executed = executeWorkbookCommandDetailed(session, command);
      expect(executed).toEqual({
        changed: true,
        mutation: NON_CALC_WORKBOOK_MUTATION,
      });
      const undone = replayWorkbookHistoryDetailed(session, "undo");
      expect(undone?.mutation).toEqual(NON_CALC_WORKBOOK_MUTATION);
      const redone = replayWorkbookHistoryDetailed(session, "redo");
      expect(redone?.mutation).toEqual(NON_CALC_WORKBOOK_MUTATION);
    }
  });

  test("hyperlink displayText and picture batch cell writes report affected content cells", () => {
    const session = createTestWorkbookSession();
    const sheet = getActiveSheet(session.workbook);
    const linkCell = { row: 0, column: 0 };
    const captionCell = { row: 1, column: 0 };

    const linkResult = executeWorkbookCommandDetailed(
      session,
      createSetCellHyperlinkCommand(sheet.id, linkCell, { target: "https://example.com" }, "Docs"),
    );
    expect(linkResult).toEqual({
      changed: true,
      mutation: {
        calculationInvalidation: "cells",
        changedContentCells: [{ sheetId: sheet.id, address: linkCell }],
        layoutStable: false,
      },
    });
    expect(replayWorkbookHistoryDetailed(session, "undo")?.mutation).toEqual({
      calculationInvalidation: "cells",
      changedContentCells: [{ sheetId: sheet.id, address: linkCell }],
      layoutStable: false,
    });

    const batchResult = executeWorkbookCommandDetailed(
      session,
      createInsertPictureBatchCommand(sheet.id, {
        cells: [
          { sheetId: sheet.id, address: captionCell, content: { kind: "literal", value: "Pic" } },
        ],
        rowHeights: [{ index: 1, size: 64 }],
        images: [],
      }),
    );
    expect(batchResult).toEqual({
      changed: true,
      mutation: {
        calculationInvalidation: "cells",
        changedContentCells: [{ sheetId: sheet.id, address: captionCell }],
        layoutStable: false,
      },
    });
    expect(replayWorkbookHistoryDetailed(session, "undo")?.mutation).toEqual({
      calculationInvalidation: "cells",
      changedContentCells: [{ sheetId: sheet.id, address: captionCell }],
      layoutStable: false,
    });
  });

  test("clearCellRange, structural/merge, table calculated columns, and hidden rows report exact mutations", () => {
    const session = createTestWorkbookSession();
    const sheet = getActiveSheet(session.workbook);
    const a1 = { row: 0, column: 0 };
    const a2 = { row: 1, column: 0 };
    setCellValue(sheet, a1, 1);
    setCellValue(sheet, a2, 2);

    const cleared = executeWorkbookCommandDetailed(
      session,
      createClearCellRangeCommand(sheet.id, { start: a1, end: a2 }),
    );
    expect(cleared).toEqual({
      changed: true,
      mutation: {
        calculationInvalidation: "cells",
        changedContentCells: [
          { sheetId: sheet.id, address: a1 },
          { sheetId: sheet.id, address: a2 },
        ],
        layoutStable: false,
      },
    });
    expect(replayWorkbookHistoryDetailed(session, "undo")?.mutation).toEqual({
      calculationInvalidation: "cells",
      changedContentCells: [
        { sheetId: sheet.id, address: a1 },
        { sheetId: sheet.id, address: a2 },
      ],
      layoutStable: false,
    });
    expect(replayWorkbookHistoryDetailed(session, "redo")?.mutation).toEqual({
      calculationInvalidation: "cells",
      changedContentCells: [
        { sheetId: sheet.id, address: a2 },
        { sheetId: sheet.id, address: a1 },
      ],
      layoutStable: false,
    });

    // Merge via applyCellFormat and mergeCells -> full.
    expect(
      executeWorkbookCommandDetailed(
        session,
        createApplyCellFormatCommand(sheet.id, { start: a1, end: a2 }, { merge: true }),
      ),
    ).toEqual({ changed: true, mutation: FULL_WORKBOOK_MUTATION });
    expect(
      executeWorkbookCommandDetailed(
        session,
        createMergeCellsCommand(sheet.id, {
          start: { row: 0, column: 2 },
          end: { row: 1, column: 2 },
        }),
      ),
    ).toEqual({ changed: true, mutation: FULL_WORKBOOK_MUTATION });

    // Axis insert -> full.
    expect(
      executeWorkbookCommandDetailed(session, createInsertSheetAxisCommand(sheet.id, "row", 0, 1)),
    ).toEqual({ changed: true, mutation: FULL_WORKBOOK_MUTATION });

    // Row hide -> full on both forward and undo.
    expect(
      executeWorkbookCommandDetailed(
        session,
        createSetSheetDimensionHiddenCommand(sheet.id, "row", [4], true),
      ),
    ).toEqual({ changed: true, mutation: FULL_WORKBOOK_MUTATION });
    expect(replayWorkbookHistoryDetailed(session, "undo")?.mutation).toEqual(
      FULL_WORKBOOK_MUTATION,
    );

    // Table calculated column -> full.
    const tableStyle = createBuiltinTableStyles()[0]!;
    setCellValue(sheet, { row: 10, column: 0 }, "Price");
    setCellValue(sheet, { row: 10, column: 1 }, "Double");
    setCellValue(sheet, { row: 11, column: 0 }, 5);
    setCellValue(sheet, { row: 12, column: 0 }, 8);
    expect(
      executeWorkbookCommandDetailed(
        session,
        createCreateTableCommand(
          sheet.id,
          {
            id: "tbl-1",
            name: "Sales",
            range: { start: { row: 10, column: 0 }, end: { row: 12, column: 1 } },
            style: tableStyle,
            headerRow: true,
            totalRow: false,
            bandedRows: true,
            bandedColumns: false,
            firstColumn: false,
            lastColumn: false,
            filterButton: false,
            filter: null,
            columns: [
              { id: "col-1", name: "Price" },
              { id: "col-2", name: "Double" },
            ],
          },
          { hasHeaders: true },
        ),
      ),
    ).toEqual({ changed: true, mutation: FULL_WORKBOOK_MUTATION });

    expect(
      executeWorkbookCommandDetailed(
        session,
        createApplyTableCalculatedColumnCommand(
          sheet.id,
          "tbl-1",
          "col-2",
          { row: 11, column: 1 },
          "=[@Price]*2",
        ),
      ),
    ).toEqual({ changed: true, mutation: FULL_WORKBOOK_MUTATION });

    // Conditional full cases: restoreCellStyles with content, setSheetDrawings with radioLinkWrite,
    // setWorkbookTheme with cellStates, and replaceSheetDrawingCollections (non-calc).
    expect(
      executeWorkbookCommandDetailed(
        session,
        createRestoreCellStylesCommand(sheet.id, [
          { address: { row: 0, column: 6 }, style: { bold: true }, content: null },
        ]),
      ),
    ).toEqual({ changed: true, mutation: FULL_WORKBOOK_MUTATION });

    expect(
      executeWorkbookCommandDetailed(session, {
        ...createSetSheetDrawingsCommand(sheet.id, []),
        radioLinkWrite: createSetCellContentCommand(
          sheet.id,
          { row: 0, column: 5 },
          {
            kind: "literal",
            value: 1,
          },
        ),
      }),
    ).toEqual({ changed: true, mutation: FULL_WORKBOOK_MUTATION });

    expect(
      executeWorkbookCommandDetailed(session, {
        ...createSetWorkbookThemeCommand(DEFAULT_WORKBOOK_THEME),
        cellStates: [
          {
            sheetId: sheet.id,
            address: { row: 0, column: 5 },
            style: { bold: true },
            namedStyle: null,
          },
        ],
      }),
    ).toEqual({ changed: true, mutation: FULL_WORKBOOK_MUTATION });

    const secondSheet = createSheet("Second", "sheet-2");
    insertSheet(session.workbook, secondSheet);
    expect(
      executeWorkbookCommandDetailed(
        session,
        createReplaceSheetDrawingCollectionsCommand([
          { sheetId: sheet.id, expectedDrawings: [], drawings: [] },
          {
            sheetId: secondSheet.id,
            expectedDrawings: [],
            drawings: [
              {
                id: "shape-2",
                kind: "shape",
                name: "Shape 2",
                text: "",
                shape: "rectangle",
                fill: "#ffffff",
                stroke: "#000000",
                strokeWidth: 1,
                color: "#000000",
                fontSize: 12,
                bold: false,
                italic: false,
                rotation: 0,
                anchor: { row: 0, column: 0 },
                offsetX: 0,
                offsetY: 0,
                width: 80,
                height: 40,
              },
            ],
          },
        ]),
      ),
    ).toEqual({ changed: true, mutation: NON_CALC_WORKBOOK_MUTATION });
  });

  test("executeReplaceableWorkbookCommandDetailed merges rollback and replacement mutations, handles reverting to original, and supports maxEntries: 0", () => {
    const session = createTestWorkbookSession();
    const sheet = getActiveSheet(session.workbook);
    const a1 = { row: 0, column: 0 };
    const b1 = { row: 0, column: 1 };
    setCellValue(sheet, a1, 1);
    setCellValue(sheet, b1, 2);

    const unchanged = executeReplaceableWorkbookCommandDetailed(
      session,
      undefined,
      createSetCellContentCommand(sheet.id, a1, { kind: "literal", value: 1 }),
    );
    expect(unchanged.changed).toBe(false);
    expect(unchanged.accepted).toBe(true);
    expect(unchanged.mutation).toBeUndefined();

    const first = executeReplaceableWorkbookCommandDetailed(
      session,
      unchanged.token,
      createSetCellContentCommand(sheet.id, a1, { kind: "literal", value: 10 }),
    );
    expect(first.changed).toBe(true);
    expect(first.mutation).toEqual({
      calculationInvalidation: "cells",
      changedContentCells: [{ sheetId: sheet.id, address: a1 }],
      layoutStable: true,
    });

    // Replace A1 edit with B1 edit -> merges rollback(A1) + apply(B1).
    const second = executeReplaceableWorkbookCommandDetailed(
      session,
      first.token,
      createSetCellContentCommand(sheet.id, b1, { kind: "literal", value: 20 }),
    );
    expect(second.changed).toBe(true);
    expect(second.mutation).toEqual({
      calculationInvalidation: "cells",
      changedContentCells: [
        { sheetId: sheet.id, address: a1 },
        { sheetId: sheet.id, address: b1 },
      ],
      layoutStable: true,
    });

    // Replace B1 edit with border-only change -> merges rollback(B1) + apply(non-calc).
    const bordered = executeReplaceableWorkbookCommandDetailed(
      session,
      second.token,
      createApplyCellBordersCommand(
        sheet.id,
        { start: b1, end: b1 },
        {
          preset: "outer",
          border: { style: "thin", color: "#000000" },
        },
      ),
    );
    expect(bordered.changed).toBe(true);
    expect(bordered.mutation).toEqual({
      calculationInvalidation: "cells",
      changedContentCells: [{ sheetId: sheet.id, address: b1 }],
      layoutStable: false,
    });

    // Reverting back to original state pops entry and returns rollback.mutation.
    const reverted = executeReplaceableWorkbookCommandDetailed(
      session,
      bordered.token,
      createSetCellContentCommand(sheet.id, b1, { kind: "literal", value: 2 }),
    );
    expect(reverted.changed).toBe(true);
    expect(reverted.accepted).toBe(true);
    expect(session.history.undoStack).toHaveLength(0);
    expect(reverted.mutation).toEqual(NON_CALC_WORKBOOK_MUTATION);

    // maxEntries: 0 still returns detailed mutation without recording history.
    session.history.maxEntries = 0;
    expect(
      executeWorkbookCommandDetailed(
        session,
        createSetCellContentCommand(sheet.id, a1, { kind: "literal", value: 99 }),
      ),
    ).toEqual({
      changed: true,
      mutation: {
        calculationInvalidation: "cells",
        changedContentCells: [{ sheetId: sheet.id, address: a1 }],
        layoutStable: true,
      },
    });
    expect(session.history.undoStack).toHaveLength(0);

    expect(
      executeReplaceableWorkbookCommandDetailed(
        session,
        undefined,
        createSetCellContentCommand(sheet.id, a1, { kind: "literal", value: 100 }),
      ),
    ).toEqual({
      changed: true,
      accepted: true,
      mutation: {
        calculationInvalidation: "cells",
        changedContentCells: [{ sheetId: sheet.id, address: a1 }],
        layoutStable: true,
      },
    });
  });
});
