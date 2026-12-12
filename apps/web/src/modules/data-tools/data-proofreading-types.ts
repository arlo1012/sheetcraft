import type {
  DataProofreadingKind,
  DataProofreadingReason,
} from "@sheetcraft/core/data-proofreading";

export type DataProofreadingIssueKind = DataProofreadingKind;

/** Display model for the data proofreading result list. */
export type DataProofreadingIssue = {
  id: string;
  type: DataProofreadingIssueKind;
  reason: DataProofreadingReason;
  address: string;
  currentValue: string;
  proposedValue?: string;
  /** Only a deterministic proposal may be applied by the bulk actions. */
  safe: boolean;
};

export type DataProofreadingDraft = {
  range: string;
};
