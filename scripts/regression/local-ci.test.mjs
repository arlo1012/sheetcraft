import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { plan, runChecks } from "./local-ci.mjs";

const quick = { full: false, browser: false };

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), "sheetcraft local ci-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return {
    directory,
    read: (file) => readFileSync(join(directory, file), "utf8"),
  };
}

test("quick mode builds the public packages before running focused, existing tests", () => {
  const steps = plan(quick, "out");
  assert.deepEqual(
    steps.map((step) => step.name),
    ["packages", "core", "sheet-engine", "xlsx-io", "web"],
  );
  assert.equal(steps[0].command[0], process.execPath);
  assert.equal(steps[0].command[2], "-b");
  for (const { name, cwd, command, files } of steps.slice(1)) {
    assert.equal(cwd, name === "web" ? "apps/web" : `packages/${name}`);
    assert.equal(command[0], process.execPath);
    assert.equal(command[2], "run");
    assert.ok(files.length > 0);
    assert.equal(command.filter((arg) => arg.endsWith(".test.ts")).length, files.length);
    for (const file of files) assert.ok(statSync(file).isFile());
  }
});

test("full mode uses the shared CI gate, browser mode builds the Web app only once", () => {
  const full = { ...quick, full: true };
  assert.deepEqual(plan(full, "out"), [{ name: "ci", command: ["bun", "run", "ci"] }]);
  const browser = [
    process.execPath,
    "scripts/regression/browser.mjs",
    "--out-dir",
    join("out", "browser"),
  ];
  const steps = plan({ ...quick, browser: true }, "out");
  assert.equal(steps.at(-2).cwd, "apps/web");
  assert.equal(steps.at(-2).command.at(-1), "build");
  assert.deepEqual(steps.at(-1).command, browser);
  const extended = plan({ ...full, browser: true }, "out");
  const scenarios = ["clipboard", "extensions", "layout", "assistant", "automation"];
  assert.deepEqual(
    extended.map(({ name }) => name),
    ["ci", "browser", ...scenarios, "plugin-sandbox", "collaboration"],
  );
  assert.deepEqual(
    extended.map(({ command }) => command),
    [
      ["bun", "run", "ci"],
      browser,
      ...scenarios.map((name) => [
        process.execPath,
        browser[1],
        `--${name}`,
        "--out-dir",
        join("out", name),
      ]),
      [process.execPath, "scripts/extensions/plugin-sandbox-smoke.mjs"],
      [process.execPath, "tools/collaboration-server/browser-smoke.mjs"],
    ],
  );
  for (const { command } of extended.slice(1)) assert.ok(statSync(command[1]).isFile());
});

test("keeps separate logs, records both streams and stops at the first failure", async (t) => {
  const { directory, read } = fixture(t);
  const steps = [
    { name: "first", command: [process.execPath, "-e", "console.log('first output')"] },
    {
      name: "second",
      command: [
        process.execPath,
        "-e",
        "console.log('details'); console.error('reason'); process.exitCode = 7",
      ],
    },
    { name: "third", command: [process.execPath, "--version"] },
  ];
  assert.equal(await runChecks(steps, directory, quick), 7);
  const summary = JSON.parse(read("summary.json"));
  assert.equal(summary.status, "failed");
  assert.equal(summary.exitCode, 7);
  assert.deepEqual(
    summary.steps.map((step) => step.status),
    ["passed", "failed"],
  );
  assert.equal(read(summary.steps[0].log).trim(), "first output");
  assert.match(read(summary.steps[1].log), /details/);
  assert.match(read(summary.steps[1].log), /reason/);
  assert.equal(existsSync(join(directory, "third.log")), false);
});

test("missing test filters fail the step even when the command could succeed", async (t) => {
  const { directory, read } = fixture(t);
  const step = {
    name: "missing",
    command: [process.execPath, "--version"],
    files: [join(directory, "missing.test.ts")],
  };
  assert.equal(await runChecks([step], directory, quick), 1);
  assert.match(read("missing.log"), /missing.test.ts/);
  assert.equal(JSON.parse(read("summary.json")).status, "failed");
});

test("a successful run returns zero and records the selected mode", async (t) => {
  const { directory, read } = fixture(t);
  const step = { name: "check", command: [process.execPath, "--version"] };
  assert.equal(await runChecks([step], directory, quick), 0);
  const summary = JSON.parse(read("summary.json"));
  assert.equal(summary.status, "passed");
  assert.equal(summary.mode, "quick");
  assert.equal(summary.browser, false);
  assert.equal(summary.exitCode, 0);
  assert.ok(summary.durationMs >= 0);
});
