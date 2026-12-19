// Run after building Core. Each admitted case runs in its own bounded Node process.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpus, freemem, totalmem } from "node:os";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { createOfficeFixture, workloads } from "./office-fixture.mjs";

const defaultCore = fileURLToPath(new URL("../../packages/core/dist/", import.meta.url));
const megabyte = 1024 ** 2;
const oldSpaceMiB = 1536;
const timeoutMs = 90_000;

export function officeCases(workload, requestedRows) {
  if (workload !== undefined && !workloads.includes(workload)) {
    throw new Error(`Unknown office workload: ${workload}`);
  }
  if (requestedRows !== undefined) {
    const rows = Number(requestedRows);
    const limit = workload === "sparse" ? 1_048_576 : 100_000;
    if (!workload || !/^\d+$/u.test(String(requestedRows)) || rows < 2 || rows > limit) {
      throw new RangeError(`--rows requires a workload and a row count from 2 to ${limit}`);
    }
    return [{ workload, rows }];
  }
  return (workload ? [workload] : workloads).flatMap((current) => {
    const counts = current === "sparse" ? [100_000, 1_000_000] : [10_000, 50_000, 100_000];
    return counts.map((rows) => ({ workload: current, rows }));
  });
}

async function loadCore(coreDir) {
  const from = (relativePath) => import(pathToFileURL(resolve(coreDir, relativePath)).href);
  const [commands, formula, history, runtime, serialization, workbook, filters, goTo] =
    await Promise.all([
      from("commands/index.js"),
      from("formula/index.js"),
      from("history.js"),
      from("runtime.js"),
      from("serialization.js"),
      from("workbook.js"),
      from("filter-values.js"),
      from("go-to.js"),
    ]);
  return { commands, formula, history, runtime, serialization, workbook, filters, goTo };
}

async function runOfficeCoreCase({ workload, rows }, coreDir) {
  officeCases(workload, rows);
  const core = await loadCore(coreDir);
  const phases = {};
  function measure(label, operation) {
    const cpuStart = process.cpuUsage();
    const start = performance.now();
    const value = operation();
    const wallMs = performance.now() - start;
    const { user, system } = process.cpuUsage(cpuStart);
    const { heapUsed, rss } = process.memoryUsage();
    phases[label] = { wallMs, cpuMs: (user + system) / 1000, heapUsed, rss };
    return value;
  }

  const fixture = measure("fixtureAndJson", () => createOfficeFixture(workload, rows));
  globalThis.gc?.();
  const populatedRows = fixture.description.cells / 8;
  const positions = Array.from({ length: populatedRows }, (_, index) =>
    Math.floor((index * (rows - 1)) / (populatedRows - 1)),
  );
  const start = { row: 0, column: 0 };
  const hFirst = { row: 0, column: 7 };
  const hLast = { row: rows - 1, column: 7 };
  const baseNet = fixture.description.expectedNetTotal;
  const pasteRows = Math.min(128, rows);
  const addedNet =
    workload === "formula"
      ? Array.from({ length: pasteRows }, (_, row) => 10 * (10 + ((row * 17) % 97))).reduce(
          (sum, value) => sum + value,
          0,
        )
      : 0;

  function sumNet(evaluator) {
    let total = 0;
    for (const row of positions) {
      const value = evaluator.getComputedValue({ row, column: 7 });
      assert.ok(
        typeof value === "number" && Number.isFinite(value),
        `Bad H value at row ${row + 1}`,
      );
      total += value;
    }
    return total;
  }

  function exerciseWorkbook() {
    const workbook = measure("loadJson", () =>
      core.serialization.deserializeWorkbook(JSON.parse(fixture.json)),
    );
    const sheet = core.workbook.getActiveSheet(workbook);
    const session = core.history.createWorkbookSession({
      workbook,
      idFactory: core.runtime.createSequentialIdFactory(),
    });
    const calculation = core.formula.createWorkbookCalculationSession(workbook);
    const evaluator = () => calculation.getEvaluator(sheet.id);
    const remote = measure("locateUsedEnd", () =>
      core.goTo.findSheetGoToTargets(
        sheet,
        { kind: "last-cell" },
        {
          selection: { start, end: start },
          active: start,
          workbook,
        },
      ),
    );
    assert.deepEqual(
      remote.map(({ range }) => range),
      [{ start: hLast, end: hLast }],
    );
    const endpoint = measure("firstRead", () => [
      evaluator().getComputedValue(hFirst),
      evaluator().getComputedValue(hLast),
    ]);
    assert.deepEqual(endpoint, [
      10,
      (1 + ((rows - 1) % 20)) * (10 + (((rows - 1) * 17) % 97)) - ((rows - 1) % 5),
    ]);
    assert.equal(
      measure("firstNetTotal", () => sumNet(evaluator())),
      baseNet,
    );

    const filter = {
      range: { start, end: hLast },
      columns: [{ column: 4, allowedValues: [{ kind: "string", value: "Region 0" }] }],
    };
    const visible = measure("filterAndScan", () => {
      const command = core.commands.createSetSheetFilterCommand(sheet.id, filter);
      assert.ok(core.history.executeWorkbookCommand(session, command));
      const current = evaluator();
      const matches = core.filters.createSheetFilterColumnMatcher(
        sheet,
        sheet.filter,
        sheet.filter.columns[0],
        (address) => current.getComputedValue(address),
      );
      let count = 1; // The header row stays visible.
      for (let row = 1; row < rows; row++) if (matches(row)) count += 1;
      return count;
    });
    assert.equal(visible, positions.filter((row) => row % 8 === 0).length);

    const values = Array.from({ length: pasteRows }, (_, row) => [11 + (row % 20)]);
    const cells = values.map((_, row) => ({ sheetId: sheet.id, address: { row, column: 0 } }));
    measure("pasteBatch", () => {
      const contents = values.map(([value]) => [{ kind: "literal", value }]);
      const command = core.commands.createPasteCellContentsCommand(sheet.id, start, contents);
      assert.ok(core.history.executeWorkbookCommand(session, command));
    });
    function refreshPaste() {
      // Look up the same changed input region used by the paste command.
      calculation.invalidate({ cells });
      const current = evaluator();
      let check = 0;
      for (let row = 0; row < pasteRows; row++) {
        const value = current.getComputedValue({ row, column: 7 });
        if (typeof value === "number") check += value;
      }
      return check;
    }
    const dirtyChecksum = measure("recalculatePasteRegion", refreshPaste);
    measure("recalculateAll", () => calculation.recalculate());
    assert.equal(sumNet(evaluator()), baseNet + addedNet);

    measure("undo", () => assert.ok(core.history.undoWorkbookCommand(session)));
    const undoChecksum = measure("recalculateUndoRegion", refreshPaste);
    const undoNet = sumNet(evaluator());
    assert.equal(undoNet, baseNet);
    assert.equal(dirtyChecksum - undoChecksum, addedNet);
    assert.equal(core.workbook.getCellValue(sheet, start), 1);
    measure("redo", () => assert.ok(core.history.redoWorkbookCommand(session)));
    assert.equal(refreshPaste(), dirtyChecksum);
    assert.equal(core.workbook.getCellValue(sheet, start), 11);
    const saved = measure("saveJson", () =>
      JSON.stringify(core.serialization.serializeWorkbook(workbook)),
    );
    const formula = core.workbook.getCellContent(sheet, hLast);
    const source = formula?.kind === "formula" ? formula.formula.source : null;
    assert.equal(source, workload === "formula" ? `=G${rows}-D${rows}` : null);
    return { saved, source, remote: hLast, visible, undoNet, cellsAfterPaste: sheet.cells.size };
  }

  const result = exerciseWorkbook();
  globalThis.gc?.();
  const restored = measure("restoreJson", () =>
    core.serialization.deserializeWorkbook(JSON.parse(result.saved)),
  );
  const recovered = core.workbook.getActiveSheet(restored);
  const evaluator = core.formula
    .createWorkbookCalculationSession(restored)
    .getEvaluator(recovered.id);
  const restoredNet = measure("firstRestoredNetTotal", () => sumNet(evaluator));
  assert.equal(restoredNet, baseNet + addedNet);
  assert.equal(core.workbook.getCellValue(recovered, start), 11);
  assert.equal(recovered.cells.size, result.cellsAfterPaste);
  assert.deepEqual(recovered.filter.columns[0].allowedValues, [
    { kind: "string", value: "Region 0" },
  ]);
  const remoteFormula = core.workbook.getCellContent(recovered, result.remote);
  assert.equal(
    remoteFormula?.kind === "formula" ? remoteFormula.formula.source : null,
    result.source,
  );

  return {
    fixture: fixture.description,
    phases,
    memory: {
      peakSampledHeapBytes: Math.max(...Object.values(phases).map(({ heapUsed }) => heapUsed)),
      peakRssBytes: process.resourceUsage().maxRSS * 1024,
    },
    checks: {
      visibleRows: result.visible,
      pasteRows,
      remote: result.remote,
      baseNet,
      undoNet: result.undoNet,
      restoredNet,
      restoredFormula: result.source,
      savedBytes: Buffer.byteLength(result.saved),
      cellsAfterPaste: result.cellsAfterPaste,
    },
  };
}

async function main() {
  const { values } = parseArgs({
    options: {
      workload: { type: "string" },
      rows: { type: "string" },
      "core-dir": { type: "string" },
      worker: { type: "boolean" },
    },
  });
  const cases = officeCases(values.workload, values.rows);
  const coreDir = resolve(values["core-dir"] ?? defaultCore);
  if (values.worker) {
    if (
      cases.length !== 1 ||
      !values.rows ||
      !globalThis.gc ||
      !process.execArgv.includes(`--max-old-space-size=${oldSpaceMiB}`)
    )
      throw new Error("Use the bounded parent command to launch the worker");
    console.log(JSON.stringify(await runOfficeCoreCase(cases[0], coreDir)));
    return;
  }
  if (freemem() < 2 * 1024 * megabyte)
    throw new Error("At least 2 GiB of available memory is required");
  const metadata = {
    cpu: cpus()[0]?.model,
    hostMemoryBytes: totalmem(),
    node: process.version,
    platform: process.platform,
    coreDir,
    oldSpaceMiB,
    timeoutMs,
  };
  const results = [];
  for (const { workload, rows } of cases) {
    const worker = spawnSync(
      process.execPath,
      [
        `--max-old-space-size=${oldSpaceMiB}`,
        "--expose-gc",
        fileURLToPath(import.meta.url),
        "--worker",
        "--workload",
        workload,
        "--rows",
        String(rows),
        "--core-dir",
        coreDir,
      ],
      { encoding: "utf8", timeout: timeoutMs, maxBuffer: megabyte, windowsHide: true },
    );
    if (worker.status !== 0) {
      results.push({
        workload,
        rows,
        status: "failed",
        error:
          worker.error?.message ??
          (worker.stderr.trim().slice(-1800) || `Exit ${worker.status ?? worker.signal}`),
      });
      process.exitCode = 1;
      break;
    }
    results.push(JSON.parse(worker.stdout));
  }
  console.log(JSON.stringify({ metadata, results }, null, 2));
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url)
  await main();
