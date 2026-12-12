// Run after building Core in each checkout. No workbook, renderer or DOM is involved.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = process.argv[2] ?? fileURLToPath(new URL("../../", import.meta.url));
const { DependencyGraph } = await import(
  pathToFileURL(resolve(root, "packages/core/dist/formula/calculation-session.js")).href
);

function median(samples) {
  return +samples.sort((a, b) => a - b)[Math.floor(samples.length / 2)].toFixed(5);
}

function measure(size) {
  const sheetId = "data";
  const ranges = Array.from({ length: size }, (_, row) => ({
    sheetId,
    start: { row, column: 1 },
    end: { row, column: 1 },
  }));
  const keys = ranges.map((_, row) => `out|${row}:0`);
  const graph = new DependencyGraph();
  const build = [];
  for (let run = 0; run < 8; run++) {
    graph.clear();
    globalThis.gc?.();
    const start = performance.now();
    for (let i = 0; i < size; i++) graph.updateFormula(keys[i], [], [ranges[i]], false, []);
    if (run) build.push(performance.now() - start);
  }
  const batches = Array.from({ length: 13 }, (_, k) =>
    Array.from({ length: 64 }, (_, i) => ({
      sheetId,
      address: ranges[(k * 101 + i * 37 + 149) % size].start,
    })),
  );
  for (const edits of batches) {
    const expected = new Set(edits.flatMap(({ address: { row } }) => [`data|${row}:1`, keys[row]]));
    assert.deepEqual(graph.collectDirty(edits), expected);
  }
  const lookup = [];
  for (let run = 0; run < 12; run++) {
    const start = performance.now();
    for (const edits of batches) graph.collectDirty(edits);
    if (run >= 3) lookup.push((performance.now() - start) / batches.length);
  }
  return { size, buildMs: median(build), lookup64Ms: median(lookup) };
}

console.log(JSON.stringify({ node: process.version, results: [64, 100000].map(measure) }, null, 2));
