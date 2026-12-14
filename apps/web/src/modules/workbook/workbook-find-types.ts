import type { SheetSearchFormat, SheetSearchOptions } from "@sheetcraft/core/search";
import type { SheetGoToOptions } from "@sheetcraft/core/go-to";
import type { CellAddress } from "@sheetcraft/core/workbook";

export type WorkbookFindOptions = Required<
  Pick<SheetSearchOptions, "order" | "lookIn" | "matchCase" | "matchEntireCell" | "matchWidth">
> & { scope: "sheet" | "workbook" };

export const DEFAULT_WORKBOOK_FIND_OPTIONS: WorkbookFindOptions = {
  scope: "sheet",
  order: "rows",
  lookIn: "smart",
  matchCase: false,
  matchEntireCell: false,
  matchWidth: false,
};

export type WorkbookFindResult = {
  /** Stable result identity when an address alone is not unique. */
  id?: string;
  workbookName: string;
  sheetId: string;
  sheetName: string;
  definedName: string;
  address: CellAddress;
  addressLabel: string;
  value: string;
  formula: string;
};

export type WorkbookFindFormatMode = "fill" | "font" | "colors" | "all";

export type WorkbookFindMode = "find" | "replace" | "goto";

export type WorkbookFindDirection = "forward" | "backward";

export type WorkbookFindCriteriaState = {
  query: string;
  history: readonly string[];
  options: WorkbookFindOptions;
  expanded: boolean;
  format?: SheetSearchFormat;
  formatSummary?: string;
};

export type WorkbookFindFormatActions = {
  pick(mode: WorkbookFindFormatMode): void;
  configure(): void;
  clear(): void;
};

export type WorkbookFindCriteriaActions = {
  updateQuery(query: string): void;
  find(direction: WorkbookFindDirection): void;
  updateOptions(options: Partial<WorkbookFindOptions>): void;
  updateExpanded(expanded: boolean): void;
  format: WorkbookFindFormatActions;
};

export type WorkbookFindNavigationActions = {
  locate(options: SheetGoToOptions): void;
  selectFindResult(result: WorkbookFindResult): void;
  selectGoToResult(result: WorkbookFindResult): void;
  selectAllFindResults?: () => void;
  selectAllGoToResults?: () => void;
};
