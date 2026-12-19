import { onScopeDispose, readonly, ref, shallowRef } from "vue";
import type {
  AddSheetCommand,
  WorkbookCommand,
  WorkbookOperation,
} from "@sheetcraft/core/commands";
import {
  buildSheetFromDelimitedRows,
  createWorkbookFromDelimitedRows,
  decodeDelimitedBytes,
  detectDelimiter,
  encodeDelimitedBytes,
  parseDelimitedText,
  serializeSheetToDelimitedText,
  type DelimitedDelimiter,
  type DelimitedEncoding,
  type ResolvedDelimitedEncoding,
} from "@sheetcraft/core/delimited-text";
import type { IdFactory } from "@sheetcraft/core/runtime";
import { serializeSheet } from "@sheetcraft/core/serialization";
import { getActiveSheet, getWorkbookSheets, type Workbook } from "@sheetcraft/core/workbook";
import { downloadBlob } from "../../shared/files/download";
import { createBrowserIdFactory } from "../../shared/runtime/browser-id-factory";
import type { useWorkbookPersistence } from "../workbook-persistence/useWorkbookPersistence";
import { isWorkbookStoreConflict } from "../workbook-persistence/workbookStore";

export const MAX_CSV_FILE_BYTES = 20 * 1024 * 1024;
export const MAX_CSV_PREVIEW_ROWS = 50;
export const MAX_CSV_PREVIEW_COLUMNS = 20;

const MAX_SHEET_NAME_LENGTH = 31;

export type CsvImportTarget = "new-sheet" | "replace-workbook";
export type CsvExportFormat = "csv" | "tsv";

export type CsvFeedbackKey =
  | "persistence.conflict"
  | "csv.feedback.imported"
  | "csv.feedback.importedUnsaved"
  | "csv.feedback.exported"
  | "csv.feedback.exportedTsv"
  | "csv.feedback.tooLarge"
  | "csv.feedback.stale"
  | "csv.feedback.structureProtected"
  | "csv.feedback.dashboardUnsupported"
  | "csv.feedback.failed";

export type CsvFeedback = { key: CsvFeedbackKey; error: boolean };

export type CsvImportOptionsPatch = Partial<{
  encoding: DelimitedEncoding;
  delimiter: DelimitedDelimiter;
  target: CsvImportTarget;
  preserveLeadingZeros: boolean;
}>;

export type CsvImportPreview = Readonly<{
  filename: string;
  encoding: DelimitedEncoding;
  detectedEncoding: ResolvedDelimitedEncoding;
  delimiter: DelimitedDelimiter;
  target: CsvImportTarget;
  preserveLeadingZeros: boolean;
  rows: readonly (readonly string[])[];
  totalRows: number;
  totalColumns: number;
  shownRows: number;
  shownColumns: number;
  truncated: boolean;
}>;

type CsvPersistencePort = Pick<
  ReturnType<typeof useWorkbookPersistence>,
  "loading" | "replaceDocument"
> & {
  error?: { readonly value: string | undefined };
};

type PendingCsvImport = {
  filename: string;
  bytes: Uint8Array;
  encoding: DelimitedEncoding;
  detectedEncoding: ResolvedDelimitedEncoding;
  delimiter: DelimitedDelimiter;
  target: CsvImportTarget;
  preserveLeadingZeros: boolean;
  decodedText: string;
  rows: string[][];
  workbookAtStart: Workbook;
  revisionAtStart: number;
};

function replaceControlChars(input: string): string {
  let output = "";
  for (const ch of input) {
    output += ch.charCodeAt(0) < 32 ? "_" : ch;
  }
  return output;
}

function sanitizeBaseSheetName(filename: string): string {
  const withoutExtension = filename.replace(/\.(?:csv|tsv|txt)$/iu, "");
  // Excel forbids `[]:*?/\` and control characters in worksheet tab names.
  const sanitized = replaceControlChars(withoutExtension)
    .replace(/[[\]:*?/\\]/gu, "_")
    .trim()
    .slice(0, MAX_SHEET_NAME_LENGTH)
    .trim();
  return sanitized || "Sheet1";
}

function resolveUniqueSheetName(workbook: Workbook, filename: string): string {
  const base = sanitizeBaseSheetName(filename);
  const existingNames = new Set(
    getWorkbookSheets(workbook).map((sheet) => sheet.name.toLowerCase()),
  );
  if (!existingNames.has(base.toLowerCase())) {
    return base;
  }
  let suffix = 2;
  while (true) {
    const suffixText = ` (${suffix})`;
    const stem = base.slice(0, MAX_SHEET_NAME_LENGTH - suffixText.length).trimEnd();
    const candidate = `${stem}${suffixText}`;
    if (!existingNames.has(candidate.toLowerCase())) {
      return candidate;
    }
    suffix += 1;
  }
}

function sanitizeExportFilenameStem(sheetName: string): string {
  const sanitized = replaceControlChars(sheetName)
    .replace(/[<>:"/\\|?*]/gu, "_")
    .replace(/^\.+|\.+$/gu, "")
    .trim();
  return sanitized || "sheet";
}

function nextUniqueSheetId(workbook: Workbook, idFactory: IdFactory): string {
  let id = idFactory("sheet");
  while (workbook.sheets.has(id)) {
    id = idFactory("sheet");
  }
  return id;
}

function buildImportPreview(pending: PendingCsvImport): CsvImportPreview {
  const totalRows = pending.rows.length;
  let totalColumns = 0;
  for (const row of pending.rows) {
    if (row.length > totalColumns) totalColumns = row.length;
  }
  const shownRows = Math.min(totalRows, MAX_CSV_PREVIEW_ROWS);
  const shownColumns = Math.min(totalColumns, MAX_CSV_PREVIEW_COLUMNS);
  const rows =
    shownRows > 0 && shownColumns > 0
      ? pending.rows.slice(0, shownRows).map((row) => row.slice(0, shownColumns))
      : [];
  return {
    filename: pending.filename,
    encoding: pending.encoding,
    detectedEncoding: pending.detectedEncoding,
    delimiter: pending.delimiter,
    target: pending.target,
    preserveLeadingZeros: pending.preserveLeadingZeros,
    rows,
    totalRows,
    totalColumns,
    shownRows,
    shownColumns,
    truncated: shownRows < totalRows || shownColumns < totalColumns,
  };
}

function downloadDelimited(bytes: Uint8Array, filename: string, mimeType: string): void {
  downloadBlob(new Blob([new Uint8Array(bytes)], { type: mimeType }), filename);
}

export function useWorkbookCsvActions(options: {
  persistence: CsvPersistencePort;
  getWorkbook: () => Workbook;
  getRevision: () => number;
  executeCommand: (command: WorkbookCommand, operation?: WorkbookOperation) => boolean;
  flushPendingEdits: () => boolean;
  hasPendingEdits: () => boolean;
  locale?: () => string;
  idFactory?: IdFactory;
  isBlocked?: () => boolean;
  download?: (bytes: Uint8Array, filename: string, mimeType: string) => void | Promise<void>;
}) {
  const busy = ref(false);
  const importPreview = shallowRef<CsvImportPreview>();
  const feedback = ref<CsvFeedback>();
  const idFactory = options.idFactory ?? createBrowserIdFactory();
  const download = options.download ?? downloadDelimited;

  let pendingImport: PendingCsvImport | undefined;
  let activeReadId = 0;
  let disposed = false;

  function isBlocked(): boolean {
    return Boolean(
      options.isBlocked?.() ||
      options.persistence.loading.value ||
      busy.value ||
      importPreview.value !== undefined,
    );
  }

  function clearPending(): void {
    pendingImport = undefined;
    importPreview.value = undefined;
  }

  function canApplyImport(pending: PendingCsvImport): boolean {
    return (
      !disposed &&
      !options.isBlocked?.() &&
      !options.persistence.loading.value &&
      options.getWorkbook() === pending.workbookAtStart &&
      options.getRevision() === pending.revisionAtStart &&
      !options.hasPendingEdits()
    );
  }

  async function openImportFile(file: Pick<File, "name" | "size" | "arrayBuffer">): Promise<void> {
    if (isBlocked()) return;
    feedback.value = undefined;
    if (!options.flushPendingEdits()) return;
    if (file.size > MAX_CSV_FILE_BYTES) {
      feedback.value = { key: "csv.feedback.tooLarge", error: true };
      return;
    }

    const workbookAtStart = options.getWorkbook();
    const revisionAtStart = options.getRevision();
    const readId = ++activeReadId;
    busy.value = true;

    try {
      const buffer = await file.arrayBuffer();
      if (disposed || readId !== activeReadId) return;
      if (
        options.isBlocked?.() ||
        options.persistence.loading.value ||
        options.getWorkbook() !== workbookAtStart ||
        options.getRevision() !== revisionAtStart ||
        options.hasPendingEdits()
      ) {
        feedback.value = { key: "csv.feedback.stale", error: true };
        return;
      }

      const bytes = new Uint8Array(buffer);
      const decoded = decodeDelimitedBytes(bytes, "auto");
      const delimiter = detectDelimiter(decoded.text, file.name);
      const rows = parseDelimitedText(decoded.text, { delimiter });
      const target: CsvImportTarget = workbookAtStart.structureProtected
        ? "replace-workbook"
        : "new-sheet";

      pendingImport = {
        filename: file.name,
        bytes,
        encoding: "auto",
        detectedEncoding: decoded.encoding,
        delimiter,
        target,
        preserveLeadingZeros: true,
        decodedText: decoded.text,
        rows,
        workbookAtStart,
        revisionAtStart,
      };
      importPreview.value = buildImportPreview(pendingImport);
    } catch {
      if (!disposed && readId === activeReadId) {
        feedback.value = { key: "csv.feedback.failed", error: true };
      }
    } finally {
      busy.value = false;
    }
  }

  function updateImportOptions(patch: CsvImportOptionsPatch): void {
    const pending = pendingImport;
    if (!pending || busy.value || disposed) return;

    const nextEncoding = patch.encoding ?? pending.encoding;
    const nextDelimiter = patch.delimiter ?? pending.delimiter;
    const nextTarget = patch.target ?? pending.target;
    const nextPreserveLeadingZeros = patch.preserveLeadingZeros ?? pending.preserveLeadingZeros;

    const encodingChanged = nextEncoding !== pending.encoding;
    const delimiterChanged = nextDelimiter !== pending.delimiter;

    try {
      let decodedText = pending.decodedText;
      let detectedEncoding = pending.detectedEncoding;
      if (encodingChanged) {
        const decoded = decodeDelimitedBytes(pending.bytes, nextEncoding);
        decodedText = decoded.text;
        detectedEncoding = decoded.encoding;
      }

      const rows =
        encodingChanged || delimiterChanged
          ? parseDelimitedText(decodedText, { delimiter: nextDelimiter })
          : pending.rows;

      const updated: PendingCsvImport = {
        ...pending,
        encoding: nextEncoding,
        detectedEncoding,
        delimiter: nextDelimiter,
        target: nextTarget,
        preserveLeadingZeros: nextPreserveLeadingZeros,
        decodedText,
        rows,
      };
      pendingImport = updated;
      importPreview.value = buildImportPreview(updated);
    } catch {
      clearPending();
      feedback.value = { key: "csv.feedback.failed", error: true };
    }
  }

  async function confirmImport(): Promise<void> {
    const pending = pendingImport;
    if (!pending || busy.value || disposed) return;

    if (!canApplyImport(pending)) {
      clearPending();
      feedback.value = { key: "csv.feedback.stale", error: true };
      return;
    }

    const workbook = options.getWorkbook();
    if (pending.target === "new-sheet" && workbook.structureProtected) {
      clearPending();
      feedback.value = { key: "csv.feedback.structureProtected", error: true };
      return;
    }

    busy.value = true;
    try {
      if (pending.target === "new-sheet") {
        const sheetName = resolveUniqueSheetName(workbook, pending.filename);
        const sheetId = nextUniqueSheetId(workbook, idFactory);
        const sheet = buildSheetFromDelimitedRows(pending.rows, {
          sheetName,
          sheetId,
          preserveLeadingZeros: pending.preserveLeadingZeros,
        });
        const command: AddSheetCommand = {
          type: "addSheet",
          sheet: serializeSheet(sheet),
          index: workbook.sheets.size,
          activeSheetId: sheet.id,
        };
        const applied = options.executeCommand(command, "sheets.add");
        if (!disposed) {
          feedback.value = applied
            ? { key: "csv.feedback.imported", error: false }
            : {
                key: options.getWorkbook().structureProtected
                  ? "csv.feedback.structureProtected"
                  : "csv.feedback.failed",
                error: true,
              };
        }
      } else {
        const sheetName = sanitizeBaseSheetName(pending.filename);
        const nextWorkbook = createWorkbookFromDelimitedRows(pending.rows, {
          sheetName,
          sheetId: idFactory("sheet"),
          workbookId: idFactory("workbook"),
          preserveLeadingZeros: pending.preserveLeadingZeros,
        });
        await options.persistence.replaceDocument(nextWorkbook);
        if (!disposed) {
          feedback.value = options.persistence.error?.value
            ? { key: "csv.feedback.importedUnsaved", error: true }
            : { key: "csv.feedback.imported", error: false };
        }
      }
    } catch (cause) {
      if (!disposed) {
        feedback.value = {
          key: isWorkbookStoreConflict(cause) ? "persistence.conflict" : "csv.feedback.failed",
          error: true,
        };
      }
    } finally {
      busy.value = false;
      clearPending();
    }
  }

  function cancelImport(): void {
    activeReadId += 1;
    if (!busy.value) {
      clearPending();
      dismissFeedback();
    }
  }

  async function exportCsv(format: CsvExportFormat = "csv"): Promise<void> {
    if (isBlocked()) return;
    feedback.value = undefined;
    if (!options.flushPendingEdits()) return;

    const workbook = options.getWorkbook();
    const activeSheet = getActiveSheet(workbook);
    if (activeSheet.dashboard) {
      feedback.value = { key: "csv.feedback.dashboardUnsupported", error: true };
      return;
    }

    const delimiter: DelimitedDelimiter = format === "tsv" ? "\t" : ",";
    const mimeType =
      format === "tsv" ? "text/tab-separated-values;charset=utf-8" : "text/csv;charset=utf-8";
    const filename = `${sanitizeExportFilenameStem(activeSheet.name)}.${format}`;

    busy.value = true;
    try {
      const text = serializeSheetToDelimitedText(workbook, activeSheet.id, {
        delimiter,
        valueMode: "formatted",
        lineEnding: "\r\n",
        ...(options.locale ? { locale: options.locale() } : {}),
      });
      const bytes = encodeDelimitedBytes(text, "utf-8-bom");
      await download(bytes, filename, mimeType);
      if (!disposed) {
        feedback.value = {
          key: format === "tsv" ? "csv.feedback.exportedTsv" : "csv.feedback.exported",
          error: false,
        };
      }
    } catch {
      if (!disposed) {
        feedback.value = { key: "csv.feedback.failed", error: true };
      }
    } finally {
      busy.value = false;
    }
  }

  function dismissFeedback(): void {
    if (busy.value || importPreview.value !== undefined) return;
    feedback.value = undefined;
  }

  onScopeDispose(() => {
    disposed = true;
    activeReadId += 1;
    clearPending();
  });

  return {
    busy: readonly(busy),
    importPreview: readonly(importPreview),
    feedback: readonly(feedback),
    openImportFile,
    updateImportOptions,
    confirmImport,
    cancelImport,
    exportCsv,
    dismissFeedback,
  };
}
