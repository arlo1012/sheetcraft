import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { freemem } from "node:os";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { serializeWorkbook } from "@sheetcraft/core/serialization";
import { createWorkbook, getActiveSheet, setCellValue } from "@sheetcraft/core/workbook";
import {
  admission,
  compactNumericCellListMinimum,
  describeCapacity,
  expectedSummary,
} from "./office-capacity.mjs";
import { createOfficeFixture } from "./office-fixture.mjs";

const GiB = 1024 ** 3;
const executable = fileURLToPath(new URL("./office-capacity.mjs", import.meta.url));

test("compact lower bound matches actual zero-valued dense cells across row digit boundaries", () => {
  for (const rows of [1, 10, 11, 100, 101]) {
    const workbook = createWorkbook({ id: "capacity-test", sheetId: "data" });
    const sheet = getActiveSheet(workbook);
    for (let row = 0; row < rows; row += 1) {
      for (let column = 0; column < 8; column += 1) setCellValue(sheet, { row, column }, 0);
    }
    const encoded = JSON.stringify(serializeWorkbook(workbook).sheets[0].cells);
    assert.equal(compactNumericCellListMinimum(rows, 8), encoded.length);
  }
});

test("rejects the million-by-eight before creating any populated sample and reports distinct file limits", () => {
  const sample = describeCapacity("ledger", 1_000_000);
  assert.equal(sample.minimumCompactCellListUnits, 615_111_121);
  assert.equal(sample.limits.exceedV8SingleString, true);
  assert.equal(sample.limits.exceedXlsxCellLimit, true);
  assert.equal(sample.limits.workbookIdbAssessed, false);
  assert.equal(admission(sample, 30 * GiB, "win32"), "v8-single-string-bound");
  const result = spawnSync(
    process.execPath,
    [executable, "--profile", "ledger", "--rows", "1000000"],
    { encoding: "utf8", timeout: 8000 },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).results[0].reason, "v8-single-string-bound");
});

test("gates large cases on available RAM and a hard commitment limit, and caps upward extrapolation", () => {
  const sample = describeCapacity("values", 1_000_000);
  assert.equal(sample.limits.exceedXlsxCellLimit, false);
  assert.equal(sample.limits.exceedV8SingleString, false);
  assert.equal(admission(sample, 12 * GiB - 1, "win32"), "insufficient-host-memory");
  assert.equal(admission(sample, 12 * GiB, "win32"), undefined);
  assert.equal(admission(sample, 12 * GiB, "linux"), "no-hard-process-memory-guard");
  const expanded = describeCapacity("values", 1_000_000, {
    cells: 500_000,
    peakCommitBytes: 1 * GiB,
  });
  assert.equal(admission(expanded, 30 * GiB, "win32"), "preflight-memory-budget");
});

test("binds the checksum to the prior ledger fixture and the high-fan-out formula endpoints", () => {
  assert.equal(
    expectedSummary("ledger", 32).total,
    createOfficeFixture("ledger", 32).description.expectedNetTotal,
  );
  assert.deepEqual(expectedSummary("formula", 32), {
    first: 4,
    last: 66,
    total: 1120,
    lastFormula: "=B32*2",
  });
  assert.equal(expectedSummary("values", 1_000_000).total, 500_000_500_000);
});

test(
  "checks actual tiny spreadsheet results in subprocesses, including save, undo and recovery",
  { skip: freemem() < 2 * GiB },
  () => {
    const result = spawnSync(process.execPath, [executable, "--smoke"], {
      encoding: "utf8",
      timeout: 30_000,
    });
    assert.equal(result.status, 0, result.stderr || result.stdout);
    const { results } = JSON.parse(result.stdout);
    assert.equal(results.length, 3);
    for (const report of results) {
      assert.equal(report.status, "passed");
      assert.equal(report.snapshotVersion, 116);
      assert.equal(report.recovered.total, report.summary.total);
      assert.equal(report.recovered.last, report.summary.last);
      assert.ok(report.savedJsonUnits >= report.minimumCompactCellListUnits);
      assert.ok(report.savedJsonBytes >= report.savedJsonUnits);
      assert.ok(report.peakRssBytes > 0);
      if (process.platform === "win32")
        assert.ok(report.peakCommitBytes > 0 && report.peakCommitBytes < 2 * GiB);
    }
    assert.equal(results.find(({ profile }) => profile === "formula").summary.rootEditTotal, 1186);
  },
);

test("rejects an empty row argument instead of falling through to the default large ladder", () => {
  const result = spawnSync(process.execPath, [executable, "--profile", "values", "--rows", ""], {
    encoding: "utf8",
    timeout: 8000,
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /--rows requires --profile and decimal rows/u);
});
