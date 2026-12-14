import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  applyWorkbookCommand,
  createMergeCellsCommand,
  createSetSheetFreezePanesCommand,
} from "@sheetcraft/core/commands";
import { serializeWorkbook, type WorkbookSnapshot } from "@sheetcraft/core/serialization";
import type { CellStyle } from "@sheetcraft/core/style";
import {
  createWorkbook,
  getActiveSheet,
  setCellContent,
  setCellStyle,
  setColumnWidth,
  setRowHeight,
} from "@sheetcraft/core/workbook";

/**
 * Produces the shared 100k-cell fixture used by the DOM and Canvas browser
 * benchmarks.  It deliberately includes formatting, borders, a merge and
 * frozen panes, so a result cannot be attributed to an empty-grid fast path.
 */
export function createFixture(options?: { rows?: number; columns?: number }): WorkbookSnapshot {
  const rows = options?.rows ?? 500;
  const columns = options?.columns ?? 200;
  const thinBorder = { style: "thin", color: "#94a3b8" } as const;
  const workbook = createWorkbook({
    id: "sheet-canvas-benchmark",
    sheetId: "benchmark-sheet",
    sheetName: "100k cells",
    dateSystem: "1900",
  });
  const sheet = getActiveSheet(workbook);

  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const address = { row, column };
      const index = row * columns + column;
      setCellContent(sheet, address, {
        kind: "literal",
        value: row === 0 ? `Column ${column + 1}` : index,
      });

      let style: CellStyle | undefined;
      if (row === 0) {
        style = {
          bold: true,
          fillColor: "#dbeafe",
          horizontalAlign: "center",
          borderBottom: { style: "medium", color: "#2563eb" },
        };
      } else if (index % 17 === 0) {
        style = {
          fillColor: index % 34 === 0 ? "#f8fafc" : "#fef3c7",
          textColor: "#1e293b",
          borderTop: thinBorder,
          borderRight: thinBorder,
          numberFormat: { kind: "number", fractionDigits: 0, useGrouping: true },
        };
      } else if (index % 29 === 0) {
        style = { wrapText: true, borderLeft: thinBorder, borderBottom: thinBorder };
      }

      if (style) {
        setCellStyle(sheet, address, style);
      }
    }
  }

  if (rows > 0) {
    setRowHeight(sheet, 0, 28);
  }
  if (columns > 0) {
    setColumnWidth(sheet, 0, 128);
  }
  if (rows > 1 && columns > 1) {
    applyWorkbookCommand(
      workbook,
      createSetSheetFreezePanesCommand(sheet.id, { rows: 1, columns: 1 }),
    );
  }
  if (rows > 3 && columns > 4) {
    applyWorkbookCommand(
      workbook,
      createMergeCellsCommand(sheet.id, {
        start: { row: 2, column: 2 },
        end: { row: 3, column: 4 },
      }),
    );
  }

  return serializeWorkbook(workbook);
}

async function main(): Promise<void> {
  const requestedRoot = process.argv.find((argument) => argument.startsWith("--workspace-root="));
  const workspaceRoot = requestedRoot
    ? resolve(requestedRoot.slice("--workspace-root=".length))
    : resolve(dirname(fileURLToPath(import.meta.url)), "../..");
  const outputPath = resolve(workspaceRoot, "output/playwright/sheet-canvas-fixture.json");
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, JSON.stringify(createFixture()));
  process.stdout.write(`${outputPath}\n`);
}

if (
  import.meta.main ||
  (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
) {
  void main();
}
