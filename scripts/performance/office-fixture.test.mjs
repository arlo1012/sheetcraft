import assert from "node:assert/strict";
import test from "node:test";
import { createWorkbookCalculationSession } from "@sheetcraft/core/formula";
import { deserializeWorkbook } from "@sheetcraft/core/serialization";
import { getActiveSheet } from "@sheetcraft/core/workbook";
import { createOfficeFixture } from "./office-fixture.mjs";
import { summarize } from "./office-browser.mjs";

test("latencies use the nearest rank and fail closed for missing or invalid samples", () => {
  const values = Array.from({ length: 100 }, (_, index) => 100 - index);
  assert.deepEqual(summarize(values), { samples: 100, medianMs: 50, p95Ms: 95, maxMs: 100 });
  assert.equal(values[0], 100);
  for (const invalid of [[], [-1], [NaN], [Infinity]]) assert.throws(() => summarize(invalid));
});

test("ledger and formula fixtures have equal values and reproducible snapshots", () => {
  for (const workload of ["ledger", "formula"]) {
    const { json, description } = createOfficeFixture(workload, 120);
    assert.equal(createOfficeFixture(workload, 120).description.digest, description.digest);
    const book = deserializeWorkbook(JSON.parse(json));
    const sheet = getActiveSheet(book);
    assert.equal(sheet.cells.size, 960);
    assert.equal(sheet.conditionalFormats.length, workload === "formula" ? 1 : 0);
    const evaluator = createWorkbookCalculationSession(book).getEvaluator(sheet.id);
    let sum = 0;
    for (let row = 0; row < 120; row++) {
      const value = evaluator.getComputedValue({ row, column: 7 });
      assert.equal(value, (1 + (row % 20)) * (10 + ((row * 17) % 97)) - (row % 5));
      sum += value;
    }
    assert.equal(sum, description.expectedNetTotal);
  }
});

test("the million row fixture spans the requested extent without padding empty rows", () => {
  const { json, description } = createOfficeFixture("sparse");
  const sheet = getActiveSheet(deserializeWorkbook(JSON.parse(json)));
  assert.equal(description.cells, 8000);
  assert.equal(sheet.cells.size, 8000);
  assert.equal(sheet.cells.get("999999:5").content.value, 1_000_000);
  assert.ok(!sheet.cells.has("1:0"));
  assert.throws(() => createOfficeFixture("bad"), /Unknown workload/);
  assert.throws(() => createOfficeFixture("formula", 1_048_577), RangeError);
});
