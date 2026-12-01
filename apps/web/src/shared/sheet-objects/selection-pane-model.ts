export type SheetObjectSelectionKind =
  | "shape"
  | "textBox"
  | "equation"
  | "shapeGroup"
  | "picture"
  | "pictureGroup"
  | "chart"
  | "slicer"
  | "control"
  | "camera"
  | "attachment";

export type SheetObjectOrderAction =
  | "bring-forward"
  | "send-backward"
  | "bring-front"
  | "send-back";

export interface SheetObjectSelectionRow {
  readonly path: readonly string[];
  readonly name: string;
  readonly kind: SheetObjectSelectionKind;
  readonly depth: number;
  readonly selected: boolean;
  readonly canEdit: boolean;
  readonly visible?: boolean;
  readonly hiddenByAncestor?: boolean;
  readonly canToggleVisibility?: boolean;
  readonly sourceKey?: string;
}

export interface SheetObjectSelectionLabels {
  selectionPane: string;
  close: string;
  order: string;
  bringForward: string;
  sendBackward: string;
  bringFront: string;
  sendBack: string;
  showAll: string;
  hideAll: string;
  selectAll?: string;
  selectionHint: string;
  empty: string;
  select: string;
  name: string;
  hide: string;
  show: string;
  inheritedHidden: string;
  rejected: string;
  selectRejected: string;
  renameRejected: string;
  nameRequired: string;
  visibilityRejected: string;
  expandGroup?: string;
  collapseGroup?: string;
  kinds: Record<SheetObjectSelectionKind, string>;
}
