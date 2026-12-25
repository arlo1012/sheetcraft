import { onScopeDispose, readonly, ref, shallowRef } from "vue";
import {
  deserializeWorkbook,
  serializeWorkbook,
  type WorkbookSnapshot,
} from "@sheetcraft/core/serialization";
import { downloadBlob } from "../../shared/files/download";
import type { Workbook } from "@sheetcraft/core/workbook";
import type { ImageAsset, ImageAssetStore } from "../image-assets/imageAssetStore";
import { markImportedImagesReferenced } from "../image-assets/storeImageAssetBatch";
import {
  prepareImportedXlsxImages,
  stageImportedXlsxImages,
  XlsxImportImageError,
} from "./prepareImportedXlsxImages";
import type { useWorkbookPersistence } from "../workbook-persistence/useWorkbookPersistence";
import {
  isWorkbookStoreConflict,
  readWorkbookLocalMetadata,
  xlsxSourceWarnings,
  type WorkbookLocalMetadata,
} from "../workbook-persistence/workbookStore";
import { prepareXlsxImages, assertXlsxPictureGeometrySupport } from "./prepareXlsxImages";
import type { XlsxCompatibilityIssue, XlsxCompatibilityReport } from "./xlsxWorkerProtocol";
import {
  createWorkbookXlsxWorker,
  createXlsxWorkerRunner,
  XlsxWorkerAbortError,
  XlsxWorkerFailure,
  XlsxWorkerTimeoutError,
  type XlsxWorkerFactory,
} from "./workbookXlsxWorker";

export type XlsxFeedbackKey =
  | "persistence.conflict"
  | "xlsx.feedback.blocked"
  | "xlsx.feedback.tooLarge"
  | "xlsx.feedback.invalidImages"
  | "xlsx.feedback.imageExportBlocked"
  | "xlsx.feedback.imageStorageFailed"
  | "chart.elementExportBlocked"
  | "chart.sourceExportBlocked"
  | "chart.formatExportBlocked"
  | "chart.comboExportBlocked"
  | "chart.seriesFilterExportBlocked"
  | "xlsx.feedback.numericTableTotals"
  | "xlsx.feedback.shapeExportBlocked"
  | "xlsx.feedback.exported"
  | "xlsx.feedback.failed"
  | "xlsx.feedback.finishEditing"
  | "xlsx.feedback.imported"
  | "xlsx.feedback.importedUnsaved"
  | "xlsx.feedback.stale"
  | "xlsx.feedback.timeout"
  | "xlsx.feedback.unsupportedEncryption"
  | "xlsx.feedback.invalidEncryptedFile";

export type XlsxFeedback = { key: XlsxFeedbackKey; error: boolean; locations?: string };
export type XlsxConfirmation = "import" | "export";

class StaleImportError extends Error {}

type PendingImport = {
  workbook: Workbook;
  images: readonly ImageAsset[];
  workbookAtStart: Workbook;
  revisionAtStart: number;
  localMetadata?: WorkbookLocalMetadata;
};

const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_XLSX_FILE_BYTES = 25 * 1024 * 1024;
const CFB_MAGIC_HEADER = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1] as const;

function isCompoundFileBinary(buffer: ArrayBuffer): boolean {
  if (buffer.byteLength < CFB_MAGIC_HEADER.length) return false;
  const header = new Uint8Array(buffer, 0, CFB_MAGIC_HEADER.length);
  return CFB_MAGIC_HEADER.every((byte, index) => header[index] === byte);
}

function hasBlockingIssue(report: XlsxCompatibilityReport): boolean {
  return report.issues.some((issue) => issue.severity === "block");
}

function downloadXlsx(bytes: Uint8Array, filename: string): void {
  downloadBlob(
    new Blob([new Uint8Array(bytes)], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    }),
    filename,
  );
}

export function useWorkbookXlsxActions(options: {
  persistence: ReturnType<typeof useWorkbookPersistence>;
  getWorkbook: () => Workbook;
  getRevision: () => number;
  dashboardLabels?: () => { records: string; blank: string; noSource: string };
  flushPendingEdits: () => boolean;
  hasPendingEdits: () => boolean;
  assetStore?: ImageAssetStore;
  isBlocked?: () => boolean;
  workerFactory?: XlsxWorkerFactory;
  download?: (bytes: Uint8Array, filename: string) => void | Promise<void>;
  timeoutMs?: number;
}) {
  const busy = ref(false);
  const passwordRequired = ref(false);
  const passwordError = ref(false);
  let encryptedImport: { bytes: ArrayBuffer; workbook: Workbook; revision: number } | undefined;
  const confirmation = ref<XlsxConfirmation>();
  const feedback = ref<XlsxFeedback>();
  const report = shallowRef<XlsxCompatibilityReport>();
  const pendingExport = shallowRef<{ bytes: Uint8Array; filename: string }>();
  const pendingImport = shallowRef<PendingImport>();
  const workerFactory = options.workerFactory ?? createWorkbookXlsxWorker;
  const workerRunner = createXlsxWorkerRunner(workerFactory);
  const download = options.download ?? downloadXlsx;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  let requestNumber = 0;
  let disposed = false;
  let abortController: AbortController | undefined;

  function isBlocked(): boolean {
    return Boolean(
      options.isBlocked?.() ||
      options.persistence.loading.value ||
      busy.value ||
      confirmation.value ||
      passwordRequired.value,
    );
  }

  function clearPending(): void {
    confirmation.value = undefined;
    pendingImport.value = undefined;
    pendingExport.value = undefined;
    passwordRequired.value = false;
    passwordError.value = false;
    encryptedImport = undefined;
  }

  function assertCurrentImport(
    pending: PendingImport,
    phase: "ready" | "replacing" = "ready",
  ): void {
    if (disposed) throw new XlsxWorkerAbortError();
    // While preparing images, this replacement owns the persistence loading flag.
    if (
      (phase === "ready" && options.persistence.loading.value) ||
      options.isBlocked?.() ||
      options.getWorkbook() !== pending.workbookAtStart ||
      options.getRevision() !== pending.revisionAtStart ||
      options.hasPendingEdits()
    )
      throw new StaleImportError();
  }

  function prepare(): boolean {
    if (isBlocked()) return false;
    feedback.value = undefined;
    report.value = undefined;
    if (options.flushPendingEdits()) return true;
    feedback.value = { key: "xlsx.feedback.finishEditing", error: true };
    return false;
  }

  function setNumericTotalsFailure(report?: XlsxCompatibilityReport): boolean {
    const totals = report?.issues.find(
      (issue) => issue.code === "table-totals-numeric-constant" && issue.severity === "block",
    );
    if (totals) {
      feedback.value = {
        key: "xlsx.feedback.numericTableTotals",
        error: true,
        locations: totals.locations.join("; "),
      };
      return true;
    }
    return false;
  }

  function setChartComboFailure(report?: XlsxCompatibilityReport): boolean {
    const locations = report?.issues.flatMap((issue) =>
      issue.code === "feature-omitted" && issue.severity === "block"
        ? issue.locations.filter((location) => location.endsWith(".chart.type"))
        : [],
    );
    if (!locations?.length) return false;
    feedback.value = {
      key: "chart.comboExportBlocked",
      error: true,
      locations: locations.join("; "),
    };
    return true;
  }
  function setChartSeriesFilterFailure(report?: XlsxCompatibilityReport): boolean {
    const locations = report?.issues.flatMap((issue) =>
      issue.code === "feature-omitted" && issue.severity === "block"
        ? issue.locations.filter((location) => location.endsWith(".chart.seriesFilter"))
        : [],
    );
    if (!locations?.length) return false;
    feedback.value = {
      key: "chart.seriesFilterExportBlocked",
      error: true,
      locations: locations.join("; "),
    };
    return true;
  }
  function setChartFormatFailure(report?: XlsxCompatibilityReport): boolean {
    const locations = report?.issues.flatMap((issue) =>
      issue.code === "feature-omitted" && issue.severity === "block"
        ? issue.locations.filter((location) =>
            [
              ".chart.format",
              ".chart.presentation",
              ".chart.stacked",
              ".chart.rectangleSeries",
            ].some((suffix) => location.endsWith(suffix) || location.includes(`${suffix}.`)),
          )
        : [],
    );
    if (!locations?.length) return false;
    feedback.value = {
      key: "chart.formatExportBlocked",
      error: true,
      locations: locations.join("; "),
    };
    return true;
  }
  function setChartSourceFailure(report?: XlsxCompatibilityReport): boolean {
    const locations = report?.issues.flatMap((issue) =>
      issue.code === "feature-omitted" && issue.severity === "block"
        ? issue.locations.filter((location) => location.endsWith(".chart.source"))
        : [],
    );
    if (!locations?.length) return false;
    feedback.value = {
      key: "chart.sourceExportBlocked",
      error: true,
      locations: locations.join("; "),
    };
    return true;
  }

  function setChartElementFailure(report?: XlsxCompatibilityReport): boolean {
    const locations = report?.issues.flatMap((issue) =>
      issue.code === "feature-omitted" && issue.severity === "block"
        ? issue.locations.filter((location) => /\.chart\.elements(?:\.[^.]+)?$/u.test(location))
        : [],
    );
    if (!locations?.length) return false;
    feedback.value = {
      key: "chart.elementExportBlocked",
      error: true,
      locations: locations.join("; "),
    };
    return true;
  }

  function setShapeExportFailure(report?: XlsxCompatibilityReport): boolean {
    const locations = report?.issues.flatMap((issue) =>
      issue.code === "feature-omitted" && issue.severity === "block"
        ? issue.locations.filter(
            (location) =>
              location.endsWith(".shapeFrame") ||
              location.endsWith(".hidden") ||
              location.endsWith(".shapeFlip"),
          )
        : [],
    );
    if (!locations?.length) return false;
    feedback.value = {
      key: "xlsx.feedback.shapeExportBlocked",
      error: true,
      locations: locations.join("; "),
    };
    return true;
  }

  function setFailure(error: unknown): void {
    if (error instanceof XlsxWorkerAbortError || disposed) return;
    report.value =
      error instanceof XlsxWorkerFailure && error.report && hasBlockingIssue(error.report)
        ? error.report
        : undefined;
    if (error instanceof StaleImportError) {
      feedback.value = { key: "xlsx.feedback.stale", error: true };
      return;
    }
    if (isWorkbookStoreConflict(error)) {
      feedback.value = { key: "persistence.conflict", error: true };
      return;
    }
    if (
      report.value?.issues.some(
        (issue) => issue.code === "image-omitted" && issue.severity === "block",
      )
    ) {
      feedback.value = { key: "xlsx.feedback.imageExportBlocked", error: true };
      return;
    }
    if (error instanceof XlsxImportImageError) {
      feedback.value = {
        key:
          error.code === "storage"
            ? "xlsx.feedback.imageStorageFailed"
            : "xlsx.feedback.invalidImages",
        error: true,
      };
      return;
    }
    if (
      error instanceof XlsxWorkerFailure &&
      (setNumericTotalsFailure(error.report) ||
        setChartComboFailure(error.report) ||
        setChartSeriesFilterFailure(error.report) ||
        setChartFormatFailure(error.report) ||
        setChartSourceFailure(error.report) ||
        setChartElementFailure(error.report) ||
        setShapeExportFailure(error.report))
    )
      return;
    if (error instanceof XlsxWorkerFailure && error.report && hasBlockingIssue(error.report)) {
      feedback.value = { key: "xlsx.feedback.blocked", error: true };
      return;
    }
    feedback.value = {
      key:
        error instanceof XlsxWorkerTimeoutError
          ? "xlsx.feedback.timeout"
          : error instanceof XlsxWorkerFailure && error.code === "unsupported-encryption"
            ? "xlsx.feedback.unsupportedEncryption"
            : error instanceof XlsxWorkerFailure && error.code === "invalid-encrypted-file"
              ? "xlsx.feedback.invalidEncryptedFile"
              : "xlsx.feedback.failed",
      error: true,
    };
  }

  function startOperation(): void {
    busy.value = true;
    feedback.value = undefined;
    report.value = undefined;
  }

  async function importXlsx(
    file: Pick<File, "arrayBuffer" | "size">,
    password?: string,
  ): Promise<void> {
    if (
      options.persistence.error?.value === "unsupported-picture-frame" ||
      options.persistence.error?.value === "unsupported-shape-frame"
    ) {
      report.value = undefined;
      feedback.value = { key: "xlsx.feedback.blocked", error: true };
      return;
    }
    if (password === undefined && !prepare()) return;
    const workbookAtStart = options.getWorkbook();
    const revisionAtStart = options.getRevision();
    const requestId = `xlsx-import-${++requestNumber}`;
    startOperation();
    const controller = new AbortController();
    abortController = controller;
    const startedAt = Date.now();
    let timedOut = false;
    const timeout = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    try {
      if (file.size > MAX_XLSX_FILE_BYTES) {
        feedback.value = { key: "xlsx.feedback.tooLarge", error: true };
        return;
      }
      const bytes = await file.arrayBuffer();
      if (controller.signal.aborted) throw new XlsxWorkerAbortError();
      const retainEncryptedSource = isCompoundFileBinary(bytes);
      encryptedImport = { bytes, workbook: workbookAtStart, revision: revisionAtStart };
      const response = await workerRunner.run(
        {
          id: requestId,
          type: "decode",
          bytes: retainEncryptedSource ? bytes.slice(0) : bytes,
          ...(password ? { password } : {}),
        },
        { timeoutMs: Math.max(1, timeoutMs - (Date.now() - startedAt)), signal: controller.signal },
      );
      if (disposed || response.type !== "decode") return;
      encryptedImport = undefined;
      passwordRequired.value = false;
      passwordError.value = false;
      report.value = response.report;
      if (hasBlockingIssue(response.report)) {
        feedback.value = { key: "xlsx.feedback.blocked", error: true };
        return;
      }
      const workbook = deserializeWorkbook(response.snapshot);
      const images = await prepareImportedXlsxImages(workbook, response.images, controller.signal);
      const sourceWarnings = Object.fromEntries(
        xlsxSourceWarnings.map(([key, code]) => [
          key,
          response.report.issues.find(
            (issue) => issue.severity === "warning" && issue.code === code,
          ),
        ]),
      );
      const pending = {
        workbook,
        images,
        workbookAtStart,
        revisionAtStart,
        localMetadata: readWorkbookLocalMetadata(sourceWarnings),
      } satisfies PendingImport;
      assertCurrentImport(pending);
      pendingImport.value = pending;
      confirmation.value = "import";
    } catch (error) {
      if (
        error instanceof XlsxWorkerFailure &&
        (error.code === "password-required" || error.code === "incorrect-password")
      ) {
        report.value = undefined;
        passwordRequired.value = true;
        passwordError.value = error.code === "incorrect-password";
      } else {
        encryptedImport = undefined;
        passwordRequired.value = false;
        if (timedOut) setFailure(new XlsxWorkerTimeoutError());
        else if (!controller.signal.aborted) setFailure(error);
        else report.value = undefined;
      }
    } finally {
      clearTimeout(timeout);
      abortController = undefined;
      busy.value = false;
    }
  }

  async function submitPassword(password: string): Promise<void> {
    const pending = encryptedImport;
    if (!pending || busy.value || !password) return;
    if (
      options.getWorkbook() !== pending.workbook ||
      options.getRevision() !== pending.revision ||
      options.hasPendingEdits() ||
      options.isBlocked?.()
    ) {
      clearPending();
      report.value = undefined;
      feedback.value = { key: "xlsx.feedback.stale", error: true };
      return;
    }
    await importXlsx(
      { size: pending.bytes.byteLength, arrayBuffer: async () => pending.bytes },
      password,
    );
  }

  async function exportXlsx(password?: string): Promise<void> {
    if (isBlocked()) return;
    try {
      assertXlsxPictureGeometrySupport(options.getWorkbook());
    } catch (error) {
      setFailure(error);
      return;
    }
    if (!prepare()) return;
    const workbook = options.getWorkbook();
    const snapshot: WorkbookSnapshot = serializeWorkbook(workbook);
    const origin = options.persistence.getLocalMetadata(workbook);
    const sourceWarnings = xlsxSourceWarnings.flatMap(([key, code]) => {
      const loss = origin?.[key];
      return loss ? [{ ...loss, code, severity: "warning" as const }] : [];
    });
    const requestId = `xlsx-export-${++requestNumber}`;
    const filename = `workbook${password ? "-encrypted" : ""}${sourceWarnings.length ? "-copy" : ""}.xlsx`;
    startOperation();
    const controller = new AbortController();
    abortController = controller;
    const startedAt = Date.now();
    let timedOut = false;
    const timeout = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    try {
      const images = [
        ...(await prepareXlsxImages(snapshot, options.assetStore, controller.signal, {
          skipGeometrySupportCheck: true,
        })),
      ];
      let excelSnapshot = snapshot;
      const dashboardWarnings: XlsxCompatibilityIssue[] = [];
      if (snapshot.sheets.some((sheet) => "dashboard" in sheet && !!sheet.dashboard)) {
        const { prepareDashboardXlsx } = await import("../dashboards/dashboard-xlsx");
        const result = await prepareDashboardXlsx(
          snapshot,
          options.dashboardLabels?.() ?? {
            records: "Record count",
            blank: "(blank)",
            noSource: "No data",
          },
          controller.signal,
        );
        excelSnapshot = result.snapshot;
        images.push(...result.images);
        if (result.omittedDashboards.length > 0) {
          dashboardWarnings.push({
            code: "feature-omitted",
            severity: "warning",
            count: result.omittedDashboards.length,
            locations: result.omittedDashboards.slice(0, 10),
          });
        }
      }
      if (controller.signal.aborted) throw new XlsxWorkerAbortError();
      const response = await workerRunner.run(
        {
          id: requestId,
          type: "encode",
          snapshot: excelSnapshot,
          images,
          filename,
          ...(password ? { password } : {}),
        },
        { timeoutMs: Math.max(1, timeoutMs - (Date.now() - startedAt)), signal: controller.signal },
      );
      clearTimeout(timeout);
      if (disposed || response.type !== "encode") return;
      const extraWarnings = [...dashboardWarnings, ...sourceWarnings];
      report.value = extraWarnings.length
        ? { issues: [...response.report.issues, ...extraWarnings] }
        : response.report;
      if (hasBlockingIssue(response.report)) {
        if (
          !setNumericTotalsFailure(response.report) &&
          !setChartComboFailure(response.report) &&
          !setChartSeriesFilterFailure(response.report) &&
          !setChartFormatFailure(response.report) &&
          !setChartSourceFailure(response.report) &&
          !setChartElementFailure(response.report) &&
          !setShapeExportFailure(response.report)
        )
          feedback.value = { key: "xlsx.feedback.blocked", error: true };
        return;
      }
      const bytes = new Uint8Array(response.bytes);
      if (report.value.issues.some((issue) => issue.severity === "warning")) {
        pendingExport.value = { bytes, filename };
        confirmation.value = "export";
        return;
      }
      await download(bytes, filename);
      if (!disposed) {
        report.value = undefined;
        feedback.value = { key: "xlsx.feedback.exported", error: false };
      }
    } catch (error) {
      if (timedOut) setFailure(new XlsxWorkerTimeoutError());
      else if (!controller.signal.aborted) setFailure(error);
      else report.value = undefined;
    } finally {
      clearTimeout(timeout);
      abortController = undefined;
      busy.value = false;
    }
  }

  async function confirm(): Promise<void> {
    if (
      options.persistence.error?.value === "unsupported-picture-frame" ||
      options.persistence.error?.value === "unsupported-shape-frame"
    ) {
      clearPending();
      report.value = undefined;
      feedback.value = { key: "xlsx.feedback.blocked", error: true };
      return;
    }
    if (busy.value) return;
    if (confirmation.value === "export" && pendingExport.value) {
      busy.value = true;
      const pending = pendingExport.value;
      try {
        await download(pending.bytes, pending.filename);
        if (!disposed) {
          report.value = undefined;
          feedback.value = { key: "xlsx.feedback.exported", error: false };
        }
      } catch (error) {
        if (error instanceof XlsxWorkerAbortError) report.value = undefined;
        else setFailure(error);
      } finally {
        busy.value = false;
        clearPending();
      }
      return;
    }
    const pending = pendingImport.value;
    if (!pending) return;
    busy.value = true;
    const controller = new AbortController();
    abortController = controller;
    try {
      assertCurrentImport(pending);
      await options.persistence.replaceDocument(pending.workbook, {
        localMetadata: pending.localMetadata,
        async prepare() {
          assertCurrentImport(pending, "replacing");
          await stageImportedXlsxImages(pending.images, options.assetStore, controller.signal);
          assertCurrentImport(pending, "replacing");
        },
      });
      if (!options.persistence.error?.value)
        await markImportedImagesReferenced(pending.images, options.assetStore);
      if (!disposed) {
        report.value = undefined;
        feedback.value = options.persistence.error?.value
          ? { key: "xlsx.feedback.importedUnsaved", error: true }
          : { key: "xlsx.feedback.imported", error: false };
      }
    } catch (error) {
      if (error instanceof XlsxWorkerAbortError) report.value = undefined;
      else setFailure(error);
    } finally {
      abortController = undefined;
      busy.value = false;
      clearPending();
    }
  }

  function cancel(): void {
    abortController?.abort();
    if (!busy.value) {
      clearPending();
      dismissFeedback();
    }
  }

  function dismissFeedback(): void {
    if (busy.value || confirmation.value) return;
    feedback.value = undefined;
    report.value = undefined;
  }

  onScopeDispose(() => {
    disposed = true;
    abortController?.abort();
    workerRunner.dispose();
    clearPending();
    report.value = undefined;
  });

  return {
    busy: readonly(busy),
    passwordRequired: readonly(passwordRequired),
    passwordError: readonly(passwordError),
    submitPassword,
    confirmation: readonly(confirmation),
    feedback: readonly(feedback),
    report: readonly(report),
    importXlsx,
    exportXlsx,
    confirm,
    cancel,
    dismissFeedback,
  };
}
