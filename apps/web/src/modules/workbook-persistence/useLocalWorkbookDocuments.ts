import { onScopeDispose, readonly, ref, shallowRef } from "vue";
import { deserializeWorkbook, serializeWorkbook } from "@sheetcraft/core/serialization";
import { applySheetDefaultsToWorkbook } from "../../shared/workbook/sheet-defaults";
import { createWorkbook, type Workbook } from "@sheetcraft/core/workbook";
import { createBrowserIdFactory } from "../../shared/runtime/browser-id-factory";
import type { ImageAssetStore } from "../image-assets/imageAssetStore";
import { readStoredImageSource } from "../image-assets/readEncodedImageSource";
import { collectWorkbookImageAssetIds } from "../image-assets/useImageAssetUrls";
import { assertWorkbookShapeSupport } from "../sheet-drawings/shape-document-support";
import { assertWorkbookPictureSupport } from "../sheet-images/picture-document-support";
import {
  createIndexedDbLocalWorkbookDirectory,
  LocalDirectoryError,
  type LocalDirectoryErrorCode,
  type LocalDocumentEntry,
  type LocalDocumentKind,
  type LocalDocumentVersion,
  type LocalDocumentWrite,
  type LocalWorkbookDirectory,
} from "./localWorkbookDirectory";
import type { useWorkbookPersistence } from "./useWorkbookPersistence";
import { downloadPendingImageReport } from "./workbookJsonTransfer";
import { WorkbookStoreError, type WorkbookLocalMetadata } from "./workbookStore";

export type DirectoryFailure =
  | LocalDirectoryErrorCode
  | "finish-editing"
  | "missing-image"
  | "invalid-image"
  | "recent-unavailable";
type PendingDirectoryAction =
  | { kind: "open"; entry: LocalDocumentEntry; version: LocalDocumentVersion }
  | { kind: "blank" }
  | { kind: "overwrite"; entry: LocalDocumentEntry };

class DirectoryActionError extends Error {
  constructor(readonly code: DirectoryFailure) {
    super(`Local document action: ${code}`);
  }
}

type Persistence = Pick<
  ReturnType<typeof useWorkbookPersistence>,
  "getLocalMetadata" | "inspectPendingImages" | "loading" | "replaceDocument"
>;

export function useLocalWorkbookDocuments(options: {
  persistence: Persistence;
  getWorkbook: () => Workbook;
  flushPendingEdits: () => boolean;
  assetStore?: ImageAssetStore;
  isBlocked?: () => boolean;
  directory?: LocalWorkbookDirectory;
}) {
  const directory = options.directory ?? createIndexedDbLocalWorkbookDirectory();
  const nextId = createBrowserIdFactory();
  const visible = ref(false);
  const busy = ref(false);
  const entries = shallowRef<LocalDocumentEntry[]>([]);
  const pending = shallowRef<PendingDirectoryAction>();
  const error = ref<DirectoryFailure>();
  const savedCopy = ref(false);
  let disposed = false;
  let diagnosticController: AbortController | undefined;

  function blocked(): boolean {
    return (
      disposed || busy.value || options.persistence.loading.value || options.isBlocked?.() === true
    );
  }

  async function run(operation: () => Promise<void>): Promise<void> {
    if (!visible.value || blocked()) return;
    busy.value = true;
    error.value = undefined;
    savedCopy.value = false;
    try {
      await operation();
    } catch (cause) {
      if (disposed) return;
      if (cause instanceof DirectoryActionError || cause instanceof LocalDirectoryError) {
        error.value = cause.code;
      } else if (cause instanceof WorkbookStoreError) {
        error.value = cause.code;
      } else {
        error.value = "unavailable";
      }
    } finally {
      busy.value = false;
    }
  }

  async function refreshEntries(): Promise<void> {
    const list = await directory.list();
    if (!disposed) entries.value = list;
  }

  async function open(): Promise<void> {
    if (blocked()) return;
    visible.value = true;
    await run(refreshEntries);
  }

  function close(): void {
    if (busy.value) return;
    visible.value = false;
    pending.value = undefined;
  }

  async function requireImages(
    workbook: Workbook,
    verified = new Set<string>(),
  ): Promise<Set<string>> {
    for (const id of collectWorkbookImageAssetIds(workbook)) {
      if (disposed) break;
      if (verified.has(id)) continue;
      const asset = await options.assetStore?.get(id);
      if (!asset) throw new DirectoryActionError("missing-image");
      try {
        await readStoredImageSource(id, asset, { verifyContentId: true });
      } catch {
        throw new DirectoryActionError("invalid-image");
      }
      verified.add(id);
    }
    return verified;
  }

  function requireEditsFlushed(): void {
    if (!options.flushPendingEdits()) throw new DirectoryActionError("finish-editing");
  }

  async function captureCopy(): Promise<LocalDocumentWrite> {
    requireEditsFlushed();
    const workbook = options.getWorkbook();
    assertWorkbookShapeSupport(workbook);
    assertWorkbookPictureSupport(workbook);
    const snapshot = serializeWorkbook(workbook);
    const localMetadata = options.persistence.getLocalMetadata(workbook);
    await requireImages(workbook);
    return { snapshot, ...(localMetadata && { localMetadata }) };
  }

  async function saveAs(name: string, kind: LocalDocumentKind): Promise<void> {
    await run(async () => {
      const copy = await captureCopy();
      if (disposed) return;
      await directory.create(name, kind, copy);
      savedCopy.value = true;
      await refreshEntries();
    });
  }

  function exportImageReport(): Promise<void> {
    return run(async () => {
      diagnosticController = new AbortController();
      try {
        const report = await options.persistence.inspectPendingImages(
          directory,
          diagnosticController.signal,
        );
        if (!disposed) downloadPendingImageReport(report);
      } finally {
        diagnosticController = undefined;
      }
    });
  }

  function requestOpen(entry: LocalDocumentEntry, version: LocalDocumentVersion = entry): void {
    if (!blocked() && visible.value) pending.value = { kind: "open", entry, version };
  }

  function requestBlank(): void {
    if (!blocked() && visible.value) pending.value = { kind: "blank" };
  }

  function requestOverwrite(entry: LocalDocumentEntry): void {
    if (!blocked() && visible.value && entry.kind === "document")
      pending.value = { kind: "overwrite", entry };
  }

  function cancelConfirmation(): void {
    if (!busy.value) pending.value = undefined;
  }

  async function replaceWorkingCopy(
    workbook: Workbook,
    startingWorkbook: Workbook,
    verified?: Set<string>,
    localMetadata?: WorkbookLocalMetadata,
  ): Promise<boolean> {
    if (disposed) return false;
    if (options.getWorkbook() !== startingWorkbook) throw new DirectoryActionError("conflict");
    requireEditsFlushed();
    await options.persistence.replaceDocument(workbook, {
      localMetadata,
      preserveCurrent: true,
      prepare: async () => {
        if (disposed || options.getWorkbook() !== startingWorkbook)
          throw new DirectoryActionError("conflict");
        await requireImages(startingWorkbook, verified);
        if (disposed || options.getWorkbook() !== startingWorkbook)
          throw new DirectoryActionError("conflict");
      },
    });
    return !disposed;
  }

  async function openWorkingCopy(action: Extract<PendingDirectoryAction, { kind: "open" }>) {
    requireEditsFlushed();
    const startingWorkbook = options.getWorkbook();
    const stored = await directory.read(action.entry.id, action.version.revision);
    let workbook: Workbook;
    try {
      workbook = deserializeWorkbook(stored.snapshot);
    } catch (cause) {
      throw new LocalDirectoryError("invalid-record", { cause });
    }
    workbook.id = nextId("workbook");
    const verified = await requireImages(workbook);
    if (!(await replaceWorkingCopy(workbook, startingWorkbook, verified, stored.localMetadata)))
      return;
    try {
      await directory.markOpened(action.entry.id);
      visible.value = false;
    } catch {
      // The working copy is committed. A recent-list failure cannot roll it back.
      error.value = "recent-unavailable";
    }
  }

  async function confirm(): Promise<void> {
    const action = pending.value;
    if (!action || blocked()) return;
    await run(async () => {
      pending.value = undefined;
      if (action.kind === "open") {
        await openWorkingCopy(action);
        return;
      }
      if (action.kind === "blank") {
        const workbook = applySheetDefaultsToWorkbook(createWorkbook({ idFactory: nextId }));
        if (await replaceWorkingCopy(workbook, options.getWorkbook())) visible.value = false;
        return;
      }
      const copy = await captureCopy();
      if (disposed) return;
      try {
        await directory.saveVersion(action.entry.id, action.entry.revision, copy);
      } catch (cause) {
        if (cause instanceof LocalDirectoryError && cause.code === "conflict") {
          await refreshEntries().catch(() => {});
        }
        throw cause;
      }
      savedCopy.value = true;
      await refreshEntries();
    });
  }

  onScopeDispose(() => {
    disposed = true;
    diagnosticController?.abort();
  });

  return {
    visible: readonly(visible),
    busy: readonly(busy),
    entries: readonly(entries),
    pending: readonly(pending),
    error: readonly(error),
    savedCopy: readonly(savedCopy),
    open,
    close,
    refresh: () => run(refreshEntries),
    saveAs,
    exportImageReport,
    requestBlank,
    requestOpen,
    requestOverwrite,
    cancelConfirmation,
    confirm,
  };
}
