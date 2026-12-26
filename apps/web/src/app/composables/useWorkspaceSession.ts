import {
  createIndexedDbAttachmentAssetStore,
  provideAttachmentAssetStore,
  type AttachmentAssetStore,
} from "../../shared/attachments/attachmentAssetStore";
import { useCellEditSession } from "../../shared/cell-editing/useCellEditSession";
import {
  createIndexedDbImageAssetStore,
  type ImageAssetStore,
} from "../../shared/image-assets/imageAssetStore";
import { createTypedEventBus } from "../../shared/runtime/typed-event-bus";
import {
  createWorkspaceRuntime,
  provideWorkspaceRuntime,
  type WorkspaceEvents,
  type WorkspaceNotifier,
} from "../../shared/runtime/workspace-runtime";
import { createIndexedDbWorkbookStore } from "../../modules/workbook-persistence/indexedDbWorkbookStore";
import { useWorkbookPersistence } from "../../modules/workbook-persistence/useWorkbookPersistence";
import type { WorkbookStore } from "../../modules/workbook-persistence/workbookStore";
import { useSpreadsheetWorkspaceController } from "./useSpreadsheetWorkspaceController";
import { useWorkspaceViewState } from "./useWorkspaceViewState";

/** One owner per open workspace. UI replacements mount below this scope and
 * never create another history, coordinator, storage watcher or edit session. */
export function useWorkspaceSession(options: {
  workbookStore?: WorkbookStore;
  imageAssetStore?: ImageAssetStore;
  attachmentAssetStore?: AttachmentAssetStore;
  isFileBusy: () => boolean;
  notify: WorkspaceNotifier;
}) {
  const events = createTypedEventBus<WorkspaceEvents>();
  const controller = useSpreadsheetWorkspaceController({ events });
  const assetStore = options.imageAssetStore ?? createIndexedDbImageAssetStore();
  const attachmentAssetStore =
    options.attachmentAssetStore ?? createIndexedDbAttachmentAssetStore();
  const getWorkbook = () => controller.session.workbook;
  const getRevision = () => controller.workbookRevision.value;
  const getActiveSheet = () => controller.activeSheet.value;
  const getEvaluator = () => controller.activeSheetEvaluator.value;
  const persistence = useWorkbookPersistence({
    store: options.workbookStore ?? createIndexedDbWorkbookStore(),
    assetStore,
    attachmentAssetStore,
    getWorkbook,
    getRevision,
    replaceWorkbook: controller.replaceWorkbook,
  });
  const runtime = createWorkspaceRuntime({
    events,
    getWorkbook,
    getActiveSheet,
    getActiveAddress: () => controller.activeAddress.value,
    getSelectionRange: () => controller.activeSelectionRange.value,
    getEvaluator,
    workbookGeneration: controller.workbookGeneration,
    workbookRevision: controller.workbookRevision,
    isBusy: () => persistence.loading.value || options.isFileBusy(),
    executeCommand: controller.executeCommand,
    executeReplaceableCommand: controller.executeReplaceableCommand,
    undo: controller.undo,
    redo: controller.redo,
    selectSheet: controller.selectSheet,
    focusGrid: controller.focusCellEditor,
    notify: options.notify,
  });
  provideWorkspaceRuntime(runtime);
  provideAttachmentAssetStore(attachmentAssetStore);
  const cellEditSession = useCellEditSession({ onCommit: controller.commitCell });
  runtime.coordinator.registerEditParticipant({
    id: "cell",
    priority: 10,
    isActive: () => cellEditSession.state.active,
    flush: () => cellEditSession.finish(),
    cancel: () => cellEditSession.cancel(),
  });
  runtime.coordinator.registerClipboardOwner("cell", controller.clearGridClipboard);
  const viewState = useWorkspaceViewState({
    getWorkbook,
    getActiveSheet,
    getEvaluator,
    getWorkbookRevision: getRevision,
    getStructureRevision: () => controller.structureRevision.value,
    getWorkbookGeneration: () => controller.workbookGeneration.value,
    getSheetMutationDelta: controller.getSheetMutationDelta,
    cellEditSession,
    focusCellEditor: controller.focusCellEditor,
    setGridNavigator: controller.setGridNavigator,
    notify: runtime.notify,
    t: controller.t,
  });
  return {
    controller,
    runtime,
    cellEditSession,
    viewState,
    persistence,
    assetStore,
    attachmentAssetStore,
  } as const;
}
