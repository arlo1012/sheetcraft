import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { officeCases } from "./office-core.mjs";

test("admits the bounded office gradients and rejects unsafe custom ranges", () => {
  const cases = officeCases();
  assert.equal(cases.length, 8);
  assert.deepEqual(
    officeCases("sparse").map(({ rows }) => rows),
    [100_000, 1_000_000],
  );
  assert.deepEqual(
    officeCases("formula").map(({ rows }) => rows),
    [10_000, 50_000, 100_000],
  );
  assert.throws(() => officeCases("formula", 100_001), RangeError);
  assert.throws(() => officeCases("sparse", 1_048_577), RangeError);
  assert.throws(() => officeCases("sparse", "0x100"), RangeError);
  assert.throws(() => officeCases(undefined, 1000), RangeError);
  assert.throws(() => officeCases("unknown"), /Unknown office workload/);
});

test("isolated samples verify filter, paste, undo, calculation, and restored workbook invariants", () => {
  const command = fileURLToPath(new URL("./office-core.mjs", import.meta.url));
  for (const [workload, rows] of [
    ["ledger", 160],
    ["formula", 160],
    ["sparse", 1201],
  ]) {
    const report = JSON.parse(
      execFileSync(process.execPath, [command, "--workload", workload, "--rows", String(rows)], {
        encoding: "utf8",
      }),
    );
    const [sample] = report.results;
    assert.equal(sample.fixture.rows, rows);
    assert.equal(sample.checks.pasteRows, 128);
    assert.deepEqual(sample.checks.remote, { row: rows - 1, column: 7 });
    assert.equal(sample.checks.baseNet, sample.fixture.expectedNetTotal);
    assert.equal(sample.checks.undoNet, sample.checks.baseNet);
    if (workload === "formula") {
      assert.equal(sample.checks.restoredNet, sample.checks.baseNet + 73420);
      assert.equal(sample.checks.restoredFormula, "=G160-D160");
    } else {
      assert.equal(sample.checks.restoredNet, sample.checks.baseNet);
      assert.equal(sample.checks.restoredFormula, null);
    }
    assert.ok(sample.phases.recalculateAll.wallMs >= 0);
    assert.ok(sample.phases.filterAndScan.cpuMs >= 0);
    assert.ok(sample.memory.peakSampledHeapBytes > 0);
    assert.ok(sample.memory.peakRssBytes >= sample.memory.peakSampledHeapBytes);
  }
});
