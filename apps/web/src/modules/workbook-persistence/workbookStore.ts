import type { WorkbookSnapshot } from "@sheetcraft/core/serialization";

export type PersistedWorkbook = {
  revision: number;
  savedAt: number;
  snapshot: unknown;
};

export type WorkbookSaveReceipt = {
  revision: number;
  savedAt: number;
};

export type WorkbookHistoryEntry = {
  id: string;
  revision: number;
  savedAt: number;
  reason: "auto" | "replace" | "restore";
};

export type WorkbookHistoryStore = {
  list: () => Promise<WorkbookHistoryEntry[]>;
  read: (id: string) => Promise<PersistedWorkbook | undefined>;
  /** Validate the selected version before calling. Preserve any current snapshot on restore. */
  restore: (id: string, expectedRevision: number | undefined) => Promise<WorkbookSaveReceipt>;
};

export type WorkbookStore = {
  history?: WorkbookHistoryStore;
  load: () => Promise<PersistedWorkbook | undefined>;
  /** Read a damaged local copy for recovery only, without validating or migrating it. */
  readRecoverySnapshot?: () => Promise<unknown>;
  save: (
    snapshot: WorkbookSnapshot,
    expectedRevision: number | undefined,
  ) => Promise<WorkbookSaveReceipt>;
  /**
   * Replaces the browser recovery record after the UI has explicitly confirmed
   * importing a document or discarding the old copy to start blank.
   * Normal automatic and manual saves must use `save`.
   */
  replace: (snapshot: WorkbookSnapshot) => Promise<WorkbookSaveReceipt>;
};

export type WorkbookStoreErrorCode = "unavailable" | "invalid-record" | "conflict" | "quota";

export class WorkbookStoreError extends Error {
  readonly code: WorkbookStoreErrorCode;

  constructor(code: WorkbookStoreErrorCode, options?: ErrorOptions) {
    super(`Workbook storage: ${code}`, options);
    this.name = "WorkbookStoreError";
    this.code = code;
  }
}
