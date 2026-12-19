import assert from "node:assert/strict";
import { constants as bufferLimits } from "node:buffer";
import { spawnSync } from "node:child_process";
import { cpus, freemem, totalmem } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const MiB = 1024 ** 2;
const MAX_ROWS = 1_048_576;
const XLSX_CELL_LIMIT = 1_000_000;
const MIN_BIG_CASE_FREE = 12 * 1024 * MiB;
const MIN_SMOKE_FREE = 2 * 1024 * MiB;
const COMMIT_LIMIT = 2 * 1024 * MiB;
const ADMISSION_LIMIT = 1_700 * MiB;
const PROCESS_BASE = 128 * MiB;
const TIMEOUT_MS = 150_000;
const V8_FLAGS = ["--max-old-space-size=1536", "--max-semi-space-size=16", "--expose-gc"];
const scriptPath = fileURLToPath(import.meta.url);
const jobPath = fileURLToPath(new URL("./office-capacity.win.ps1", import.meta.url));
const defaultCore = fileURLToPath(new URL("../../packages/core/dist/", import.meta.url));

const profiles = new Map([
  [
    "values",
    { columns: 1, formulasPerRow: 0, bytesPerCell: 1300, rows: [10000, 250000, 500000, 1000000] },
  ],
  [
    "formula",
    {
      columns: 3,
      formulasPerRow: 2,
      bytesPerCell: 1300,
      rows: [10000, 75000, 100000, 125000, 150000, 200000, 250000],
    },
  ],
  [
    "ledger",
    {
      columns: 8,
      formulasPerRow: 0,
      bytesPerCell: 1600,
      rows: [10000, 50000, 100000, 125000, 150000, 1000000],
    },
  ],
]);

function profileDefinition(name, rows) {
  const profile = profiles.get(name);
  if (!profile) throw new RangeError(`Unknown profile ${name}`);
  if (!Number.isInteger(rows) || rows < 2 || rows > MAX_ROWS) {
    throw new RangeError(`Rows must be an integer from 2 to ${MAX_ROWS}`);
  }
  return profile;
}

function indexedDigits(count) {
  let digits = 0;
  for (let start = 0, end = 10, width = 1; start < count; width += 1) {
    digits += (Math.min(end, count) - start) * width;
    start = end;
    end *= 10;
  }
  return digits;
}

// Minimal V116 dense numeric cell. The tests compare this exact shape with Core's serializer.
const COMPACT_NUMERIC_CELL = JSON.stringify({
  address: { row: 0, column: 0 },
  content: { kind: "literal", value: 0 },
});

export function compactNumericCellListMinimum(rows, columns) {
  if (
    !Number.isInteger(rows) ||
    rows < 1 ||
    rows > MAX_ROWS ||
    !Number.isInteger(columns) ||
    columns < 1 ||
    columns > 8
  ) {
    throw new RangeError("This proof covers a positive sheet rectangle up to eight columns");
  }
  const cells = rows * columns;
  // Remove the template's single-digit row, add actual row digits, delimit cells, and include brackets.
  return cells * (COMPACT_NUMERIC_CELL.length - 1) + columns * indexedDigits(rows) + cells - 1 + 2;
}

export function describeCapacity(profile, rows, previous) {
  const { columns, formulasPerRow, bytesPerCell } = profileDefinition(profile, rows);
  const cells = rows * columns;
  const formulas = rows * formulasPerRow;
  const plannedProcessBytes = PROCESS_BASE + cells * bytesPerCell + formulas * 1400;
  const observedProcessBytes =
    previous?.cells >= 200_000 && previous?.peakCommitBytes
      ? Math.ceil(
          PROCESS_BASE +
            Math.max(0, previous.peakCommitBytes - PROCESS_BASE) * (cells / previous.cells) * 1.1,
        )
      : 0;
  const forecastProcessBytes = Math.max(plannedProcessBytes, observedProcessBytes);
  const minimumCompactCellListUnits = compactNumericCellListMinimum(rows, columns);
  const limits = {
    v8StringUnits: bufferLimits.MAX_STRING_LENGTH,
    exceedV8SingleString: minimumCompactCellListUnits > bufferLimits.MAX_STRING_LENGTH,
    xlsxCells: XLSX_CELL_LIMIT,
    exceedXlsxCellLimit: cells > XLSX_CELL_LIMIT,
    workbookIdbAssessed: false,
  };
  return {
    profile,
    rows,
    columns,
    cells,
    formulas,
    minimumCompactCellListUnits,
    forecastProcessBytes,
    limits,
  };
}

export function admission(sample, available, os = process.platform) {
  if (sample.limits.exceedV8SingleString) return "v8-single-string-bound";
  if (sample.forecastProcessBytes > ADMISSION_LIMIT) return "preflight-memory-budget";
  const large = sample.rows >= 100_000 || sample.cells >= 250_000;
  if (available < (large ? MIN_BIG_CASE_FREE : MIN_SMOKE_FREE)) return "insufficient-host-memory";
  if (large && os !== "win32") return "no-hard-process-memory-guard";
}

export function expectedSummary(profile, rows) {
  profileDefinition(profile, rows);
  const sum = (rows * (rows + 1)) / 2;
  if (profile === "values") return { total: sum, first: 1, last: rows, lastFormula: null };
  if (profile === "formula") {
    return { total: 2 * (sum + rows), first: 4, last: 2 * (rows + 1), lastFormula: `=B${rows}*2` };
  }
  let total = 0;
  for (let row = 0; row < rows; row += 1) total += ledgerNet(row);
  return { total, first: ledgerNet(0), last: ledgerNet(rows - 1), lastFormula: null };
}

function ledgerInputs(row) {
  return [1 + (row % 20), 10 + ((row * 17) % 97), row % 5];
}

function ledgerNet(row) {
  const [quantity, price, discount] = ledgerInputs(row);
  return quantity * price - discount;
}

async function readCore(coreDir) {
  const from = (file) => import(pathToFileURL(resolve(coreDir, file)).href);
  const [workbook, commands, formula, history, runtime, serialization, goTo] = await Promise.all([
    from("workbook.js"),
    from("commands/index.js"),
    from("formula/index.js"),
    from("history.js"),
    from("runtime.js"),
    from("serialization.js"),
    from("go-to.js"),
  ]);
  return { workbook, commands, formula, history, runtime, serialization, goTo };
}

function makeWorkbook(sample, core) {
  const { profile, rows } = sample;
  const workbook = core.workbook.createWorkbook({ id: "office-capacity", sheetId: "data" });
  const sheet = core.workbook.getActiveSheet(workbook);
  for (let row = 0; row < rows; row += 1) {
    const number = row + 1;
    if (profile === "ledger") {
      const [quantity, price, discount] = ledgerInputs(row);
      const amount = quantity * price;
      for (const [column, value] of [
        quantity,
        `Item ${number}`,
        price,
        discount,
        `Region ${row % 8}`,
        number,
        amount,
        amount - discount,
      ].entries()) {
        core.workbook.setCellValue(sheet, { row, column }, value);
      }
    } else {
      core.workbook.setCellValue(sheet, { row, column: 0 }, number);
      if (profile === "formula") {
        core.workbook.setCellContent(
          sheet,
          { row, column: 1 },
          { kind: "formula", formula: { source: `=A${number}+$A$1` } },
        );
        core.workbook.setCellContent(
          sheet,
          { row, column: 2 },
          { kind: "formula", formula: { source: `=B${number}*2` } },
        );
      }
    }
  }
  return workbook;
}

function checkSummary(sample, expected, workbook, core, measure, prefix = "") {
  const { profile, rows, cells, columns } = sample;
  const sheet = core.workbook.getActiveSheet(workbook);
  const start = { row: 0, column: columns - 1 };
  const end = { row: rows - 1, column: columns - 1 };
  const phase = (label) => (prefix ? prefix + label[0].toUpperCase() + label.slice(1) : label);
  assert.equal(sheet.cells.size, cells);
  const active = { row: 0, column: 0 };
  assert.deepEqual(
    measure(phase("lastCell"), () =>
      core.goTo.findSheetGoToTargets(
        sheet,
        { kind: "last-cell" },
        { active, selection: { start: active, end: active }, workbook },
      ),
    ),
    [{ range: { start: end, end } }],
  );
  const calc =
    profile === "formula"
      ? measure(phase("formulaSession"), () =>
          core.formula.createWorkbookCalculationSession(workbook),
        )
      : undefined;
  const get = (address) =>
    calc
      ? calc.getEvaluator(sheet.id).getComputedValue(address)
      : core.workbook.getCellValue(sheet, address);
  const [first, last] = measure(phase("firstRead"), () => [get(start), get(end)]);
  assert.equal(first, expected.first);
  assert.equal(last, expected.last);
  function totalForColumn() {
    let total = 0;
    for (let row = 0; row < rows; row += 1) {
      const value = get({ row, column: end.column });
      if (typeof value !== "number" || !Number.isFinite(value))
        throw new Error(`Invalid result at row ${row + 1}`);
      total += value;
    }
    return total;
  }
  const total = measure(phase("checksum"), totalForColumn);
  assert.equal(total, expected.total);
  const content = core.workbook.getCellContent(sheet, end);
  const lastFormula = content?.kind === "formula" ? content.formula.source : null;
  assert.equal(lastFormula, expected.lastFormula);

  let rootEditTotal;
  if (calc && !prefix) {
    const root = { row: 0, column: 0 };
    const session = core.history.createWorkbookSession({
      workbook,
      idFactory: core.runtime.createSequentialIdFactory(),
    });
    const dirty = { cells: [{ sheetId: sheet.id, address: root }] };
    const rootEdit = core.commands.createSetCellContentCommand(sheet.id, root, {
      kind: "literal",
      value: 2,
    });
    measure("editRootAndInvalidate", () => {
      assert.ok(core.history.executeWorkbookCommand(session, rootEdit));
      calc.invalidate(dirty);
    });
    rootEditTotal = measure("recalculateDependents", totalForColumn);
    assert.equal(rootEditTotal, total + 2 * (rows + 1));
    const afterUndo = measure("undoRootAndRecalculate", () => {
      assert.ok(core.history.undoWorkbookCommand(session));
      calc.invalidate(dirty);
      return totalForColumn();
    });
    assert.equal(afterUndo, total);
  }
  return { first, last, total, lastFormula, rootEditTotal };
}

async function runCase(sample, coreDir) {
  const expected = expectedSummary(sample.profile, sample.rows);
  const core = await readCore(coreDir);
  const phases = {};
  function measure(name, operation) {
    process.stderr.write(`office-capacity:phase=${name}\n`);
    const cpuStart = process.cpuUsage();
    const start = performance.now();
    const result = operation();
    const { user, system } = process.cpuUsage(cpuStart);
    const wallMs = performance.now() - start;
    const { heapUsed, rss } = process.memoryUsage();
    phases[name] = { wallMs, cpuMs: (user + system) / 1000, heapUsed, rss };
    return result;
  }
  function save() {
    const workbook = measure("build", () => makeWorkbook(sample, core));
    const summary = checkSummary(sample, expected, workbook, core, measure);
    globalThis.gc();
    const snapshot = measure("serialize", () => core.serialization.serializeWorkbook(workbook));
    const json = measure("jsonEncode", () => JSON.stringify(snapshot, null, 2));
    // Keep the active workbook live during encoding, as in the file-export path.
    assert.equal(core.workbook.getActiveSheet(workbook).cells.size, sample.cells);
    return { summary, json, snapshotVersion: snapshot.version };
  }
  let { summary, json, snapshotVersion } = save();
  const savedJsonUnits = json.length;
  const savedJsonBytes = Buffer.byteLength(json);
  assert.ok(savedJsonUnits >= sample.minimumCompactCellListUnits);
  globalThis.gc();
  const restored = measure("jsonDecodeAndRestore", () =>
    core.serialization.deserializeWorkbook(JSON.parse(json)),
  );
  json = undefined;
  globalThis.gc();
  const recovered = checkSummary(sample, expected, restored, core, measure, "restored");
  assert.equal(recovered.total, summary.total);
  return {
    status: "passed",
    ...sample,
    snapshotVersion,
    savedJsonUnits,
    savedJsonBytes,
    summary,
    recovered,
    phases,
    peakRssBytes: process.resourceUsage().maxRSS * 1024,
    peakSampledHeapBytes: Math.max(...Object.values(phases).map((phase) => phase.heapUsed)),
  };
}

async function main() {
  const { values } = parseArgs({
    options: {
      profile: { type: "string" },
      rows: { type: "string" },
      "core-dir": { type: "string" },
      static: { type: "boolean" },
      smoke: { type: "boolean" },
      worker: { type: "boolean" },
    },
  });
  const coreDir = resolve(values["core-dir"] ?? defaultCore);
  const hasRows = values.rows !== undefined;
  if (values.profile !== undefined && !profiles.has(values.profile))
    throw new RangeError(`Unknown profile ${values.profile}`);
  if (hasRows && (!values.profile || !/^\d+$/u.test(values.rows)))
    throw new RangeError("--rows requires --profile and decimal rows");
  const selected = values.profile !== undefined ? [values.profile] : [...profiles.keys()];
  const specs = selected.flatMap((profile) => {
    const rows = hasRows ? [Number(values.rows)] : values.smoke ? [32] : profiles.get(profile).rows;
    return rows.map((count) => describeCapacity(profile, count));
  });
  if (values.worker) {
    if (
      !hasRows ||
      specs.length !== 1 ||
      !V8_FLAGS.every((flag) => process.execArgv.includes(flag))
    ) {
      throw new Error("Use the capacity parent process to run workers");
    }
    const [sample] = specs;
    const reason = admission(sample, freemem());
    console.log(
      JSON.stringify(
        reason ? { status: "skipped", ...sample, reason } : await runCase(sample, coreDir),
      ),
    );
    return;
  }
  const environment = {
    cpu: cpus()[0]?.model,
    node: process.version,
    platform: process.platform,
    hostTotalBytes: totalmem(),
    coreDir,
    timeoutMs: TIMEOUT_MS,
    jobCommitLimitBytes: process.platform === "win32" ? COMMIT_LIMIT : undefined,
    v8Flags: V8_FLAGS,
    minimumLargeCaseFreeBytes: MIN_BIG_CASE_FREE,
  };
  const results = [];
  const stopped = new Set();
  const previous = new Map();
  for (const { profile, rows } of specs) {
    const sample = describeCapacity(profile, rows, previous.get(profile));
    const availableHostBytes = freemem();
    const reason = admission(sample, availableHostBytes);
    if (reason === "insufficient-host-memory") stopped.add(profile);
    if (reason || values.static || stopped.has(profile)) {
      results.push({
        ...sample,
        availableHostBytes,
        status: "skipped",
        reason: reason ?? (values.static ? "static-only" : "previous-stage-failed"),
      });
      continue;
    }
    const windows = process.platform === "win32";
    const executable = windows
      ? join(
          process.env.SystemRoot ?? "C:/Windows",
          "System32/WindowsPowerShell/v1.0/powershell.exe",
        )
      : process.execPath;
    const args = windows
      ? [
          "-NoLogo",
          "-NoProfile",
          "-NonInteractive",
          "-ExecutionPolicy",
          "Bypass",
          "-File",
          jobPath,
          "-NodePath",
          process.execPath,
          "-ScriptPath",
          scriptPath,
          "-Profile",
          profile,
          "-Rows",
          String(rows),
          "-CoreDir",
          coreDir,
          "-TimeoutMs",
          String(TIMEOUT_MS),
        ]
      : [
          ...V8_FLAGS,
          scriptPath,
          "--worker",
          "--profile",
          profile,
          "--rows",
          String(rows),
          "--core-dir",
          coreDir,
        ];
    const worker = spawnSync(executable, args, {
      windowsHide: true,
      encoding: "utf8",
      maxBuffer: MiB,
      timeout: TIMEOUT_MS + 15_000,
      env: { ...process.env, NODE_OPTIONS: "" },
    });
    const commit = /^office-capacity:peak-commit=(\d+)/m.exec(worker.stderr ?? "");
    const peakCommitBytes = commit ? Number(commit[1]) : undefined;
    if (worker.status !== 0) {
      results.push({
        ...sample,
        availableHostBytes,
        status: "failed",
        peakCommitBytes,
        reason:
          worker.status === 124
            ? "worker-timeout"
            : (worker.error?.message ?? `Worker exit ${worker.status ?? worker.signal}`),
        diagnostic: worker.stderr?.trim().slice(-2400),
      });
      stopped.add(profile);
      process.exitCode = 1;
      continue;
    }
    const result = JSON.parse(worker.stdout);
    results.push({
      ...result,
      forecastProcessBytes: sample.forecastProcessBytes,
      availableHostBytes,
      peakCommitBytes,
    });
    if (result.status === "passed") previous.set(profile, { cells: sample.cells, peakCommitBytes });
  }
  console.log(JSON.stringify({ environment, results }, null, 2));
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url)
  await main();
