import { isWordAttachment, wordAttachmentDimensionsFromBytes } from "./word-preview";
import { createAttachmentDrawing } from "../../shared/attachments/create-attachment-drawing";
import {
  prepareStoredAttachmentAsset,
  type AttachmentAssetStore,
} from "../../shared/attachments/attachmentAssetStore";
import { isInlineSheetAttachment } from "@sheetcraft/core/sheet-attachments";
import { attachmentBlob, resolveAttachmentBlob } from "../../shared/attachments/attachment-bytes";
import { ref, shallowRef } from "vue";
import { canEditCell, canUseSheetPermission } from "@sheetcraft/core/protection";
import { createSetSheetDrawingsCommand, type WorkbookCommand } from "@sheetcraft/core/commands";
import type { SheetAttachmentDrawing } from "@sheetcraft/core/sheet-drawings";
import type { Workbook, Sheet, CellAddress } from "@sheetcraft/core/workbook";
import { createBrowserIdFactory } from "../../shared/runtime/browser-id-factory";
import { downloadBlob } from "../../shared/files/download";
import { prepareAttachment } from "./attachment-file";
import { wordAttachmentDimensions } from "./word-preview";
type AttachmentInsertion = {
  id: number;
  workbook: Workbook;
  sheet: Sheet;
  address: CellAddress;
  display: "icon" | "document";
  file?: File;
};
export function useAttachmentActions(options: {
  getWorkbook: () => Workbook;
  getSheet: () => Sheet;
  getAddress: () => CellAddress;
  isBusy: () => boolean;
  flush: () => boolean;
  execute: (command: WorkbookCommand) => unknown;
  attachmentAssetStore?: AttachmentAssetStore;
  onInserted?: (drawingId: string) => void;
  onError: () => void;
}) {
  const fileInput = ref<HTMLInputElement>();
  const busy = ref(false);
  const viewing = shallowRef<SheetAttachmentDrawing>();
  const inserting = shallowRef<AttachmentInsertion>();
  const insertError = ref(false);
  let sequence = 0;
  const idFactory = createBrowserIdFactory();
  let pickerTarget: AttachmentInsertion | undefined;
  const allowed = () =>
    !options.isBusy() && canUseSheetPermission(options.getSheet(), "editObjects");
  const cloudAllowed = () =>
    !options.isBusy() &&
    canUseSheetPermission(options.getSheet(), "insertHyperlinks") &&
    canEditCell(options.getSheet(), options.getAddress());
  function requestInsert(display: "icon" | "document", file?: File) {
    if (
      (!allowed() && (display !== "document" || !cloudAllowed())) ||
      busy.value ||
      !options.flush()
    )
      return;
    inserting.value = {
      id: ++sequence,
      workbook: options.getWorkbook(),
      sheet: options.getSheet(),
      address: { ...options.getAddress() },
      display,
      file,
    };
    insertError.value = false;
    pickerTarget = undefined;
    return true;
  }
  function chooseFile() {
    if (!inserting.value || !allowed() || busy.value) return;
    pickerTarget = inserting.value;
    if (fileInput.value) {
      fileInput.value.value = "";
      fileInput.value.click();
    }
  }
  function onFiles(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    const pending = pickerTarget;
    pickerTarget = undefined;
    if (!file || !pending || !isCurrent(pending) || busy.value) return;
    inserting.value = { ...pending, file };
    insertError.value = false;
  }
  function ownsTarget(pending: AttachmentInsertion) {
    return (
      inserting.value === pending &&
      pending.workbook === options.getWorkbook() &&
      pending.sheet === options.getSheet() &&
      pending.workbook.sheets.get(pending.sheet.id) === pending.sheet
    );
  }
  function isCurrent(pending: AttachmentInsertion) {
    return ownsTarget(pending) && allowed();
  }
  function chooseCloudDocument(open: (filename?: string) => void) {
    const pending = inserting.value,
      address = options.getAddress();
    if (
      !pending ||
      pending.display !== "document" ||
      !ownsTarget(pending) ||
      busy.value ||
      !cloudAllowed() ||
      address.row !== pending.address.row ||
      address.column !== pending.address.column
    )
      return;
    close();
    open(pending.file?.name);
  }
  async function confirmInsert(display: "icon" | "document") {
    const pending = inserting.value;
    if (!pending?.file || busy.value || !isCurrent(pending)) return;
    busy.value = true;
    insertError.value = false;
    try {
      const store = options.attachmentAssetStore;
      let attachment;
      let dimensions;
      if (store) {
        const prepared = await prepareStoredAttachmentAsset(pending.file, {
          filename: pending.file.name,
          mimeType: pending.file.type,
          display,
        });
        if (!isCurrent(pending)) return;
        attachment = prepared.attachment;
        dimensions = isWordAttachment(attachment)
          ? await wordAttachmentDimensionsFromBytes(prepared.bytes, display)
          : undefined;
        if (!isCurrent(pending)) return;
        await store.put(prepared.asset);
        if (!isCurrent(pending)) return;
      } else {
        attachment = await prepareAttachment(pending.file, display);
        if (!isCurrent(pending)) return;
        dimensions = await wordAttachmentDimensions(attachment);
        if (!isCurrent(pending)) return;
      }
      const id = idFactory("attachment");
      const currentDrawings = options.getSheet().drawings ?? [];
      const drawing = createAttachmentDrawing(id, pending.address, attachment, currentDrawings);
      if (dimensions) Object.assign(drawing, dimensions);
      const accepted = options.execute(
        createSetSheetDrawingsCommand(pending.sheet.id, [...currentDrawings, drawing]),
      );
      if (!isCurrent(pending)) return;
      if (accepted !== true) throw new Error("Attachment insertion was refused.");
      inserting.value = undefined;
      options.onInserted?.(drawing.id);
    } catch {
      if (isCurrent(pending)) insertError.value = true;
    } finally {
      busy.value = false;
    }
  }
  function download(drawing: SheetAttachmentDrawing): Promise<void> | void {
    if (isInlineSheetAttachment(drawing.attachment)) {
      try {
        downloadBlob(attachmentBlob(drawing.attachment), drawing.attachment.filename);
      } catch {
        options.onError();
      }
      return;
    }
    return resolveAttachmentBlob(drawing.attachment, options.attachmentAssetStore)
      .then((blob) => {
        downloadBlob(blob, drawing.attachment.filename);
      })
      .catch(() => {
        options.onError();
      });
  }
  function close() {
    viewing.value = undefined;
    inserting.value = undefined;
    pickerTarget = undefined;
    insertError.value = false;
  }
  return {
    fileInput,
    busy,
    viewing,
    inserting,
    insertError,
    requestInsert,
    chooseFile,
    onFiles,
    confirmInsert,
    chooseCloudDocument,
    download,
    close,
  };
}
