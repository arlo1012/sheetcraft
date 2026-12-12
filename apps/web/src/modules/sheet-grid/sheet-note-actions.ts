import type { CellAddress, CellNoteBox } from "@sheetcraft/core/workbook";

export type SheetNoteSave = {
  text: string;
  author: string;
  restoreFocus?: boolean;
};

export type SheetNoteBoxChange = { address: CellAddress; box: CellNoteBox };

export type SheetNoteActions = {
  edit: (address: CellAddress) => void;
  save: (payload: SheetNoteSave) => void;
  cancel: () => void;
  updateBox: (payload: SheetNoteBoxChange) => void;
};
