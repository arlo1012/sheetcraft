import type { Workbook } from "@sheetcraft/core/workbook";
import { decodeWithNativeXlsx, encodeWithNativeXlsx } from "./codec.js";
import { mergeCompatibilityReports } from "./report.js";
import {
  XlsxAbortError,
  XlsxCompatibilityError,
  type XlsxDecodeOptions,
  type XlsxDecodeResult,
  type XlsxEncodeOptions,
  type XlsxEncodeResult,
} from "./types.js";
import { preflightAndExtractXlsxArchive } from "./zip-preflight.js";

export {
  XlsxAbortError,
  XlsxCompatibilityError,
  type AbortSignalLike,
  type XlsxCompatibilityCode,
  type XlsxCompatibilityIssue,
  type XlsxCompatibilityReport,
  type XlsxCompatibilitySeverity,
  type XlsxDecodeOptions,
  type XlsxDecodeResult,
  type XlsxEncodeResult,
  type XlsxEncodeOptions,
  type XlsxImageAsset,
  type XlsxImportedImage,
} from "./types.js";

function assertNotAborted(options: XlsxDecodeOptions | undefined): void {
  if (options?.signal?.aborted) throw new XlsxAbortError();
}

export async function decodeXlsx(
  bytes: Uint8Array,
  options?: XlsxDecodeOptions,
): Promise<XlsxDecodeResult> {
  assertNotAborted(options);
  const {
    report: preflight,
    entries,
    nativeCharts,
    decodedTexts,
  } = await preflightAndExtractXlsxArchive(bytes, options?.signal);
  assertNotAborted(options);
  const decoded = await decodeWithNativeXlsx(entries, { nativeCharts, decodedTexts });
  return { ...decoded, report: mergeCompatibilityReports(preflight, decoded.report) };
}

export async function encodeXlsx(
  workbook: Workbook,
  options?: XlsxEncodeOptions,
): Promise<XlsxEncodeResult> {
  const filename = options?.filename?.trim();
  if (filename && /\.xlsm$/i.test(filename)) {
    throw new XlsxCompatibilityError("XLSX export cannot preserve a macro-enabled workbook.", {
      issues: [{ code: "macro-content", severity: "block", count: 1, locations: [filename] }],
    });
  }
  return encodeWithNativeXlsx(workbook, options);
}

export {
  encryptOfficeFile,
  decryptOfficeFile,
  isOfficeEncryptedFile,
  OfficeEncryptionError,
  type OfficeEncryptionCode,
} from "./encryption.js";

export { inspectXlsm, type XlsmInspection } from "./xlsm-inspection.js";
