import { effectScope, ref } from "vue";
import { WorkbookStoreError } from "../../../modules/workbook-persistence/workbookStore";
import { describe, expect, test, vi } from "vitest";
import { createAddSheetCommand } from "@sheetcraft/core/commands";
import { emptyDashboard } from "@sheetcraft/core/dashboard";
import {
  executeWorkbookCommand,
  createWorkbookSession,
  redoWorkbookCommand,
  undoWorkbookCommand,
} from "@sheetcraft/core/history";
import { createSequentialIdFactory } from "@sheetcraft/core/runtime";
import { serializeWorkbook } from "@sheetcraft/core/serialization";
import {
  createWorkbook,
  getActiveSheet,
  getCellContent,
  getCellValue,
  getWorkbookSheets,
  setCellContent,
  setCellStyle,
} from "@sheetcraft/core/workbook";
import {
  MAX_CSV_FILE_BYTES,
  MAX_CSV_PREVIEW_COLUMNS,
  MAX_CSV_PREVIEW_ROWS,
  useWorkbookCsvActions,
} from "../../../modules/workbook-csv/useWorkbookCsvActions";

function createTestFile(
  bytes: Uint8Array | string,
  name = "sales.csv",
  sizeOverride?: number,
): Pick<File, "name" | "size" | "arrayBuffer"> {
  const encoded = typeof bytes === "string" ? new TextEncoder().encode(bytes) : bytes;
  return {
    name,
    size: sizeOverride ?? encoded.byteLength,
    arrayBuffer: async () => {
      const copy = new Uint8Array(encoded.byteLength);
      copy.set(encoded);
      return copy.buffer;
    },
  };
}

function mountCsvActions(options?: {
  structureProtected?: boolean;
  dashboard?: boolean;
  locale?: string;
  sheetNames?: string[];
  flushPendingEdits?: () => boolean;
  hasPendingEdits?: () => boolean;
  isBlocked?: () => boolean;
}) {
  const scope = effectScope();
  const idFactory = createSequentialIdFactory();
  const initial = createWorkbook({ idFactory, sheetName: options?.sheetNames?.[0] ?? "Sheet1" });
  if (options?.structureProtected) {
    initial.structureProtected = true;
  }
  const session = createWorkbookSession({ workbook: initial, idFactory });
  for (const extraName of options?.sheetNames?.slice(1) ?? []) {
    executeWorkbookCommand(
      session,
      createAddSheetCommand(session.workbook, { name: extraName, idFactory }),
      "sheets.add",
    );
  }
  if (options?.dashboard) {
    getActiveSheet(session.workbook).dashboard = emptyDashboard();
  }

  let revision = 1;
  const replaceDocument = vi.fn(async (nextWorkbook) => {
    session.workbook = nextWorkbook;
    revision += 1;
  });
  const persistence = {
    loading: ref(false),
    error: ref<string>(),
    replaceDocument,
  };
  const download = vi.fn();
  const executeCommand = vi.fn((command, operation) => {
    const changed = executeWorkbookCommand(session, command, operation);
    if (changed) revision += 1;
    return changed;
  });

  const actions = scope.run(() =>
    useWorkbookCsvActions({
      persistence,
      getWorkbook: () => session.workbook,
      getRevision: () => revision,
      executeCommand,
      flushPendingEdits: options?.flushPendingEdits ?? (() => true),
      hasPendingEdits: options?.hasPendingEdits ?? (() => false),
      locale: options?.locale ? () => options.locale! : undefined,
      idFactory,
      isBlocked: options?.isBlocked,
      download,
    }),
  );
  if (!actions) throw new Error("Could not create CSV actions.");

  return {
    actions,
    session,
    persistence,
    replaceDocument,
    executeCommand,
    download,
    scope,
    getRevision: () => revision,
    setRevision: (next: number) => {
      revision = next;
    },
  };
}

describe("useWorkbookCsvActions", () => {
  test("rejects oversized files before reading bytes", async () => {
    const fixture = mountCsvActions();
    const arrayBuffer = vi.fn();
    await fixture.actions.openImportFile({
      name: "huge.csv",
      size: MAX_CSV_FILE_BYTES + 1,
      arrayBuffer,
    });
    expect(arrayBuffer).not.toHaveBeenCalled();
    expect(fixture.actions.importPreview.value).toBeUndefined();
    expect(fixture.actions.feedback.value).toEqual({
      key: "csv.feedback.tooLarge",
      error: true,
    });
    fixture.scope.stop();
  });

  test("opens preview, updates options synchronously, and imports into a new undoable sheet", async () => {
    const fixture = mountCsvActions({ sheetNames: ["Sheet1", "sales"] });
    const gbkBytes = new Uint8Array([
      0xd0,
      0xd5,
      0xc3,
      0xfb,
      0x2c,
      0x30,
      0x30,
      0x37,
      0x0a, // 姓名,007
      0xd5,
      0xc5,
      0xc8,
      0xfd,
      0x3b,
      0x34,
      0x32, // 张三;42
    ]);
    await fixture.actions.openImportFile(createTestFile(gbkBytes, "sales.csv"));

    expect(fixture.actions.importPreview.value).toMatchObject({
      filename: "sales.csv",
      encoding: "auto",
      delimiter: ",",
      target: "new-sheet",
      preserveLeadingZeros: true,
      totalRows: 2,
      totalColumns: 2,
    });

    fixture.actions.updateImportOptions({
      encoding: "gbk",
      delimiter: ";",
      preserveLeadingZeros: true,
    });
    expect(fixture.actions.importPreview.value?.delimiter).toBe(";");
    expect(fixture.actions.importPreview.value?.encoding).toBe("gbk");
    expect(fixture.actions.importPreview.value?.rows).toEqual([["姓名,007"], ["张三", "42"]]);

    fixture.actions.updateImportOptions({ delimiter: "," });
    await fixture.actions.confirmImport();

    expect(fixture.actions.importPreview.value).toBeUndefined();
    expect(fixture.actions.feedback.value).toEqual({
      key: "csv.feedback.imported",
      error: false,
    });
    expect(fixture.executeCommand).toHaveBeenCalledOnce();

    const sheets = getWorkbookSheets(fixture.session.workbook);
    expect(sheets.map((sheet) => sheet.name)).toEqual(["Sheet1", "sales", "sales (2)"]);
    const imported = sheets[2]!;
    expect(fixture.session.workbook.activeSheetId).toBe(imported.id);
    expect(getCellContent(imported, { row: 0, column: 1 })).toEqual({
      kind: "literal",
      value: "007",
    });

    // Single undo step removes the entire imported sheet; single redo restores it.
    expect(undoWorkbookCommand(fixture.session)).toBe(true);
    expect(getWorkbookSheets(fixture.session.workbook).map((s) => s.name)).toEqual([
      "Sheet1",
      "sales",
    ]);
    expect(redoWorkbookCommand(fixture.session)).toBe(true);
    expect(getWorkbookSheets(fixture.session.workbook).map((s) => s.name)).toEqual([
      "Sheet1",
      "sales",
      "sales (2)",
    ]);
    fixture.scope.stop();
  });

  test("sanitizes invalid characters and enforces 31-character limit during unique sheet naming", async () => {
    const longBase = "a".repeat(31);
    const fixture = mountCsvActions({ sheetNames: ["Sheet1", longBase] });
    await fixture.actions.openImportFile(
      createTestFile("x\n1", "bad[name]:*?\\/chars_1234567890.tsv"),
    );
    expect(fixture.actions.importPreview.value?.delimiter).toBe("\t");
    await fixture.actions.confirmImport();
    const lastSheet = getWorkbookSheets(fixture.session.workbook).at(-1)!;
    expect(lastSheet.name).toBe("bad_name______chars_1234567890");
    expect(lastSheet.name.length).toBeLessThanOrEqual(31);

    await fixture.actions.openImportFile(createTestFile("y\n2", `${longBase}.csv`));
    await fixture.actions.confirmImport();
    const dedupedSheet = getWorkbookSheets(fixture.session.workbook).at(-1)!;
    expect(dedupedSheet.name.length).toBeLessThanOrEqual(31);
    expect(dedupedSheet.name.endsWith(" (2)")).toBe(true);
    fixture.scope.stop();
  });

  test("defaults to replace-workbook when structure is protected and blocks new-sheet confirm", async () => {
    const fixture = mountCsvActions({ structureProtected: true });
    await fixture.actions.openImportFile(createTestFile("col\nval", "report.csv"));

    expect(fixture.actions.importPreview.value?.target).toBe("replace-workbook");

    fixture.actions.updateImportOptions({ target: "new-sheet" });
    await fixture.actions.confirmImport();
    expect(fixture.actions.feedback.value).toEqual({
      key: "csv.feedback.structureProtected",
      error: true,
    });
    expect(fixture.executeCommand).not.toHaveBeenCalled();
    expect(fixture.replaceDocument).not.toHaveBeenCalled();
    fixture.scope.stop();
  });

  test("replaces workbook when target is replace-workbook and surfaces unsaved warning if persistence fails", async () => {
    const fixture = mountCsvActions();
    await fixture.actions.openImportFile(createTestFile("a,b\n1,2", "budget.csv"));
    fixture.actions.updateImportOptions({ target: "replace-workbook" });
    await fixture.actions.confirmImport();

    expect(fixture.replaceDocument).toHaveBeenCalledOnce();
    expect(getWorkbookSheets(fixture.session.workbook)).toHaveLength(1);
    expect(getWorkbookSheets(fixture.session.workbook)[0]!.name).toBe("budget");
    expect(getCellValue(getActiveSheet(fixture.session.workbook), { row: 1, column: 0 })).toBe(1);
    expect(fixture.actions.feedback.value).toEqual({
      key: "csv.feedback.imported",
      error: false,
    });

    fixture.replaceDocument.mockImplementationOnce(async (nextWorkbook) => {
      fixture.session.workbook = nextWorkbook;
      fixture.persistence.error.value = "quota";
      fixture.setRevision(fixture.getRevision() + 1);
    });
    await fixture.actions.openImportFile(createTestFile("c,d\n3,4", "budget2.csv"));
    fixture.actions.updateImportOptions({ target: "replace-workbook" });
    await fixture.actions.confirmImport();
    expect(fixture.actions.feedback.value).toEqual({
      key: "csv.feedback.importedUnsaved",
      error: true,
    });
    fixture.scope.stop();
  });

  test("reports a concurrent local save separately from a CSV file error", async () => {
    const fixture = mountCsvActions();
    const prior = fixture.session.workbook;
    await fixture.actions.openImportFile(createTestFile("a,b\n1,2", "budget.csv"));
    fixture.actions.updateImportOptions({ target: "replace-workbook" });
    fixture.replaceDocument.mockRejectedValueOnce(new WorkbookStoreError("conflict"));
    await fixture.actions.confirmImport();
    expect(fixture.actions.feedback.value).toEqual({ key: "persistence.conflict", error: true });
    expect(fixture.session.workbook).toBe(prior);
    fixture.scope.stop();
  });

  test("rejects stale imports when workbook revision changes before confirm", async () => {
    const fixture = mountCsvActions();
    const before = serializeWorkbook(fixture.session.workbook);
    await fixture.actions.openImportFile(createTestFile("a\n1", "stale.csv"));
    fixture.setRevision(fixture.getRevision() + 1);
    await fixture.actions.confirmImport();

    expect(fixture.actions.feedback.value).toEqual({
      key: "csv.feedback.stale",
      error: true,
    });
    expect(fixture.actions.importPreview.value).toBeUndefined();
    expect(serializeWorkbook(fixture.session.workbook)).toEqual(before);
    fixture.scope.stop();
  });

  test("bounds preview matrix and reports truncation counts", async () => {
    const fixture = mountCsvActions();
    const rowCount = MAX_CSV_PREVIEW_ROWS + 5;
    const colCount = MAX_CSV_PREVIEW_COLUMNS + 3;
    const csv = Array.from({ length: rowCount }, (_, r) =>
      Array.from({ length: colCount }, (_, c) => `r${r}c${c}`).join(","),
    ).join("\n");

    await fixture.actions.openImportFile(createTestFile(csv, "wide.csv"));
    expect(fixture.actions.importPreview.value).toMatchObject({
      totalRows: rowCount,
      totalColumns: colCount,
      shownRows: MAX_CSV_PREVIEW_ROWS,
      shownColumns: MAX_CSV_PREVIEW_COLUMNS,
      truncated: true,
    });
    expect(fixture.actions.importPreview.value?.rows).toHaveLength(MAX_CSV_PREVIEW_ROWS);
    expect(fixture.actions.importPreview.value?.rows[0]).toHaveLength(MAX_CSV_PREVIEW_COLUMNS);
    fixture.scope.stop();
  });

  test("exports active sheet as CSV and TSV with UTF-8 BOM, formatted values, and CRLF", async () => {
    const fixture = mountCsvActions({ sheetNames: ["Q1/Sales"], locale: "en-US" });
    const sheet = getActiveSheet(fixture.session.workbook);
    setCellContent(sheet, { row: 0, column: 0 }, { kind: "literal", value: "Item" });
    setCellContent(sheet, { row: 0, column: 1 }, { kind: "literal", value: "Price" });
    setCellContent(sheet, { row: 1, column: 0 }, { kind: "literal", value: "Widget, Pro" });
    setCellContent(sheet, { row: 1, column: 1 }, { kind: "literal", value: 1234.5 });
    setCellStyle(
      sheet,
      { row: 1, column: 1 },
      {
        numberFormat: { kind: "number", fractionDigits: 2, useGrouping: true },
      },
    );

    await fixture.actions.exportCsv("csv");
    expect(fixture.download).toHaveBeenCalledTimes(1);
    const [csvBytes, csvFilename, csvMime] = fixture.download.mock.calls[0]!;
    expect(csvFilename).toBe("Q1_Sales.csv");
    expect(csvMime).toBe("text/csv;charset=utf-8");
    expect(Array.from((csvBytes as Uint8Array).slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
    expect(new TextDecoder("utf-8").decode(csvBytes)).toBe(
      'Item,Price\r\n"Widget, Pro","1,234.50"',
    );
    expect(fixture.actions.feedback.value).toEqual({
      key: "csv.feedback.exported",
      error: false,
    });

    await fixture.actions.exportCsv("tsv");
    expect(fixture.download).toHaveBeenCalledTimes(2);
    const [tsvBytes, tsvFilename, tsvMime] = fixture.download.mock.calls[1]!;
    expect(tsvFilename).toBe("Q1_Sales.tsv");
    expect(tsvMime).toBe("text/tab-separated-values;charset=utf-8");
    expect(new TextDecoder("utf-8").decode(tsvBytes)).toBe("Item\tPrice\r\nWidget, Pro\t1,234.50");
    expect(fixture.actions.feedback.value).toEqual({
      key: "csv.feedback.exportedTsv",
      error: false,
    });
    fixture.scope.stop();
  });

  test("blocks exporting dashboard sheets and handles cancellation while reading", async () => {
    const dashboardFixture = mountCsvActions({ dashboard: true });
    await dashboardFixture.actions.exportCsv("csv");
    expect(dashboardFixture.download).not.toHaveBeenCalled();
    expect(dashboardFixture.actions.feedback.value).toEqual({
      key: "csv.feedback.dashboardUnsupported",
      error: true,
    });
    dashboardFixture.scope.stop();

    let resolveBytes: (buffer: ArrayBuffer) => void = () => undefined;
    const cancelledFixture = mountCsvActions();
    const pending = cancelledFixture.actions.openImportFile({
      name: "slow.csv",
      size: 5,
      arrayBuffer: () =>
        new Promise<ArrayBuffer>((resolve) => {
          resolveBytes = resolve;
        }),
    });
    cancelledFixture.actions.cancelImport();
    resolveBytes(new TextEncoder().encode("a,b\n1,2").buffer);
    await pending;
    expect(cancelledFixture.actions.busy.value).toBe(false);
    expect(cancelledFixture.actions.importPreview.value).toBeUndefined();
    cancelledFixture.scope.stop();
  });
});
