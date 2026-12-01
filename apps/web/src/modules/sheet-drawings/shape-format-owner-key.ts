import type { ShapeFormatOwner } from "./shape-format-pane-model";

export function shapeFormatOwnerKey(owner: Readonly<ShapeFormatOwner>): string {
  return JSON.stringify([owner.workbookId, owner.sheetId, owner.drawingId, owner.sessionId]);
}
