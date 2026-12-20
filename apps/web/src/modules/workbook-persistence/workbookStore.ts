import type { WorkbookSnapshot } from "@sheetcraft/core/serialization";

/** Only these source warnings can survive a local save. They confer no trust. */
export const xlsxSourceWarnings = [
  ["xlsxWorksheetExtensionLoss", "worksheet-extension-omitted"],
  ["xlsxFormulaDefinitionLoss", "formula-definition-omitted"],
] as const;
type LossKey = (typeof xlsxSourceWarnings)[number][0];
type SourceLoss = Readonly<{ count: number; locations: readonly string[] }>;
export type WorkbookLocalMetadata = Readonly<Partial<Record<LossKey, SourceLoss>>>;

const MAX_LOSS_LOCATIONS = 10;
const MAX_LOSS_LOCATION_LENGTH = 768;

export function readWorkbookLocalMetadata(value: unknown): WorkbookLocalMetadata | undefined {
  if (!value || typeof value !== "object") return undefined;
  const result: Partial<Record<LossKey, SourceLoss>> = {};
  for (const [key] of xlsxSourceWarnings) {
    if (!Object.hasOwn(value, key)) continue;
    const loss = (value as Record<LossKey, unknown>)[key];
    if (!loss || typeof loss !== "object" || !Object.hasOwn(loss, "count")) continue;
    const { count, locations } = loss as { count?: unknown; locations?: unknown };
    if (typeof count !== "number" || !Number.isSafeInteger(count) || count < 1) continue;
    result[key] = {
      count,
      locations: Array.isArray(locations)
        ? locations
            .slice(0, Math.min(count, MAX_LOSS_LOCATIONS))
            .flatMap((location) =>
              typeof location === "string" ? [location.slice(0, MAX_LOSS_LOCATION_LENGTH)] : [],
            )
        : [],
    };
  }
  return Object.keys(result).length ? result : undefined;
}

export type PersistedWorkbook = {
  revision: number;
  savedAt: number;
  snapshot: unknown;
  localMetadata?: WorkbookLocalMetadata;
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
    localMetadata?: WorkbookLocalMetadata,
  ) => Promise<WorkbookSaveReceipt>;
  /**
   * Replaces the browser recovery record after the UI has explicitly confirmed
   * importing a document or discarding the old copy to start blank.
   * Normal automatic and manual saves must use `save`.
   */
  replace: (
    snapshot: WorkbookSnapshot,
    localMetadata?: WorkbookLocalMetadata,
  ) => Promise<WorkbookSaveReceipt>;
  /** Recovery can discard a damaged record, but must still reject a different valid revision. */
  replaceIfUnchanged?: (
    snapshot: WorkbookSnapshot,
    expectedRevision: number | undefined,
    localMetadata?: WorkbookLocalMetadata,
    recovery?: "discard-invalid",
  ) => Promise<WorkbookSaveReceipt>;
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

export function isWorkbookStoreConflict(cause: unknown): boolean {
  return cause instanceof WorkbookStoreError && cause.code === "conflict";
}
