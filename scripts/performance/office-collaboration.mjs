// Run with Node after building Core. All data stays in memory.
import assert from "node:assert/strict";
import { createCollaborationOperation, replayCollaboration } from "@sheetcraft/core/collaboration";
import { serializeWorkbook } from "@sheetcraft/core/serialization";
import {
  createWorkbook,
  createWorkbookEvaluator,
  getActiveSheet,
  getCellContent,
  setCellContent,
  setCellValue,
} from "@sheetcraft/core/workbook";

const rows = 2048;
const sheetId = "data";
const doc = createWorkbook({ id: "offline", sheetId });
const sheet = getActiveSheet(doc);
const total = { row: 0, column: 2 };
for (let row = 0; row < rows; row++) setCellValue(sheet, { row, column: 0 }, row + 1);
setCellContent(sheet, total, { kind: "formula", formula: { source: `=A${rows}+B${rows}` } });
const baseline = { id: "base", snapshot: serializeWorkbook(doc) };
const size = (value) => Buffer.byteLength(JSON.stringify(value));

// Derive the envelope from the public API. All targets are rows in the common
// baseline, so preparing the log need not replay its prefixes for each edit.
function chain(actorId, length, edit, intent) {
  if (!length) return [];
  const first = createCollaborationOperation(
    baseline,
    [],
    { actorId, replicaId: "web" },
    actorId,
    edit,
  );
  return Array.from({ length }, (_, i) => ({
    ...first,
    id: actorId + i,
    dependencies: i ? [actorId + (i - 1)] : [],
    intent: intent(first.intent, i),
  }));
}

const writes = chain(
  "m",
  rows,
  { kind: "write-cell", sheetId, address: { row: 0, column: 1 }, value: 0 },
  (op, i) => ({
    ...op,
    target: { ...op.target, row: { operationId: null, offset: i } },
    value: { kind: "literal", value: i * 2 },
  }),
);

function measure(count) {
  const anchors = Array.from({ length: count }, (_, i) =>
    Math.floor(((i + 1) * rows) / (count + 1)),
  );
  const sample = { count, insertFirstMs: [], writeFirstMs: [] };
  let expected;
  const logs = (count ? ["a", "z"] : ["z"]).map((actor) => {
    const inserts = chain(
      actor,
      count,
      { kind: "insert-rows", sheetId, index: 0, count: 1 },
      (op, i) => ({ ...op, before: { operationId: null, offset: anchors[i] } }),
    );
    return { actor, ops: [...inserts, ...writes] };
  });
  // Authors a and z sort on either side of m. Network arrival order alternates independently.
  for (const { ops } of logs) replayCollaboration(baseline, ops);
  for (let round = 0; round < 4; round++) {
    for (const { actor, ops } of logs) {
      const log = round % 2 ? ops.slice().reverse() : ops;
      global.gc?.();
      const start = performance.now();
      const result = replayCollaboration(baseline, log);
      const elapsed = performance.now() - start;
      (actor === "a" ? sample.insertFirstMs : sample.writeFirstMs).push(+elapsed.toFixed(2));
      assert.deepEqual(result.conflicts, []);
      assert.deepEqual(result.pendingOperationIds, []);
      const output = getActiveSheet(result.workbook);
      assert.equal(output.cells.size, rows * 2 + 1);
      let inserted = 0;
      for (let i = 0; i < rows; i++) {
        if (anchors[inserted] === i) {
          for (const column of [0, 1])
            assert.ok(!getCellContent(output, { row: i + inserted, column }));
          inserted++;
        }
        const row = i + inserted;
        assert.equal(getCellContent(output, { row, column: 0 })?.value, i + 1);
        assert.equal(getCellContent(output, { row, column: 1 })?.value, 2 * i);
      }
      assert.equal(inserted, count);
      assert.equal(
        getCellContent(output, total).formula.source,
        `=A${rows + count}+B${rows + count}`,
      );
      assert.equal(
        createWorkbookEvaluator(result.workbook, sheetId).getComputedValue(total),
        rows * 3 - 2,
      );
      const snapshot = serializeWorkbook(result.workbook);
      if (expected) assert.deepEqual(snapshot, expected);
      else {
        expected = snapshot;
        sample.logBytes = size(log);
        sample.snapshotBytes = size(snapshot);
      }
    }
    logs.reverse();
  }
  return sample;
}
console.log(
  JSON.stringify(
    {
      node: process.version,
      rows,
      baselineBytes: size(baseline.snapshot),
      gc: !!global.gc,
      results: [0, 8, 32, 128].map(measure),
    },
    null,
    2,
  ),
);
