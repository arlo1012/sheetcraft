import type { Workbook } from "@sheetcraft/core/workbook";
import type { ImageTransform } from "@sheetcraft/core/workbook";

export type AbortSignalLike = Readonly<{ aborted: boolean }>;

export type XlsxCompatibilitySeverity = "warning" | "block";

export type XlsxCompatibilityCode =
  | "archive-invalid"
  | "archive-limit"
  | "archive-encrypted"
  | "archive-unsupported-compression"
  | "archive-unsafe-path"
  | "macro-content"
  | "drawing-or-media"
  | "external-content"
  | "chart-cache-normalized"
  | "formula-cache-discarded"
  | "formula-definition-omitted"
  | "formula-not-calculated"
  | "filter-omitted"
  | "filter-row-visibility"
  | "filter-table-normalized"
  | "table-totals-numeric-constant"
  | "advanced-filter-criteria-omitted"
  | "image-omitted"
  | "style-omitted"
  | "number-format-omitted"
  | "number-format-degraded"
  | "dimension-approximated"
  | "textbox-layout-normalized"
  | "picture-geometry-approximated"
  | "date-normalized"
  | "cell-value-omitted"
  | "feature-omitted"
  | "worksheet-extension-omitted";

export type XlsxCompatibilityIssue = Readonly<{
  code: XlsxCompatibilityCode;
  severity: XlsxCompatibilitySeverity;
  count: number;
  locations: readonly string[];
}>;

export type XlsxCompatibilityReport = Readonly<{
  issues: readonly XlsxCompatibilityIssue[];
}>;

export type XlsxDecodeOptions = Readonly<{
  signal?: AbortSignalLike;
}>;

export type XlsxDecodeResult = Readonly<{
  workbook: Workbook;
  report: XlsxCompatibilityReport;
  /** Referenced, bounded raster resources. Runtime adapters validate pixels and remap asset IDs. */
  images?: readonly XlsxImportedImage[];
}>;

export type XlsxEncodeResult = Readonly<{
  bytes: Uint8Array;
  report: XlsxCompatibilityReport;
}>;

/** A raster image prepared by the runtime adapter for XLSX export. */
export type XlsxImageAsset = Readonly<{
  assetId: string;
  /** Identifies the already-baked crop/rotation/flip variant. */
  transform?: ImageTransform;
  bytes: Uint8Array;
  extension: "png" | "jpeg" | "gif";
  width: number;
  height: number;
}>;

export type XlsxImportedImage = Readonly<Pick<XlsxImageAsset, "assetId" | "bytes" | "extension">>;

export type XlsxEncodeOptions = Readonly<{
  images?: readonly XlsxImageAsset[];
  /** Actual output basename used by native PivotChart identities; defaults to workbook.xlsx. */
  filename?: string;
}>;

export class XlsxCompatibilityError extends Error {
  readonly report: XlsxCompatibilityReport;

  constructor(message: string, report: XlsxCompatibilityReport) {
    super(message);
    this.name = "XlsxCompatibilityError";
    this.report = report;
  }
}

export class XlsxAbortError extends Error {
  constructor() {
    super("XLSX operation was aborted.");
    this.name = "XlsxAbortError";
  }
}
