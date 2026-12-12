import type { SheetAttachmentDrawing, SheetDrawing } from "@sheetcraft/core/sheet-drawings";
import type { SheetAttachment } from "@sheetcraft/core/sheet-attachments";
import type { CellAddress } from "@sheetcraft/core/workbook";
import { areCellAddressesEqual } from "@sheetcraft/sheet-engine/selection";

export function createAttachmentDrawing(
  id: string,
  anchor: CellAddress,
  attachment: SheetAttachment,
  drawings: readonly SheetDrawing[] = [],
): SheetAttachmentDrawing {
  const document = attachment.display === "document";
  let offset = 8;
  for (const item of drawings) {
    if (item.kind === "attachment" && areCellAddressesEqual(item.anchor, anchor)) offset += 20;
  }
  return {
    id,
    kind: "attachment",
    name: attachment.filename,
    anchor: { ...anchor },
    offsetX: offset,
    offsetY: offset,
    width: document ? 360 : 220,
    height: document ? 240 : 80,
    text: "",
    shape: "rectangle",
    fill: "#ffffff",
    stroke: "#d1d5db",
    strokeWidth: 1,
    color: "#111827",
    fontSize: 14,
    bold: false,
    italic: false,
    rotation: 0,
    attachment,
  };
}
