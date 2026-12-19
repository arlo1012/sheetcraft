import { spawn } from "node:child_process";
import { once } from "node:events";
import { accessSync, closeSync, mkdirSync, mkdtempSync, openSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const root = fileURLToPath(new URL("../../", import.meta.url));
const localTool = (file) => join(root, "node_modules", file);

function suite(name, ...tests) {
  const workspace = name === "web" ? "apps/web" : `packages/${name}`;
  const filters = tests.map((file) => `src/tests/${file}.test.ts`);
  return {
    name,
    cwd: workspace,
    command: [
      process.execPath,
      localTool("vitest/vitest.mjs"),
      "run",
      "--config",
      "vitest.config.ts",
      "--maxWorkers=3",
      ...filters,
    ],
    files: filters.map((file) => join(root, workspace, file)),
  };
}

export function plan({ full, browser }, directory) {
  const steps = full
    ? [{ name: "ci", command: ["bun", "run", "ci"] }]
    : [
        {
          name: "packages",
          command: [
            process.execPath,
            localTool("typescript/bin/tsc"),
            "-b",
            ...["core", "sheet-engine", "xlsx-io"].map(
              (name) => `packages/${name}/tsconfig.build.json`,
            ),
          ],
        },
        suite(
          "core",
          "history/commands",
          "commands/paste",
          "formula/calculation-session/implicit-dependencies",
          "formula/calculation-session/targeted",
        ),
        suite("sheet-engine", "selection/selection", "geometry/geometry"),
        suite("xlsx-io", "native/reader", "native/writer", "formula-cache-workbook"),
        suite(
          "web",
          "app/SpreadsheetWorkspace/formula-editing",
          "app/SpreadsheetWorkspace/persistence",
          "modules/sheet-grid/components/SheetGrid/editing",
          "modules/sheet-grid/components/SheetGrid/clipboard",
          "modules/sheet-grid/components/SheetGrid/history-shortcuts",
          "modules/workbook-persistence/indexedDbWorkbookStore/history",
          "modules/workbook-persistence/useWorkbookPersistence/autosave",
          "modules/workbook-persistence/useWorkbookPersistence/history",
          "modules/workbook-persistence/useWorkbookPersistence/restore",
        ),
      ];
  if (browser) {
    if (!full)
      steps.push({
        name: "build-web",
        cwd: "apps/web",
        command: [process.execPath, localTool("vite/bin/vite.js"), "build"],
      });
    const scenarios = full
      ? ["browser", "clipboard", "extensions", "layout", "assistant", "automation"]
      : ["browser"];
    for (const name of scenarios) {
      steps.push({
        name,
        command: [
          process.execPath,
          "scripts/regression/browser.mjs",
          ...(name === "browser" ? [] : [`--${name}`]),
          "--out-dir",
          join(directory, name),
        ],
      });
    }
    if (full) {
      steps.push(
        {
          name: "plugin-sandbox",
          command: [process.execPath, "scripts/extensions/plugin-sandbox-smoke.mjs"],
        },
        {
          name: "collaboration",
          command: [process.execPath, "tools/collaboration-server/browser-smoke.mjs"],
        },
      );
    }
  }
  return steps;
}

async function runStep({ command, files, cwd = "." }, path) {
  const log = openSync(path, "w");
  try {
    // Vitest accepts a partial match when another requested file has been renamed.
    for (const file of files ?? []) accessSync(file);
    const [executable, ...args] = command;
    const child = spawn(executable, args, {
      cwd: join(root, cwd),
      env: { ...process.env, CI: "true" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    for (const stream of [child.stdout, child.stderr]) {
      stream.on("data", (chunk) => writeFileSync(log, chunk));
    }
    child.stdout.pipe(process.stdout, { end: false });
    child.stderr.pipe(process.stderr, { end: false });
    const [code, signal] = await once(child, "close");
    if (signal) throw new Error(`Stopped by ${signal}`);
    return code;
  } catch (error) {
    console.error(error.message);
    writeFileSync(log, error.message + "\n");
    return 1;
  } finally {
    closeSync(log);
  }
}

export async function runChecks(steps, directory, options) {
  const started = Date.now();
  const summary = {
    mode: options.full ? "full" : "quick",
    browser: options.browser,
    startedAt: new Date(started).toISOString(),
    steps: [],
  };
  for (const step of steps) {
    const { name, command, cwd = "." } = step;
    const log = name + ".log";
    console.log(`[ci:local] ${name}: ${command.join(" ")}`);
    const start = Date.now();
    const exitCode = await runStep(step, join(directory, log));
    const status = exitCode === 0 ? "passed" : "failed";
    summary.steps.push({
      name,
      cwd,
      command,
      status,
      exitCode,
      durationMs: Date.now() - start,
      log,
    });
    if (exitCode !== 0) break;
  }
  const last = summary.steps.at(-1);
  summary.status = last.status;
  summary.exitCode = last.exitCode;
  summary.durationMs = Date.now() - started;
  const path = join(directory, "summary.json");
  writeFileSync(path, JSON.stringify(summary, null, 2) + "\n");
  console.log(`[ci:local] ${summary.status} (${summary.durationMs} ms) ${path}`);
  return summary.exitCode;
}

if (fileURLToPath(import.meta.url) === process.argv[1]) {
  const { values } = parseArgs({
    options: {
      full: { type: "boolean", default: false },
      browser: { type: "boolean", default: false },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) {
    console.log(
      "Usage: node scripts/regression/local-ci.mjs [--full] [--browser]  (--full requires Bun)",
    );
  } else {
    const results = join(root, "test-results", "ci-local");
    mkdirSync(results, { recursive: true });
    const stamp = new Date().toISOString().replaceAll(":", "-");
    const directory = mkdtempSync(join(results, stamp + "-"));
    process.exitCode = await runChecks(plan(values, directory), directory, values);
  }
}
