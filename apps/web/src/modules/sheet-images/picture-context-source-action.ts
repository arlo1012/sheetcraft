/** Existing source operations shared by picture context menus and the source ribbon. */
export type PictureContextSourceAction =
  | "replace"
  | "save"
  | "crop"
  | "annotate"
  | "preview"
  | "format";

/** Operations captured for the selection that opened a picture context menu. */
export type PictureContextMenuActions = Record<PictureContextSourceAction, () => void> & {
  copy: () => void;
  cut: () => void;
  paste: () => void;
  delete: () => void;
  convert: () => void;
  ungroup?: () => void;
  close: (restoreFocus: boolean) => void;
};
