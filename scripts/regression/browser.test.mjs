import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { checkCell, exerciseGrid, press, waitForGrid } from "./browser-grid.mjs";
import { processMemoryPeaks } from "../performance/office-memory.mjs";
import { reloadTimings } from "../performance/office-batch.mjs";

const idle = { cell: "J2", editing: false, draft: "", input: "" };

test("reload timing keeps the result getter separate and rejects ambiguous samples", () => {
  const marks = { requests: 1, reads: 1, start: 10, success: 12, access: 12, end: 18 };
  assert.deepEqual(reloadTimings(marks, 38), {
    beforeRequestMs: 10,
    requestToSuccessMs: 2,
    successToAccessMs: 0,
    readResultMs: 6,
    afterReadMs: 20,
  });
  for (const patch of [
    { requests: 2 },
    { reads: 0 },
    { reads: 2 },
    { end: 39 },
    { success: 9 },
    { access: NaN },
  ])
    assert.throws(() => reloadTimings({ ...marks, ...patch }, 38));
});

test("browser memory peaks exclude partial process lists and require repeated samples", () => {
  const complete = { requested: 3, measured: 3, privateBytes: 300, workingSetBytes: 410 };
  const partial = { requested: 3, measured: 2, privateBytes: 900, workingSetBytes: 980 };
  assert.throws(() => processMemoryPeaks([partial, complete]), /Insufficient complete/);
  assert.deepEqual(
    processMemoryPeaks([
      complete,
      partial,
      { ...complete, privateBytes: 320, workingSetBytes: 380 },
    ]),
    {
      completeSamples: 2,
      peakPrivateBytes: 320,
      peakWorkingSetBytes: 410,
    },
  );
});

test("the runner rejects unsafe fixture names and ambiguous browser scenarios", () => {
  const script = fileURLToPath(new URL("./browser.mjs", import.meta.url));
  for (const args of [
    ["--benchmark", "../bad"],
    ["--cpu-slowdown", "2"],
    ["--benchmark", "ledger", "--cpu-slowdown", "1"],
    ["--benchmark", "formula", "--cpu-slowdown", "2.5"],
    ["--benchmark", "formula", "--cpu-slowdown", "7"],
    ["--benchmark", "formula", "--clipboard"],
    ["--plugin", "active"],
    ["--small"],
    ["--benchmark", "sparse", "--small"],
    ["--long"],
    ["--batch"],
    ["--process-memory"],
    ["--reload-timing"],
    ["--benchmark", "ledger", "--reload-timing"],
    ["--benchmark", "formula", "--batch", "--reload-timing", "--process-memory"],
    ["--benchmark", "ledger", "--process-memory"],
    ["--benchmark", "sparse", "--batch"],
    ["--benchmark", "formula", "--batch", "--long"],
    ["--benchmark", "ledger", "--batch", "--plugin", "active"],
    ["--clipboard", "--long"],
    ["--benchmark", "sparse", "--plugin", "../bad"],
    ["--extensions", "--benchmark", "sparse"],
    ["--extensions", "--assistant"],
    ["--layout", "--assistant"],
    ["--automation", "--extensions"],
  ]) {
    const result = spawnSync(process.execPath, [script, ...args], {
      encoding: "utf8",
      timeout: 5000,
    });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Expected --(?:benchmark|plugin)|Run browser scenarios separately/);
  }
});

test("SR-22 rejects a stale edit, a raw newline, overwritten text and a wrong result", () => {
  checkCell(idle, "J2", "");
  for (const stale of [{ editing: true }, { draft: "\n" }, { input: "\n" }])
    assert.throws(() => checkCell({ ...idle, ...stale }, "J2", ""));
  assert.throws(() => checkCell(idle, "J2", "keep"));
  const formula = { ...idle, cell: "K1", input: "=ISBLANK(J2)", display: "FALSE" };
  assert.throws(() => checkCell(formula, "K1", formula.input, "TRUE"));
});

test("the grid scenario sends native Enter and stops before leaving a dirty J2", async () => {
  const start = {
    ...idle,
    cell: "A1",
    grid: { x: 40, y: 20, w: 96, h: 24 },
    reload: false,
    status: "idle",
  };
  const states = [start, { ...idle, cell: "J1" }, { ...idle, input: "\n" }];
  const keys = [];
  const send = async (method, params) => {
    if (method === "Runtime.evaluate") return { result: { value: states.shift() } };
    if (method === "Input.dispatchKeyEvent") keys.push(params);
  };
  const report = { steps: [] };
  await assert.rejects(exerciseGrid(send, "about:blank", report), /J2 formula bar/);
  assert.equal(report.lastState.input, "\n");
  assert.deepEqual(
    keys.map(({ key, type, text }) => [key, type, text]),
    [
      ["5", "keyDown", "5"],
      ["5", "keyUp", undefined],
      ["Enter", "keyDown", "\r"],
      ["Enter", "keyUp", undefined],
    ],
  );
});

test("modifier shortcuts never inject text", async () => {
  for (const [key, modifiers] of [
    ["Enter", 1],
    ["z", 2],
    ["y", 2],
  ]) {
    const events = [];
    await press((_, params) => events.push(params), key, modifiers);
    assert.deepEqual(
      events.map((event) => event.type),
      ["rawKeyDown", "keyUp"],
    );
    assert.ok(events.every((event) => event.modifiers === modifiers && !event.text));
  }
});

test("a saved old page cannot satisfy the reload check, and storage errors fail promptly", async () => {
  const oldPage = { status: "saved", reload: false, grid: { w: 96 } };
  const newPage = { ...oldPage, reload: true };
  const pages = [oldPage, newPage];
  assert.equal(await waitForGrid(async () => pages.shift(), "saved", true), newPage);
  await assert.rejects(
    waitForGrid(async () => ({ status: "error" }), "saved"),
    /storage/,
  );
});

test("missing executable fails closed and writes a report without starting a browser", (t) => {
  const output = mkdtempSync(join(tmpdir(), "sheetcraft browser test-"));
  t.after(() => rmSync(output, { recursive: true, force: true }));
  const script = fileURLToPath(new URL("./browser.mjs", import.meta.url));
  const result = spawnSync(process.execPath, [script, "--out-dir", output], {
    env: { ...process.env, SHEETCRAFT_BROWSER_PATH: join(output, "missing") },
    timeout: 5000,
  });
  assert.equal(result.status, 1);
  const report = JSON.parse(readFileSync(join(output, "report.json"), "utf8"));
  assert.equal(report.status, "failed");
  assert.match(report.error, /SHEETCRAFT_BROWSER_PATH|Node.js 22\.12/);
  assert.deepEqual(report.steps, []);
  assert.equal(existsSync(join(output, "failure.png")), false);
});
