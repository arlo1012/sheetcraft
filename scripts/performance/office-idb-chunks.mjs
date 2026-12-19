// Standalone 100,000-row experiment. It never attaches to an existing browser profile.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { cpus, freemem, tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { createServer } from "vite";
import { launchBrowser } from "../regression/chromium.mjs";
import { createOfficeFixture } from "./office-fixture.mjs";

const args = parseArgs({
  options: { repeats: { type: "string", default: "1" }, report: { type: "string" } },
}).values;
assert.match(args.repeats, /^[12]$/u, "Run one or two repeats only");
assert.ok(
  globalThis.gc && process.execArgv.includes("--max-old-space-size=1100"),
  "Run with node --max-old-space-size=1100 --expose-gc",
);
const minimumFree = 12 * 1024 ** 3;
function checkMemory() {
  if (freemem() < minimumFree) throw new Error("The storage probe requires 12 GiB available RAM.");
}

checkMemory();
const { json, description } = createOfficeFixture("ledger", 100_000);
globalThis.gc();
const moduleSource = readFileSync(new URL("./office-idb-chunks-page.mjs", import.meta.url), "utf8");
const root = fileURLToPath(new URL("../../", import.meta.url));
const tempRoot = realpathSync(tmpdir());
const workspace = mkdtempSync(join(tempRoot, "sheetcraft-idb-chunks-"));
const report = {
  workload: description,
  node: process.version,
  cpu: cpus()[0]?.model,
  results: [],
  status: "running",
};

let server;
try {
  server = await createServer({
    configFile: false,
    root: join(root, "apps/web"),
    cacheDir: join(workspace, "vite"),
    server: {
      host: "127.0.0.1",
      port: 0,
      watch: null,
      hmr: false,
      fs: { allow: [root, workspace] },
      headers: { "Content-Security-Policy": "default-src 'self'; connect-src 'self'" },
    },
    plugins: [
      {
        name: "office-idb-chunks",
        enforce: "pre",
        configureServer(server) {
          server.middlewares.use((request, response, next) => {
            const path = request.url?.split("?")[0];
            if (path === "/office-idb-chunks") {
              response.setHeader("Content-Type", "text/html");
              response.end('<script type="module" src="/office-idb-chunks-page.js"></script>');
            } else if (path === "/office-idb-fixture.json") {
              response.setHeader("Content-Type", "application/json");
              response.end(json);
            } else next();
          });
        },
        resolveId(id) {
          if (id === "/office-idb-chunks-page.js") return "\0" + id;
        },
        load(id) {
          if (id === "\0/office-idb-chunks-page.js") return moduleSource;
        },
      },
    ],
  });
  await server.listen();
  const { port } = server.httpServer.address();
  for (let repeat = 1; repeat <= Number(args.repeats); repeat += 1) {
    const modes = repeat === 1 ? ["object", "string", "chunks"] : ["chunks", "string", "object"];
    for (const mode of modes) {
      checkMemory();
      const browserReport = {};
      const browser = await launchBrowser({
        ports: [port],
        report: browserReport,
        timeoutMs: 60_000,
        preciseHeapProbe: true,
      });
      try {
        const page = await browser.newPage();
        await page.send("Page.navigate", {
          url: `http://127.0.0.1:${port}/office-idb-chunks?mode=${mode}`,
        });
        for (
          let attempt = 0;
          !(await page.evaluate("Boolean(window.runCapacityPhase)").catch(() => false));
          attempt += 1
        ) {
          if (attempt >= 200 || browserReport.pageError)
            throw new Error(browserReport.pageError ?? "The storage probe did not load.");
          await delay(100);
        }
        assert.equal(await page.evaluate("typeof gc"), "function");
        const saved = await page.evaluate("window.runCapacityPhase()");
        const restored = await page.evaluate("window.restoreCapacityPhase()");
        for (const { heap } of [saved.full, ...saved.updates, restored]) {
          assert.ok(heap.peakSampledBytes > 0, "The browser did not report its JavaScript heap.");
          assert.ok(heap.peakSampledBytes >= Math.max(...Object.values(heap.sampled)));
        }
        report.results.push({ mode, repeat, browser: browser.version, ...saved, restored });
      } finally {
        await browser.close();
      }
    }
  }
  report.status = "passed";
} catch (cause) {
  report.status = "failed";
  report.error = cause.stack;
  process.exitCode = 1;
} finally {
  try {
    await server?.close();
  } finally {
    const disposable = realpathSync(workspace);
    assert.equal(dirname(disposable), tempRoot);
    assert.ok(basename(disposable).startsWith("sheetcraft-idb-chunks-"));
    rmSync(disposable, { recursive: true, force: true, maxRetries: 8 });
    const text = JSON.stringify(report, null, 2) + "\n";
    if (args.report) writeFileSync(args.report, text);
    process.stdout.write(text);
  }
}
