// Run after bun run build:packages. Pass a built checkout to measure another revision.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(process.argv[2] ?? fileURLToPath(new URL("../../", import.meta.url)));
const built = (path) => import(pathToFileURL(resolve(root, "packages", path)).href);
const { createWorkbook, getActiveSheet, setCellValue } = await built("core/dist/workbook.js");
const { resolveContiguousDataRange } = await built("core/dist/data-range.js");
const { encodeXlsx } = await built("xlsx-io/dist/index.js");
const { unzipSync } = createRequire(resolve(root, "packages/xlsx-io/package.json"))(
  "fflate/browser",
);
const results = { node: process.version };

async function measure(name, run, digest) {
  const samples = [];
  let expected;
  for (let i = 0; i <= 5; i++) {
    const start = performance.now();
    const value = await run();
    const ms = performance.now() - start;
    // Warm up once. Check the result outside the timed section on every pass.
    if (!i) expected = digest(value);
    else {
      samples.push(Number(ms.toFixed(3)));
      assert.deepEqual(digest(value), expected);
    }
  }
  results[name] = { medianMs: [...samples].sort((a, b) => a - b)[2], samples, digest: expected };
}

for (const [rows, columns, reverse] of [
  [30000, 1, false],
  [30000, 1, true],
  [100, 100, false],
]) {
  const sheet = getActiveSheet(createWorkbook({ id: "audit", sheetId: "main" }));
  const start = { row: 0, column: 0 };
  for (let index = 0; index < rows; index++) {
    const row = reverse ? rows - 1 - index : index;
    for (let column = 0; column < columns; column++) setCellValue(sheet, { row, column }, row);
  }
  await measure(
    `range_${rows}x${columns}${reverse ? "_reverse" : ""}`,
    () => resolveContiguousDataRange(sheet, start),
    (range) => {
      assert.deepEqual(range, { start, end: { row: rows - 1, column: columns - 1 } });
      return range;
    },
  );
}

for (const bound of [false, true]) {
  const book = createWorkbook({ id: "audit", sheetId: "main" });
  book.cellStyles = [
    {
      id: "accent",
      name: "Audit Blue",
      category: "custom",
      includes: ["font", "fill"],
      style: { bold: true, fillColor: "#4472c4" },
    },
    {
      id: "extra",
      name: "Audit Green",
      category: "custom",
      includes: ["font", "fill"],
      style: { italic: true, fillColor: "#22bb55" },
    },
  ];
  const sheet = getActiveSheet(book);
  for (let i = 0; i < 5000; i++) {
    const def = book.cellStyles[i % 2];
    const cell = { content: { kind: "literal", value: i + 1 } };
    if (bound) {
      cell.style = { ...def.style };
      cell.namedStyle = { styleId: def.id, includes: def.includes };
    }
    sheet.cells.set(`${Math.floor(i / 32)}:${i % 32}`, cell);
  }
  await measure(
    bound ? "xlsx_5000_bound" : "xlsx_5000_plain",
    () => encodeXlsx(book),
    ({ report, bytes }) => {
      const hash = createHash("sha256").update(JSON.stringify(report));
      const parts = unzipSync(bytes);
      for (const name of Object.keys(parts).sort()) hash.update(name).update(parts[name]);
      return {
        hash: hash.digest("hex"),
        parts: Object.keys(parts).length,
        issues: report.issues.length,
      };
    },
  );
}
console.log(JSON.stringify(results, null, 2));
