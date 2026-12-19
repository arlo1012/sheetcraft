import { createHash } from "node:crypto";
import { serializeWorkbook } from "@sheetcraft/core/serialization";
import {
  createWorkbook,
  getActiveSheet,
  setCellContent,
  setCellValue,
} from "@sheetcraft/core/workbook";

export const workloads = ["ledger", "formula", "sparse"];

// The first two workloads have identical inputs and results. In the second,
// G and H are dependent formulas so changing A must invalidate both.
export function createOfficeFixture(workload, rows = workload === "sparse" ? 1_000_000 : 100_000) {
  if (!workloads.includes(workload)) throw new Error("Unknown workload: " + workload);
  if (!Number.isInteger(rows) || rows < 2 || rows > 1_048_576) throw new RangeError("Invalid rows");
  const workbook = createWorkbook({ id: "office-benchmark", sheetId: "data", sheetName: "Data" });
  const sheet = getActiveSheet(workbook);
  const formulas = workload === "formula";
  const populated = workload === "sparse" ? Math.min(1000, rows) : rows;
  let total = 0;
  for (let i = 0; i < populated; i++) {
    // Include both ends of the requested span without allocating the gaps.
    const row = Math.floor((i * (rows - 1)) / (populated - 1));
    const n = row + 1;
    const quantity = 1 + (row % 20);
    const price = 10 + ((row * 17) % 97);
    const discount = row % 5;
    const amount = quantity * price;
    const values = [quantity, "Item " + n, price, discount, "Region " + (row % 8), n];
    total += amount - discount;
    if (formulas) {
      setCellContent(
        sheet,
        { row, column: 6 },
        {
          kind: "formula",
          formula: { source: `=A${n}*C${n}` },
        },
      );
      setCellContent(
        sheet,
        { row, column: 7 },
        {
          kind: "formula",
          formula: { source: `=G${n}-D${n}` },
        },
      );
    } else {
      values.push(amount, amount - discount);
    }
    values.forEach((value, column) => setCellValue(sheet, { row, column }, value));
  }
  if (formulas) {
    const anchor = { row: 0, column: 7 };
    sheet.conditionalFormats = [
      {
        id: "large-amount",
        anchor,
        ranges: [{ start: anchor, end: { row: rows - 1, column: 7 } }],
        condition: { kind: "formula", formula: "=H1>1000" },
        style: { fillColor: "#FDE68A" },
      },
    ];
  }
  const snapshot = serializeWorkbook(workbook);
  const json = JSON.stringify(snapshot);
  const digest = createHash("sha256").update(json).digest("hex");
  return {
    json,
    description: {
      workload,
      rows,
      columns: 8,
      cells: sheet.cells.size,
      formulas: formulas ? 2 * rows : 0,
      conditionalFormats: sheet.conditionalFormats.length,
      expectedNetTotal: total,
      bytes: Buffer.byteLength(json),
      digest,
    },
  };
}
