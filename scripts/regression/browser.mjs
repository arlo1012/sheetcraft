// Optional local production smoke test. See browser.md for prerequisites.
import { existsSync, writeFileSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { browserPath, launchBrowser } from "./chromium.mjs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { exerciseGrid } from "./browser-grid.mjs";
import { exerciseConcurrentRecovery } from "./browser-recovery.mjs";

const { values } = parseArgs({
  options: {
    "out-dir": { type: "string" },
    "build-dir": { type: "string" },
    benchmark: { type: "string" },
    "cpu-slowdown": { type: "string" },
    small: { type: "boolean" },
    long: { type: "boolean" },
    batch: { type: "boolean" },
    "process-memory": { type: "boolean" },
    "reload-timing": { type: "boolean" },
    plugin: { type: "string" },
    clipboard: { type: "boolean" },
    extensions: { type: "boolean" },
    assistant: { type: "boolean" },
    layout: { type: "boolean" },
    automation: { type: "boolean" },
  },
});
if (values.benchmark !== undefined && !/^(ledger|formula|sparse)$/.test(values.benchmark))
  throw new Error("Expected --benchmark ledger, formula or sparse");
const slowdown = values["cpu-slowdown"];
if (slowdown !== undefined && (!values.benchmark || !/^[2-6]$/.test(slowdown)))
  throw new Error("Expected --benchmark together with --cpu-slowdown 2 through 6");
if (values.small && (!values.benchmark || values.benchmark === "sparse"))
  throw new Error("Expected --benchmark ledger or formula together with --small");
if (values.long && !values.benchmark) throw new Error("Expected --benchmark together with --long");
if (
  values.batch &&
  (!values.benchmark || values.benchmark === "sparse" || values.long || values.plugin !== undefined)
)
  throw new Error("Expected --benchmark ledger or formula for --batch, without --plugin or --long");
const processMemory = values["process-memory"];
const reloadTiming = values["reload-timing"];
if (reloadTiming && (!values.batch || processMemory))
  throw new Error("Expected --benchmark and --batch for --reload-timing, without --process-memory");
if (processMemory && !values.batch)
  throw new Error("Expected --benchmark and --batch for --process-memory");
if (processMemory && process.platform !== "win32")
  throw new Error("Process memory sampling requires Windows and PowerShell 7");
const selected = [
  "benchmark",
  "clipboard",
  "extensions",
  "assistant",
  "layout",
  "automation",
].filter((key) => values[key]);
if (selected.length > 1) throw new Error("Run browser scenarios separately");
if (
  values.plugin !== undefined &&
  (!values.benchmark || !/^(off|active|stopped)$/.test(values.plugin))
)
  throw new Error("Expected --plugin off, active or stopped together with --benchmark");
const batchFolder = processMemory ? "memory/" : reloadTiming ? "reload/" : "batch/";
const output = resolve(
  values["out-dir"] ??
    (values.benchmark
      ? "test-results/performance/" +
        (slowdown ? "cpu-" + slowdown + "x/" : "") +
        (values.small ? "small/" : "") +
        (values.batch ? batchFolder : values.long ? "long/" : "") +
        (values.plugin ? values.plugin + "/" : "") +
        values.benchmark
      : "test-results/regression/" + (selected[0] ?? "browser")),
);
const root = fileURLToPath(new URL("../../apps/web/", import.meta.url));
const host = "127.0.0.1";
const started = Date.now();
const report = {
  startedAt: new Date(started),
  node: process.version,
  platform: process.platform,
  steps: [],
};

async function run() {
  if (typeof WebSocket !== "function" || !Promise.withResolvers)
    throw new Error("The optional browser regression requires Node.js 22.12+.");
  const binary = browserPath();
  const outDir = values["build-dir"] ? resolve(values["build-dir"]) : join(root, "dist");
  if (!existsSync(join(outDir, "index.html"))) throw new Error("Run bun run build first.");
  const { preview } = await import("vite");
  let scenario;
  if (values.benchmark)
    scenario = (await import("../performance/office-browser.mjs")).prepareBenchmark(
      values.benchmark,
      report,
      values.plugin,
      outDir,
      { small: values.small, long: values.long, batch: values.batch, reloadTiming },
    );
  if (values.extensions)
    scenario = (await import("./browser-extensions.mjs")).prepareExtensionTest(outDir);
  if (values.assistant) scenario = (await import("./browser-assistant.mjs")).prepareAssistantTest();
  if (values.automation)
    scenario = (await import("./browser-automation.mjs")).prepareAutomationTest();
  if (values.layout) scenario = (await import("./browser-layout.mjs")).prepareLayoutTest();
  let server, browser, page;
  try {
    server = await preview({
      root,
      configFile: false,
      envDir: false,
      build: { outDir },
      plugins: scenario ? [scenario.plugin] : [],
      preview: {
        host,
        port: 0,
        open: false,
        cors: false,
        headers: {
          "Content-Security-Policy":
            "default-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; connect-src 'self' blob:" +
            (scenario?.scriptHash ? "; script-src 'self' blob: " + scenario.scriptHash : ""),
        },
      },
    });
    const { port } = server.httpServer.address();
    browser = await launchBrowser({
      binary,
      ports: [port],
      report,
      timeoutMs: values.benchmark ? 120_000 : 15_000,
    });
    page = (await browser.newPage()).send;
    if (slowdown) {
      await page("Emulation.setCPUThrottlingRate", { rate: Number(slowdown) });
      report.environment.cpuSlowdownFactor = Number(slowdown);
    }
    const run = values.clipboard
      ? (await import("./browser-clipboard.mjs")).exerciseClipboard
      : (scenario?.run ?? exerciseGrid);
    const url = `http://${host}:${port}/`;
    if (processMemory) {
      const { measureProcessMemory } = await import("../performance/office-memory.mjs");
      await measureProcessMemory(browser, page, report, () => run(page, url, report));
    } else await run(page, url, report, browser);
    if (!selected.length) {
      await exerciseConcurrentRecovery(browser, url, report, (send) => {
        page = send;
      });
    }
    if (report.pageError) throw new Error(report.pageError);
  } catch (error) {
    if (page) {
      try {
        const { data } = await page("Page.captureScreenshot", { format: "png" });
        writeFileSync(join(output, "failure.png"), data, "base64");
        report.screenshot = "failure.png";
      } catch (captureError) {
        report.screenshotError = captureError.message;
      }
    }
    throw error;
  } finally {
    await Promise.all([browser?.close(), server?.close()]);
  }
}

mkdirSync(output, { recursive: true });
try {
  await run();
  report.status = "passed";
} catch (error) {
  report.status = "failed";
  report.error = error.stack;
  process.exitCode = 1;
  console.error(error.message);
} finally {
  report.durationMs = Date.now() - started;
  const file = join(output, "report.json");
  writeFileSync(file, JSON.stringify(report, null, 2) + "\n");
  console.log(`Browser regression ${report.status}: ${file}`);
}
