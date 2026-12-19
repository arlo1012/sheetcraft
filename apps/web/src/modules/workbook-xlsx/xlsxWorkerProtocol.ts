import type { WorkbookSnapshot } from "@sheetcraft/core/serialization";
import type { XlsmInspection, XlsxImageAsset } from "@sheetcraft/xlsx-io";

export type XlsxCompatibilitySeverity = "warning" | "block";

export type XlsxCompatibilityIssue = {
  code: string;
  severity: XlsxCompatibilitySeverity;
  count: number;
  locations: readonly string[];
};

export type XlsxCompatibilityReport = {
  issues: readonly XlsxCompatibilityIssue[];
};

/** Send the backing buffer as a transferable. The worker restores the codec's byte view. */
export type XlsxWorkerImage = Omit<XlsxImageAsset, "bytes"> & { bytes: ArrayBuffer };

/** Original, untrusted image bytes decoded and content-addressed by the Web adapter. */
export type XlsxWorkerImportedImage = Pick<XlsxWorkerImage, "assetId" | "bytes" | "extension">;

export type XlsxWorkerRequest =
  | { id: string; type: "decode"; bytes: ArrayBuffer; password?: string }
  | { id: string; type: "inspect-xlsm"; bytes: ArrayBuffer }
  | {
      id: string;
      type: "encode";
      snapshot: WorkbookSnapshot;
      password?: string;
      images?: readonly XlsxWorkerImage[];
      filename?: string;
    };

export type XlsxWorkerResponse =
  | { id: string; ok: true; type: "inspect-xlsm"; inspection: XlsmInspection }
  | {
      id: string;
      ok: true;
      type: "decode";
      snapshot: WorkbookSnapshot;
      images?: readonly XlsxWorkerImportedImage[];
      report: XlsxCompatibilityReport;
    }
  | {
      id: string;
      ok: true;
      type: "encode";
      bytes: ArrayBuffer;
      report: XlsxCompatibilityReport;
    }
  | { id: string; ok: false; error: XlsxWorkerError };

export type XlsxWorkerError = {
  code?:
    | "password-required"
    | "incorrect-password"
    | "unsupported-encryption"
    | "invalid-encrypted-file";
  message: string;
  report?: XlsxCompatibilityReport;
};
