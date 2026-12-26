import {
  isStoredSheetAttachment,
  type SheetStoredAttachment,
} from "@sheetcraft/core/sheet-attachments";
import {
  readStoredAttachmentBytes,
  type AttachmentAssetStore,
} from "../../shared/attachments/attachmentAssetStore";
import {
  applySheetDefaultsToSheet,
  applySheetDefaultsToWorkbook,
  isUntouchedBlankSheet,
} from "../../shared/workbook/sheet-defaults";
import {
  assertWorkbookShapeSupport,
  UnsupportedShapeFrameDocumentError,
} from "../sheet-drawings/shape-document-support";
import {
  assertWorkbookPictureSupport,
  UnsupportedPictureDocumentError,
} from "../sheet-images/picture-document-support";
import { UnsupportedPicturePaintError } from "../sheet-images/picture-paint-errors";
import { computed, onScopeDispose, ref, watch, type ComputedRef, type Ref } from "vue";
import { WorkbookDomainError } from "@sheetcraft/core/errors";
import {
  deserializeWorkbook,
  serializeWorkbook,
  serializeWorkbookAsync,
} from "@sheetcraft/core/serialization";
import { createWorkbook, type Workbook } from "@sheetcraft/core/workbook";
import { createBrowserIdFactory } from "../../shared/runtime/browser-id-factory";
import type { ImageAssetStore } from "../image-assets/imageAssetStore";
import { readStoredImageSource } from "../image-assets/readEncodedImageSource";
import { collectWorkbookImageAssetIds } from "../image-assets/useImageAssetUrls";
import {
  canScheduleIdleCallback,
  countWorkbookCells,
  DEFAULT_IDLE_SAVE_TIMEOUT_MS,
  DEFAULT_LARGE_WORKBOOK_CELL_THRESHOLD,
  DEFAULT_LARGE_WORKBOOK_DEBOUNCE_MS,
  DEFAULT_SERIALIZATION_YIELD_BUDGET_MS,
  scheduleIdleCallback,
} from "./asyncWorkbookSerialization";
import type { LocalWorkbookDirectory } from "./localWorkbookDirectory";
import type { inspectPendingWorkbookImages } from "./pendingWorkbookImageReport";
import {
  isWorkbookStoreConflict,
  readWorkbookLocalMetadata,
  WorkbookStoreError,
  type PersistedWorkbook,
  type WorkbookHistoryEntry,
  type WorkbookLocalMetadata,
  type WorkbookSaveReceipt,
  type WorkbookStore,
} from "./workbookStore";

export type WorkbookPersistenceError =
  | "unavailable"
  | "invalid-snapshot"
  | "unsupported-picture-frame"
  | "unsupported-shape-frame"
  | "invalid-record"
  | "conflict"
  | "quota";

export type WorkbookPersistenceStatus =
  | "loading"
  | "idle"
  | "pending"
  | "saving"
  | "saved"
  | "error";

export type UseWorkbookPersistenceOptions = {
  store: WorkbookStore;
  assetStore?: ImageAssetStore;
  attachmentAssetStore?: AttachmentAssetStore;
  getWorkbook: () => Workbook;
  getRevision: () => number;
  replaceWorkbook: (workbook: Workbook) => void;
  debounceMs?: number;
  /** Minimum populated cell count before using longer debounce, idle scheduling, and async serialization. */
  largeWorkbookCellThreshold?: number;
  /** Debounce delay (ms) applied to background saves for large workbooks. */
  largeWorkbookDebounceMs?: number;
  /** Maximum idle wait timeout (ms) passed to requestIdleCallback for large workbooks. */
  idleTimeoutMs?: number;
  /** Time budget (ms) before yielding between sheets during async serialization. */
  yieldBudgetMs?: number;
  /** Optional BroadcastChannel name for multi-tab conflict detection; pass null to disable. */
  channelName?: string | null;
};

type SaveRequest = {
  revision: number;
  snapshot: ReturnType<typeof serializeWorkbook>;
  localMetadata?: WorkbookLocalMetadata;
};

type WorkbookReplacementOptions = {
  prepare?: () => Promise<void>;
  localMetadata?: WorkbookLocalMetadata;
  preserveCurrent?: boolean;
};

type LoadResult = "loaded" | "empty" | "failed";
export type RestoreResult =
  | "restored"
  | "failed"
  | "conflict"
  | "missing-image"
  | "missing-attachment"
  | "unsaved";

function readSupportedWorkbook(record: PersistedWorkbook): Workbook {
  const workbook = deserializeWorkbook(record.snapshot);
  assertWorkbookShapeSupport(workbook);
  assertWorkbookPictureSupport(workbook);
  return workbook;
}

const DEFAULT_DEBOUNCE_MS = 300;

function isPersistedWorkbook(value: unknown): value is PersistedWorkbook {
  if (!value || typeof value !== "object") {
    return false;
  }
  const record = value as Partial<PersistedWorkbook>;
  return (
    Number.isSafeInteger(record.revision) &&
    (record.revision ?? -1) >= 1 &&
    typeof record.savedAt === "number" &&
    Number.isFinite(record.savedAt) &&
    "snapshot" in record
  );
}

function toPersistenceError(
  error: unknown,
  fallback: WorkbookPersistenceError,
): WorkbookPersistenceError {
  if (error instanceof UnsupportedShapeFrameDocumentError) return "unsupported-shape-frame";
  if (
    error instanceof UnsupportedPictureDocumentError ||
    error instanceof UnsupportedPicturePaintError
  )
    return "unsupported-picture-frame";
  if (error instanceof WorkbookStoreError) {
    return error.code;
  }
  if (error instanceof WorkbookDomainError) {
    return "invalid-snapshot";
  }
  if (error instanceof DOMException && error.name === "QuotaExceededError") {
    return "quota";
  }
  return fallback;
}

export function useWorkbookPersistence(options: UseWorkbookPersistenceOptions): {
  ready: Promise<void>;
  loading: Ref<boolean>;
  dirty: Ref<boolean>;
  status: ComputedRef<WorkbookPersistenceStatus>;
  error: Ref<WorkbookPersistenceError | undefined>;
  savedAt: Ref<number | undefined>;
  saveNow: () => Promise<boolean>;
  getLocalMetadata: (workbook: Workbook) => WorkbookLocalMetadata | undefined;
  inspectPendingImages: (
    directory: LocalWorkbookDirectory,
    signal: AbortSignal,
  ) => ReturnType<typeof inspectPendingWorkbookImages>;
  readRecoverySnapshot: () => Promise<unknown>;
  reload: () => Promise<boolean>;
  replaceDocument: (workbook: Workbook, replacement?: WorkbookReplacementOptions) => Promise<void>;
  resetDocument: () => Promise<boolean>;
  history?: {
    list: () => Promise<WorkbookHistoryEntry[]>;
    restore: (id: string) => Promise<RestoreResult>;
  };
} {
  const loading = ref(true);
  const dirty = ref(false);
  const savingRevision = ref<number>();
  const error = ref<WorkbookPersistenceError>();
  const savedAt = ref<number>();
  const history = options.store.history;
  const debounceMs = options.debounceMs ?? DEFAULT_DEBOUNCE_MS;
  const largeWorkbookCellThreshold =
    options.largeWorkbookCellThreshold ?? DEFAULT_LARGE_WORKBOOK_CELL_THRESHOLD;
  const largeWorkbookDebounceMs =
    options.largeWorkbookDebounceMs ?? DEFAULT_LARGE_WORKBOOK_DEBOUNCE_MS;
  const idleTimeoutMs = options.idleTimeoutMs ?? DEFAULT_IDLE_SAVE_TIMEOUT_MS;
  const yieldBudgetMs = options.yieldBudgetMs ?? DEFAULT_SERIALIZATION_YIELD_BUDGET_MS;
  const status = computed<WorkbookPersistenceStatus>(() => {
    if (loading.value) return "loading";
    if (savingRevision.value !== undefined) return "saving";
    if (error.value) return "error";
    if (dirty.value) return "pending";
    return savedAt.value === undefined ? "idle" : "saved";
  });

  let knownUnsupportedPictureRecovery:
    | "unsupported-picture-frame"
    | "unsupported-shape-frame"
    | undefined;
  // A failed recovery operation can change the displayed error without making
  // the placeholder workbook safe to save over the original.
  let unreadableRecovery: "invalid-record" | "invalid-snapshot" | undefined;
  let expectedRevision: number | undefined;
  let localDocument: { workbook: Workbook; metadata: WorkbookLocalMetadata } | undefined;
  let saveRequest: SaveRequest | undefined;
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  let cancelIdleSave: (() => void) | undefined;
  let drainPromise: Promise<boolean> | undefined;
  let backgroundPreparing: Promise<boolean> | undefined;
  let backgroundGeneration = 0;
  let suppressRevisionWatch = false;
  let automaticSavingBlocked = false;
  let disposed = false;
  let documentOperationTail: Promise<void> | undefined;
  const tabId = `${Math.random().toString(36).slice(2)}-${Date.now()}`;
  const channelName =
    options.channelName === undefined ? "sheetcraft:workbook-persistence" : options.channelName;
  let broadcastChannel: BroadcastChannel | undefined;
  if (channelName !== null && typeof BroadcastChannel !== "undefined") {
    try {
      broadcastChannel = new BroadcastChannel(channelName);
      broadcastChannel.onmessage = (event: MessageEvent) => {
        if (disposed || loading.value) return;
        const data = event.data as
          | { type?: unknown; tabId?: unknown; workbookId?: unknown; revision?: unknown }
          | undefined;
        if (!data || data.type !== "saved" || data.tabId === tabId) return;
        if (data.workbookId !== options.getWorkbook().id) return;
        if (
          typeof data.revision === "number" &&
          (expectedRevision === undefined || data.revision > expectedRevision)
        ) {
          blockAutomaticSaving("conflict");
        }
      };
    } catch {
      broadcastChannel = undefined;
    }
  }
  function notifyOtherTabsSaved(workbookId: string, revision: number): void {
    try {
      broadcastChannel?.postMessage({ type: "saved", tabId, workbookId, revision });
    } catch {
      // Ignore closed/restricted channel errors.
    }
  }
  const initialRevision = options.getRevision();

  function queueDocumentOperation<T>(operation: () => Promise<T>): Promise<T> {
    const task = (documentOperationTail ?? Promise.resolve()).then(operation);
    const finish = () => {
      if (documentOperationTail === tail) documentOperationTail = undefined;
    };
    const tail = task.then(finish, finish);
    documentOperationTail = tail;
    return task;
  }

  function clearSaveTimer(): void {
    if (saveTimer !== undefined) {
      clearTimeout(saveTimer);
      saveTimer = undefined;
    }
    if (cancelIdleSave !== undefined) {
      cancelIdleSave();
      cancelIdleSave = undefined;
    }
  }

  function isLargeWorkbook(): boolean {
    return countWorkbookCells(options.getWorkbook()) >= largeWorkbookCellThreshold;
  }

  function cancelQueuedSave(): void {
    clearSaveTimer();
    saveRequest = undefined;
  }

  function getLocalMetadata(workbook: Workbook): WorkbookLocalMetadata | undefined {
    return localDocument?.workbook === workbook ? localDocument.metadata : undefined;
  }

  function queueCurrentSnapshot(): void {
    const revision = options.getRevision();
    if (revision === savingRevision.value) return;
    try {
      const workbook = options.getWorkbook();
      saveRequest = {
        revision,
        snapshot: serializeWorkbook(workbook),
        localMetadata: getLocalMetadata(workbook),
      };
    } catch (cause) {
      blockAutomaticSaving(toPersistenceError(cause, "unavailable"));
    }
  }

  function blockAutomaticSaving(nextError: WorkbookPersistenceError): void {
    if (nextError === "unsupported-picture-frame" || nextError === "unsupported-shape-frame")
      knownUnsupportedPictureRecovery = nextError;
    error.value = knownUnsupportedPictureRecovery ?? nextError;
    automaticSavingBlocked = true;
    cancelQueuedSave();
  }

  function scheduleSave(): void {
    if (
      disposed ||
      loading.value ||
      automaticSavingBlocked ||
      savingRevision.value !== undefined ||
      backgroundPreparing !== undefined
    ) {
      return;
    }
    clearSaveTimer();
    const large = isLargeWorkbook();
    const delay = large ? Math.max(debounceMs, largeWorkbookDebounceMs) : debounceMs;
    saveTimer = setTimeout(() => {
      saveTimer = undefined;
      if (!dirty.value || disposed || automaticSavingBlocked) {
        return;
      }
      if (isLargeWorkbook() && canScheduleIdleCallback()) {
        cancelIdleSave = scheduleIdleCallback(() => {
          cancelIdleSave = undefined;
          if (!dirty.value || disposed || automaticSavingBlocked) {
            return;
          }
          void drainSaveQueue("background");
        }, idleTimeoutMs);
        return;
      }
      void drainSaveQueue("background");
    }, delay);
  }

  async function drainSaveQueue(mode: "immediate" | "background" = "immediate"): Promise<boolean> {
    if (savingRevision.value !== undefined && drainPromise) {
      if (mode === "immediate") {
        backgroundGeneration += 1;
      }
      return drainPromise;
    }
    if (mode === "background" && backgroundPreparing) {
      return backgroundPreparing;
    }

    const useAsyncLargeSave = mode === "background" && isLargeWorkbook();
    if (mode === "immediate") {
      backgroundGeneration += 1;
    }
    const myGen = backgroundGeneration;

    if (!useAsyncLargeSave) {
      queueCurrentSnapshot();
    }

    let current: Promise<boolean> | undefined;
    current = (async () => {
      try {
        while (!automaticSavingBlocked) {
          if (useAsyncLargeSave && !saveRequest) {
            if (disposed || !dirty.value || myGen !== backgroundGeneration) {
              break;
            }
            const startRevision = options.getRevision();
            const workbook = options.getWorkbook();
            let snapshot: SaveRequest["snapshot"] | null;
            try {
              snapshot = await serializeWorkbookAsync(workbook, {
                yieldBudgetMs,
                shouldAbort: () =>
                  disposed ||
                  automaticSavingBlocked ||
                  myGen !== backgroundGeneration ||
                  options.getRevision() !== startRevision,
              });
            } catch (cause) {
              if (!disposed && myGen === backgroundGeneration) {
                blockAutomaticSaving(toPersistenceError(cause, "unavailable"));
              }
              return false;
            }
            if (disposed || automaticSavingBlocked || myGen !== backgroundGeneration) {
              return drainPromise && drainPromise !== current ? drainPromise : false;
            }
            if (snapshot === null) {
              continue;
            }
            saveRequest = {
              revision: startRevision,
              snapshot,
              localMetadata: getLocalMetadata(workbook),
            };
          }

          if (!saveRequest) {
            break;
          }

          while (saveRequest && !automaticSavingBlocked) {
            const request = saveRequest;
            saveRequest = undefined;
            if (current !== undefined && backgroundPreparing === current) {
              backgroundPreparing = undefined;
            }
            savingRevision.value = request.revision;
            try {
              const receipt = request.localMetadata
                ? await options.store.save(
                    request.snapshot,
                    expectedRevision,
                    request.localMetadata,
                  )
                : await options.store.save(request.snapshot, expectedRevision);
              expectedRevision = receipt.revision;
              notifyOtherTabsSaved(request.snapshot.id, receipt.revision);
              // After disposal only the already captured final snapshot may follow this receipt.
              if (disposed) continue;
              savedAt.value = receipt.savedAt;
              error.value = undefined;
              automaticSavingBlocked = false;
              dirty.value = options.getRevision() !== request.revision;
              if (dirty.value) {
                if (useAsyncLargeSave && myGen === backgroundGeneration && isLargeWorkbook()) {
                  break;
                }
                queueCurrentSnapshot();
              }
            } catch (cause) {
              saveRequest = undefined;
              if (!disposed) {
                blockAutomaticSaving(toPersistenceError(cause, "unavailable"));
              }
              return false;
            } finally {
              savingRevision.value = undefined;
            }
          }

          if (!useAsyncLargeSave || myGen !== backgroundGeneration) {
            break;
          }
          if (dirty.value && !disposed && !automaticSavingBlocked) {
            backgroundPreparing = current;
          }
        }
        return !disposed && !dirty.value && error.value === undefined;
      } finally {
        if (current !== undefined && backgroundPreparing === current) {
          backgroundPreparing = undefined;
        }
      }
    })();

    if (useAsyncLargeSave) {
      backgroundPreparing = current;
    }
    drainPromise = current;
    try {
      return await current;
    } finally {
      if (drainPromise === current) drainPromise = undefined;
    }
  }

  async function waitForActiveSave(): Promise<void> {
    while (drainPromise) {
      await drainPromise;
    }
  }

  function replaceFromPersistence(workbook: Workbook): void {
    if (disposed) {
      return;
    }
    suppressRevisionWatch = true;
    try {
      options.replaceWorkbook(workbook);
    } finally {
      suppressRevisionWatch = false;
    }
  }

  async function loadFromStore(
    revisionAtStart: number,
    loadOptions?: { applyDefaultsToBlank?: boolean },
  ): Promise<LoadResult> {
    try {
      const record = await options.store.load();
      if (disposed) {
        return "failed";
      }
      if (options.getRevision() !== revisionAtStart) {
        // A local draft conflict cannot make an unsupported saved document replaceable.
        // Inspect a valid record read-only before reporting the draft conflict.
        dirty.value = true;
        if (isPersistedWorkbook(record)) {
          try {
            readSupportedWorkbook(record);
          } catch (cause) {
            if (
              cause instanceof WorkbookDomainError ||
              cause instanceof UnsupportedShapeFrameDocumentError ||
              cause instanceof UnsupportedPictureDocumentError ||
              cause instanceof UnsupportedPicturePaintError
            )
              throw cause;
          }
        }
        blockAutomaticSaving("conflict");
        return "failed";
      }
      if (record === undefined) {
        knownUnsupportedPictureRecovery = undefined;
        unreadableRecovery = undefined;
        expectedRevision = undefined;
        savedAt.value = undefined;
        error.value = undefined;
        automaticSavingBlocked = false;
        return "empty";
      }
      if (!isPersistedWorkbook(record)) throw new WorkbookStoreError("invalid-record");
      expectedRevision = record.revision;
      unreadableRecovery = "invalid-snapshot";
      const workbook = readSupportedWorkbook(record);
      if (
        loadOptions?.applyDefaultsToBlank &&
        record.localMetadata === undefined &&
        workbook.sheets.size === 1
      ) {
        const onlySheet = workbook.sheets.values().next().value;
        if (onlySheet && isUntouchedBlankSheet(onlySheet)) {
          applySheetDefaultsToSheet(onlySheet);
        }
      }
      knownUnsupportedPictureRecovery = undefined;
      acceptStoredWorkbook(workbook, record, record.localMetadata);
      return "loaded";
    } catch (cause) {
      if (disposed) {
        return "failed";
      }
      const reason = toPersistenceError(cause, "unavailable");
      if (reason === "invalid-record") expectedRevision = undefined;
      if (reason === "invalid-record" || reason === "invalid-snapshot") unreadableRecovery = reason;
      blockAutomaticSaving(
        reason === "unavailable" || reason === "quota" ? (unreadableRecovery ?? reason) : reason,
      );
      return "failed";
    }
  }

  async function initialize(): Promise<void> {
    await loadFromStore(initialRevision, { applyDefaultsToBlank: true });
    if (!disposed) {
      loading.value = false;
    }
  }

  const ready = queueDocumentOperation(initialize);

  watch(
    () => options.getRevision(),
    (revision, previousRevision) => {
      if (suppressRevisionWatch || revision === previousRevision) {
        return;
      }
      dirty.value = true;
      scheduleSave();
    },
    { flush: "sync" },
  );

  async function saveNow(): Promise<boolean> {
    // Start the write in the leave event itself when no document switch is pending.
    if (documentOperationTail) await documentOperationTail;
    if (disposed) {
      return false;
    }
    if (
      knownUnsupportedPictureRecovery ||
      unreadableRecovery ||
      error.value === "conflict" ||
      error.value === "invalid-record" ||
      error.value === "invalid-snapshot" ||
      error.value === "unsupported-picture-frame" ||
      error.value === "unsupported-shape-frame"
    ) {
      return false;
    }
    automaticSavingBlocked = false;
    clearSaveTimer();
    if (
      !dirty.value &&
      savingRevision.value === undefined &&
      error.value === undefined &&
      (expectedRevision !== undefined || savedAt.value !== undefined)
    ) {
      return true;
    }
    return drainSaveQueue();
  }

  async function reload(): Promise<boolean> {
    return queueDocumentOperation(async () => {
      if (disposed) {
        return false;
      }
      loading.value = true;
      cancelQueuedSave();
      await waitForActiveSave();
      const result = await loadFromStore(options.getRevision());
      if (!disposed) {
        loading.value = false;
        if (result === "empty" && dirty.value) scheduleSave();
      }
      return result === "loaded";
    });
  }

  function assertStoredPictureRecoveryCanBeReplaced(): void {
    if (
      knownUnsupportedPictureRecovery === "unsupported-shape-frame" ||
      error.value === "unsupported-shape-frame"
    )
      throw new UnsupportedShapeFrameDocumentError("saved-recovery", []);
    if (knownUnsupportedPictureRecovery || error.value === "unsupported-picture-frame")
      throw new UnsupportedPictureDocumentError("saved-recovery", []);
  }

  function acceptStoredWorkbook(
    workbook: Workbook,
    receipt: WorkbookSaveReceipt,
    metadata?: WorkbookLocalMetadata,
  ): void {
    replaceFromPersistence(workbook);
    unreadableRecovery = undefined;
    const localMetadata = readWorkbookLocalMetadata(metadata);
    localDocument = localMetadata
      ? { workbook: options.getWorkbook(), metadata: localMetadata }
      : undefined;
    expectedRevision = receipt.revision;
    notifyOtherTabsSaved(workbook.id, receipt.revision);
    savedAt.value = receipt.savedAt;
    error.value = undefined;
    automaticSavingBlocked = false;
    dirty.value = false;
  }

  // The store archives the last committed version. Flush any newer edits before
  // switching documents so they are also recoverable, even inside the debounce.
  async function saveBeforeSwitch(): Promise<boolean> {
    return !dirty.value || (!automaticSavingBlocked && (await drainSaveQueue()));
  }

  function restoreHistory(id: string): Promise<RestoreResult> {
    const start = options.getRevision();
    return queueDocumentOperation(async () => {
      if (!history || disposed) return "failed";
      loading.value = true;
      clearSaveTimer();
      try {
        await waitForActiveSave();
        assertStoredPictureRecoveryCanBeReplaced();
        if (disposed) return "failed";
        if (error.value === "conflict" || start !== options.getRevision()) return "conflict";
        const candidate = await history.read(id);
        if (!isPersistedWorkbook(candidate) || disposed) return "failed";
        const workbook = readSupportedWorkbook(candidate);
        for (const assetId of collectWorkbookImageAssetIds(workbook)) {
          const asset = await options.assetStore?.get(assetId);
          if (disposed) return "failed";
          if (!asset) return "missing-image";
          try {
            await readStoredImageSource(assetId, asset, { verifyContentId: true });
          } catch {
            return "missing-image";
          }
          if (disposed) return "failed";
        }
        const checkedAttachments = new Set<string>();
        const storedAttachments: SheetStoredAttachment[] = [];
        for (const sheet of workbook.sheets.values()) {
          for (const drawing of sheet.drawings ?? []) {
            if (drawing.kind !== "attachment" || !isStoredSheetAttachment(drawing.attachment))
              continue;
            if (checkedAttachments.has(drawing.attachment.assetId)) continue;
            checkedAttachments.add(drawing.attachment.assetId);
            storedAttachments.push(drawing.attachment);
          }
        }
        for (const attachment of storedAttachments) {
          if (!options.attachmentAssetStore) return "missing-attachment";
          try {
            await readStoredAttachmentBytes(attachment, options.attachmentAssetStore, {
              verifyHash: true,
            });
          } catch {
            return "missing-attachment";
          }
          if (disposed) return "failed";
        }
        if (start !== options.getRevision()) return "conflict";
        if (!(await saveBeforeSwitch())) return "unsaved";
        if (disposed || start !== options.getRevision()) return "conflict";
        const receipt = await history.restore(id, expectedRevision);
        if (disposed) return "failed";
        if (start !== options.getRevision()) {
          blockAutomaticSaving("conflict");
          return "conflict";
        }
        acceptStoredWorkbook(workbook, receipt, candidate.localMetadata);
        return "restored";
      } catch (cause) {
        if (isWorkbookStoreConflict(cause)) {
          if (!disposed) blockAutomaticSaving("conflict");
          return "conflict";
        }
        // A bad candidate must not poison autosave of the open document.
        return "failed";
      } finally {
        if (!disposed) {
          loading.value = false;
          if (dirty.value) scheduleSave();
        }
      }
    });
  }

  // Imports, local copies and recovery all share the same comparison at commit time.
  function persistReplacement(
    snapshot: SaveRequest["snapshot"],
    metadata?: WorkbookLocalMetadata,
    recovery?: "discard-invalid",
  ) {
    const { store } = options;
    if (store.replaceIfUnchanged)
      return store.replaceIfUnchanged(snapshot, expectedRevision, metadata, recovery);
    return metadata ? store.replace(snapshot, metadata) : store.replace(snapshot);
  }

  async function replaceDocument(
    workbook: Workbook,
    { prepare, localMetadata, preserveCurrent }: WorkbookReplacementOptions = {},
  ): Promise<void> {
    const metadata = readWorkbookLocalMetadata(localMetadata);
    assertStoredPictureRecoveryCanBeReplaced();
    assertWorkbookShapeSupport(workbook);
    assertWorkbookPictureSupport(workbook);
    await queueDocumentOperation(async () => {
      await waitForActiveSave();
      if (disposed) throw new DOMException("Document replacement was cancelled.", "AbortError");
      assertStoredPictureRecoveryCanBeReplaced();
      assertWorkbookShapeSupport(workbook);
      assertWorkbookPictureSupport(workbook);
      loading.value = true;
      cancelQueuedSave();
      try {
        if (preserveCurrent && (!history || !options.store.replaceIfUnchanged)) {
          throw new WorkbookStoreError("unavailable");
        }
        if ((preserveCurrent && error.value) || (history && !(await saveBeforeSwitch()))) {
          const reason = error.value;
          throw new WorkbookStoreError(
            reason === "conflict" ||
              (preserveCurrent && (reason === "quota" || reason === "invalid-record"))
              ? reason
              : "unavailable",
          );
        }
        if (disposed) throw new DOMException("Document replacement was cancelled.", "AbortError");
        const start = options.getRevision();
        const snapshot = serializeWorkbook(workbook);
        if (prepare) {
          await prepare();
          if (disposed) throw new DOMException("Document replacement was cancelled.", "AbortError");
          if (start !== options.getRevision()) throw new WorkbookStoreError("conflict");
        }
        let receipt: WorkbookSaveReceipt;
        try {
          receipt = await persistReplacement(
            snapshot,
            metadata,
            unreadableRecovery === "invalid-record" || error.value === "invalid-record"
              ? "discard-invalid"
              : undefined,
          );
        } catch (cause) {
          if (!disposed && isWorkbookStoreConflict(cause)) {
            blockAutomaticSaving("conflict");
          }
          throw cause;
        }
        if (disposed) return;
        if (start !== options.getRevision()) {
          // The new snapshot committed, but the user has since made edits to the open document.
          blockAutomaticSaving("conflict");
          throw new WorkbookStoreError("conflict");
        }
        acceptStoredWorkbook(workbook, receipt, metadata);
      } finally {
        if (!disposed) {
          loading.value = false;
          if (dirty.value) scheduleSave();
        }
      }
    });
  }

  async function resetDocument(): Promise<boolean> {
    if (knownUnsupportedPictureRecovery || error.value === "unsupported-picture-frame")
      return false;
    return queueDocumentOperation(async () => {
      if (
        disposed ||
        knownUnsupportedPictureRecovery ||
        error.value === "unsupported-picture-frame" ||
        error.value === "unsupported-shape-frame"
      )
        return false;
      loading.value = true;
      cancelQueuedSave();
      await waitForActiveSave();
      try {
        if (disposed) return false;
        const workbook = applySheetDefaultsToWorkbook(
          createWorkbook({ idFactory: createBrowserIdFactory() }),
        );
        const receipt = await persistReplacement(
          serializeWorkbook(workbook),
          undefined,
          "discard-invalid",
        );
        if (disposed) return false;
        acceptStoredWorkbook(workbook, receipt);
        return true;
      } catch (cause) {
        if (!disposed) blockAutomaticSaving(toPersistenceError(cause, "unavailable"));
        return false;
      } finally {
        if (!disposed) loading.value = false;
      }
    });
  }

  onScopeDispose(() => {
    clearSaveTimer();
    try {
      broadcastChannel?.close();
    } catch {
      // Ignore close errors.
    }
    broadcastChannel = undefined;
    if (!loading.value && dirty.value && !automaticSavingBlocked) {
      backgroundGeneration += 1;
      if (savingRevision.value !== undefined) queueCurrentSnapshot();
      else void drainSaveQueue("immediate");
    }
    disposed = true;
  });

  return {
    ready,
    loading,
    dirty,
    status,
    error,
    savedAt,
    saveNow,
    getLocalMetadata,
    inspectPendingImages: async (directory, signal) => {
      const { inspectPendingWorkbookImages } = await import("./pendingWorkbookImageReport");
      signal.throwIfAborted();
      return inspectPendingWorkbookImages({
        getWorkbook: options.getWorkbook,
        store: options.store,
        directory,
        assets: options.assetStore,
        signal,
      });
    },
    async readRecoverySnapshot() {
      if (disposed || loading.value) throw new WorkbookStoreError("unavailable");
      if (options.store.readRecoverySnapshot) return options.store.readRecoverySnapshot();
      return (await options.store.load())?.snapshot;
    },
    reload,
    replaceDocument,
    resetDocument,
    history: history && {
      async list() {
        // A pending save can rotate out the oldest entry. Finish it before
        // presenting a selection so the IDs correspond to the committed list.
        if (dirty.value && !automaticSavingBlocked) await saveNow();
        return history.list();
      },
      restore: restoreHistory,
    },
  };
}
