import { deserializeWorkbook, serializeWorkbook } from "@sheetcraft/core/serialization";
import {
  decodeXlsx,
  decryptOfficeFile,
  encodeXlsx,
  encryptOfficeFile,
  inspectXlsm,
  isOfficeEncryptedFile,
} from "@sheetcraft/xlsx-io";
import type { XlsxWorkerRequest, XlsxWorkerResponse } from "./xlsxWorkerProtocol";

export async function runXlsxTask(
  request: XlsxWorkerRequest,
  respond: (response: XlsxWorkerResponse, transfer?: Transferable[]) => void,
): Promise<void> {
  if (request.type === "inspect-xlsm") {
    const inspection = await inspectXlsm(new Uint8Array(request.bytes));
    respond({ id: request.id, ok: true, type: "inspect-xlsm", inspection });
    return;
  }
  if (request.type === "decode") {
    const input = new Uint8Array(request.bytes);
    const plaintext = isOfficeEncryptedFile(input)
      ? decryptOfficeFile(input, request.password ?? "")
      : input;
    const result = await decodeXlsx(plaintext);
    const images = result.images?.map((image) => ({
      ...image,
      bytes: new Uint8Array(image.bytes).buffer,
    }));
    respond(
      {
        id: request.id,
        ok: true,
        type: "decode",
        snapshot: serializeWorkbook(result.workbook),
        ...(images?.length ? { images } : {}),
        report: result.report,
      },
      images?.map((image) => image.bytes),
    );
    return;
  }
  const result = await encodeXlsx(deserializeWorkbook(request.snapshot), {
    filename: request.filename,
    images: request.images?.map((image) => ({
      ...image,
      bytes: new Uint8Array(image.bytes),
    })),
  });
  const bytes = new Uint8Array(
    request.password ? encryptOfficeFile(result.bytes, request.password) : result.bytes,
  ).buffer;
  respond(
    {
      id: request.id,
      ok: true,
      type: "encode",
      bytes,
      report: result.report,
    },
    [bytes],
  );
}
