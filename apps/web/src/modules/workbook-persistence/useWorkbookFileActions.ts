import { WorkbookDomainError } from "@sheetcraft/core/errors";
import { UnsupportedShapeFrameDocumentError } from "../sheet-drawings/shape-document-support";
import { UnsupportedPictureDocumentError } from "../sheet-images/picture-document-support";
import { computed, onBeforeUnmount, onMounted, readonly, ref, shallowRef, watch } from "vue";
import type { Workbook } from "@sheetcraft/core/workbook";
import type { ImageAssetStore } from "../image-assets/imageAssetStore";
import { markImportedImagesReferenced } from "../image-assets/storeImageAssetBatch";
import type { AttachmentAssetStore } from "../../shared/attachments/attachmentAssetStore";
import type { MessageKey } from "../../shared/i18n";
import type { RestoreResult, useWorkbookPersistence } from "./useWorkbookPersistence";
import { isWorkbookStoreConflict, type WorkbookHistoryEntry } from "./workbookStore";
import {
  downloadWorkbookBundle,
  downloadWorkbookJson,
  downloadRecoverySnapshot,
  markImportedAttachmentsReferenced,
  prepareWorkbookBundleFile,
  stageWorkbookBundleAttachments,
  stageWorkbookBundleImages,
  WorkbookFileError,
  type PreparedWorkbookBundle,
} from "./workbookJsonTransfer";

export type WorkbookFileConfirmation = "import" | "reload" | "reset" | "history";
export type WorkbookFileFeedback = { key: MessageKey; error: boolean };

const restoreErrors = {
  conflict: "persistence.historyConflict",
  failed: "persistence.historyFailed",
  "missing-image": "persistence.historyMissingImage",
  "missing-attachment": "persistence.historyMissingAttachment",
  unsaved: "persistence.historyUnsaved",
} as const satisfies Record<Exclude<RestoreResult, "restored">, MessageKey>;
export type HistoryErrorKey = (typeof restoreErrors)[keyof typeof restoreErrors];

function exportFailureKey(error: unknown): MessageKey {
  if (error instanceof UnsupportedShapeFrameDocumentError)
    return "persistence.exportUnsupportedShapes";
  if (error instanceof UnsupportedPictureDocumentError)
    return "persistence.exportUnsupportedPictures";
  if (
    error instanceof WorkbookDomainError &&
    (error.data.code === "invalid_snapshot" || error.data.code === "unsupported_snapshot_version")
  )
    return "persistence.exportInvalidSnapshot";
  if (error instanceof WorkbookFileError) {
    switch (error.code) {
      case "missing-image":
        return "persistence.exportMissingImage";
      case "image-storage-unavailable":
        return "persistence.exportImageStorageFailed";
      case "image-read-failed":
        return "persistence.exportImageReadFailed";
      case "missing-attachment":
        return "persistence.exportMissingAttachment";
      case "attachment-storage-unavailable":
        return "persistence.exportAttachmentStorageFailed";
      case "attachment-read-failed":
        return "persistence.exportAttachmentReadFailed";
      case "download-failed":
        return "persistence.exportDownloadFailed";
      case "invalid-snapshot":
        return "persistence.exportInvalidSnapshot";
      case "unsupported-picture-frame":
        return "persistence.exportUnsupportedPictures";
      case "unsupported-shape-frame":
        return "persistence.exportUnsupportedShapes";
    }
  }
  return "persistence.exportFailed";
}

export function useWorkbookFileActions(options: {
  persistence: ReturnType<typeof useWorkbookPersistence>;
  getWorkbook: () => Workbook;
  flushPendingEdits: () => boolean;
  hasPendingEdits: () => boolean;
  isBlocked?: () => boolean;
  ownsSaveShortcut?: () => boolean;
  assetStore?: ImageAssetStore;
  attachmentAssetStore?: AttachmentAssetStore;
}) {
  const { persistence } = options;
  const busy = ref(false);
  const confirmation = ref<WorkbookFileConfirmation>();
  const pendingImport = shallowRef<PreparedWorkbookBundle>();
  const versions = shallowRef<WorkbookHistoryEntry[]>([]);
  const historyError = ref<HistoryErrorKey>();
  const feedback = ref<WorkbookFileFeedback>();
  // Downloading the original changes feedback, but must not end a failed recovery.
  const retryReset = ref(false);
  watch(
    persistence.error,
    () => {
      retryReset.value = false;
    },
    { flush: "sync" },
  );
  const canReset = computed(
    () =>
      persistence.error.value === "invalid-record" ||
      persistence.error.value === "invalid-snapshot" ||
      retryReset.value,
  );
  let disposed = false;
  const importController = new AbortController();

  function flushEdits(): boolean {
    if (options.flushPendingEdits()) return true;
    feedback.value = { key: "persistence.finishEditing", error: true };
    return false;
  }

  async function save(): Promise<void> {
    if (options.isBlocked?.()) return;
    if (busy.value || persistence.loading.value || confirmation.value || !flushEdits()) return;
    feedback.value = undefined;
    await persistence.saveNow();
  }

  async function exportOriginal(): Promise<void> {
    if (
      !canReset.value ||
      options.isBlocked?.() ||
      busy.value ||
      persistence.loading.value ||
      confirmation.value
    )
      return;
    busy.value = true;
    try {
      const snapshot = await persistence.readRecoverySnapshot();
      if (disposed) return;
      downloadRecoverySnapshot(snapshot);
      feedback.value = { key: "persistence.exportStarted", error: false };
    } catch {
      if (!disposed) feedback.value = { key: "persistence.originalUnavailable", error: true };
    } finally {
      busy.value = false;
    }
  }

  async function exportJson(): Promise<void> {
    if (options.isBlocked?.()) return;
    if (busy.value || persistence.loading.value || confirmation.value || !flushEdits()) return;
    try {
      const workbook = options.getWorkbook();
      const sourceWarnings = persistence.getLocalMetadata(workbook);
      if (options.assetStore || options.attachmentAssetStore)
        await downloadWorkbookBundle(workbook, options.assetStore, options.attachmentAssetStore);
      else downloadWorkbookJson(workbook);
      feedback.value = {
        key: sourceWarnings ? "persistence.jsonSourceWarningsOmitted" : "persistence.exportStarted",
        error: false,
      };
    } catch (error) {
      feedback.value = { key: exportFailureKey(error), error: true };
    }
  }

  async function importJson(file: Pick<File, "text">): Promise<void> {
    if (
      persistence.error.value === "unsupported-picture-frame" ||
      persistence.error.value === "unsupported-shape-frame"
    ) {
      feedback.value = {
        key:
          persistence.error.value === "unsupported-shape-frame"
            ? "persistence.unsupportedShapes"
            : "persistence.unsupportedPictures",
        error: true,
      };
      return;
    }
    if (options.isBlocked?.()) return;
    if (busy.value || persistence.loading.value || confirmation.value) return;
    busy.value = true;
    feedback.value = undefined;
    try {
      const candidate = await prepareWorkbookBundleFile(file, importController.signal);
      if (disposed || !flushEdits()) return;
      pendingImport.value = candidate;
      confirmation.value = "import";
    } catch (error) {
      if (disposed) return;
      feedback.value = {
        key:
          error instanceof WorkbookFileError &&
          (error.code === "unsupported-picture-frame" || error.code === "unsupported-shape-frame")
            ? error.code === "unsupported-shape-frame"
              ? "persistence.unsupportedShapes"
              : "persistence.unsupportedPictures"
            : error instanceof WorkbookFileError && error.code === "read-failed"
              ? "persistence.readFailed"
              : "persistence.invalidJson",
        error: true,
      };
    } finally {
      busy.value = false;
    }
  }

  function requestReload(): void {
    if (options.isBlocked?.()) return;
    if (busy.value || persistence.loading.value || confirmation.value || !flushEdits()) return;
    feedback.value = undefined;
    confirmation.value = "reload";
  }

  async function requestHistory(): Promise<void> {
    if (!persistence.history || options.isBlocked?.()) return;
    if (busy.value || persistence.loading.value || confirmation.value || !flushEdits()) return;
    busy.value = true;
    feedback.value = undefined;
    historyError.value = undefined;
    try {
      const entries = await persistence.history.list();
      if (disposed) return;
      versions.value = entries;
      confirmation.value = "history";
    } catch {
      feedback.value = { key: "persistence.historyUnavailable", error: true };
    } finally {
      busy.value = false;
    }
  }

  function cancel(): void {
    if (busy.value) return;
    confirmation.value = undefined;
    pendingImport.value = undefined;
    versions.value = [];
    historyError.value = undefined;
  }

  function requestReset(): void {
    if (options.isBlocked?.() || !canReset.value) return;
    if (busy.value || persistence.loading.value || confirmation.value || !flushEdits()) return;
    confirmation.value = "reset";
  }

  async function confirm(versionId?: string): Promise<void> {
    if (
      confirmation.value !== "reload" &&
      (persistence.error.value === "unsupported-picture-frame" ||
        persistence.error.value === "unsupported-shape-frame")
    ) {
      feedback.value = {
        key:
          persistence.error.value === "unsupported-shape-frame"
            ? "persistence.unsupportedShapes"
            : "persistence.unsupportedPictures",
        error: true,
      };
      return;
    }
    if (options.isBlocked?.()) return;
    if (busy.value || !confirmation.value || !flushEdits()) return;
    if (confirmation.value === "history") {
      if (
        !versionId ||
        !persistence.history ||
        !versions.value.some((entry) => entry.id === versionId)
      )
        return;
      busy.value = true;
      historyError.value = undefined;
      try {
        const result = await persistence.history.restore(versionId);
        if (result === "restored") {
          confirmation.value = undefined;
          versions.value = [];
          feedback.value = { key: "persistence.restored", error: false };
        } else {
          historyError.value = restoreErrors[result];
        }
      } finally {
        busy.value = false;
      }
      return;
    }
    busy.value = true;
    try {
      if (confirmation.value === "import" && pendingImport.value) {
        const { workbook, assets, attachmentAssets = [] } = pendingImport.value;
        try {
          await persistence.replaceDocument(workbook, {
            prepare: async () => {
              await stageWorkbookBundleImages(assets, options.assetStore, importController.signal);
              await stageWorkbookBundleAttachments(
                attachmentAssets,
                options.attachmentAssetStore,
                importController.signal,
              );
            },
          });
        } catch (cause) {
          if (!disposed) {
            feedback.value = {
              key: isWorkbookStoreConflict(cause)
                ? "persistence.conflict"
                : "persistence.importNotSaved",
              error: true,
            };
          }
          return;
        }
        await markImportedImagesReferenced(assets, options.assetStore);
        await markImportedAttachmentsReferenced(attachmentAssets, options.attachmentAssetStore);
        if (!disposed) feedback.value = { key: "persistence.imported", error: false };
      } else if (confirmation.value === "reset") {
        if (!canReset.value) return;
        const reset = await persistence.resetDocument();
        retryReset.value =
          !reset &&
          (persistence.error.value === "quota" || persistence.error.value === "unavailable");
        feedback.value = {
          key: reset
            ? "persistence.resetDone"
            : persistence.error.value === "conflict"
              ? "persistence.conflict"
              : "persistence.resetFailed",
          error: !reset,
        };
      } else if (confirmation.value === "reload") {
        const loaded = await persistence.reload();
        feedback.value = {
          key: loaded ? "persistence.restored" : "persistence.reloadFailed",
          error: !loaded,
        };
      }
    } finally {
      busy.value = false;
      confirmation.value = undefined;
      pendingImport.value = undefined;
    }
  }

  function saveBeforeLeaving(): void {
    if (options.isBlocked?.()) return;
    if (!persistence.loading.value && !busy.value && options.flushPendingEdits()) {
      void persistence.saveNow();
    }
  }

  function onBeforeUnload(event: BeforeUnloadEvent): void {
    const needsWarning = persistence.dirty.value || options.hasPendingEdits();
    saveBeforeLeaving();
    if (needsWarning) {
      event.preventDefault();
      event.returnValue = "";
    }
  }

  function onVisibilityChange(): void {
    if (document.visibilityState === "hidden") saveBeforeLeaving();
  }

  function onKeydown(event: KeyboardEvent): void {
    if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "s") {
      event.preventDefault();
      if (!event.repeat && options.ownsSaveShortcut?.() !== false) void save();
    }
  }

  onMounted(() => {
    window.addEventListener("beforeunload", onBeforeUnload);
    window.addEventListener("pagehide", saveBeforeLeaving);
    window.addEventListener("keydown", onKeydown, true);
    document.addEventListener("visibilitychange", onVisibilityChange);
  });

  onBeforeUnmount(() => {
    disposed = true;
    importController.abort();
    pendingImport.value = undefined;
    window.removeEventListener("beforeunload", onBeforeUnload);
    window.removeEventListener("pagehide", saveBeforeLeaving);
    window.removeEventListener("keydown", onKeydown, true);
    document.removeEventListener("visibilitychange", onVisibilityChange);
  });

  return {
    busy: readonly(busy),
    confirmation: readonly(confirmation),
    feedback: readonly(feedback),
    canReset,
    versions,
    historyError,
    requestHistory,
    save,
    exportJson,
    exportOriginal,
    importJson,
    requestReload,
    requestReset,
    confirm,
    cancel,
  };
}
