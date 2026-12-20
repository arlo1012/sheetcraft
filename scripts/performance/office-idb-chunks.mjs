// Standalone storage comparison. Each arm uses a fresh, disposable browser profile.
import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { cpus, freemem, tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { createServer } from "vite";
import { launchBrowser } from "../regression/chromium.mjs";
import { createOfficeFixture } from "./office-fixture.mjs";

const args = parseArgs({
  options: {
    repeats: { type: "string", default: "1" },
    report: { type: "string" },
    small: { type: "boolean", default: false },
    partial: { type: "boolean", default: false },
  },
}).values;
assert.match(args.repeats, /^[12]$/u, "Run one or two repeats only");
if (!args.small) {
  assert.ok(
    globalThis.gc && process.execArgv.includes("--max-old-space-size=1100"),
    "Run the 100,000-row comparison with node --max-old-space-size=1100 --expose-gc",
  );
}
const minimumFree = 12 * 1024 ** 3;
function checkMemory() {
  if (!args.small && freemem() < minimumFree)
    throw new Error(
      "The 100,000-row comparison requires 12 GiB available RAM. Use --small for fault checks.",
    );
}

checkMemory();
const { json, description } = createOfficeFixture("ledger", args.small ? 8 : 100_000);
globalThis.gc?.();
const pageModule = fileURLToPath(
  new URL("./office-idb-chunks-page.mjs", import.meta.url),
).replaceAll("\\", "/");
const root = fileURLToPath(new URL("../../", import.meta.url));
const tempRoot = realpathSync(tmpdir());
const workspace = mkdtempSync(join(tempRoot, "sheetcraft-idb-chunks-"));
const report = {
  workload: description,
  suite: args.small ? "faults" : args.partial ? "partial-comparison" : "performance",
  node: process.version,
  cpu: cpus()[0]?.model,
  results: [],
  status: "running",
};

async function until(check, message) {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (await check()) return;
    await delay(50);
  }
  throw new Error(message);
}

async function runFaults(open, mode) {
  const first = await open();
  const samples = await first.evaluate("storageProbe.runSmall()");
  const stale = await open();
  assert.equal(await stale.evaluate("storageProbe.loadCurrent()"), samples.deleteSheet.revision);
  const committed = await first.evaluate("storageProbe.saveEdit(15)");
  const staleFailure = await stale.evaluate('storageProbe.expectFailure("stale")');
  await stale.close();
  assert.equal(await first.evaluate('storageProbe.expectFailure("cancel")'), "AbortError");
  await first.close();

  const leaving = await open();
  assert.equal(await leaving.evaluate("storageProbe.loadCurrent()"), committed.revision);
  await leaving.evaluate('void storageProbe.saveEdit(16, "close").catch(() => {})');
  await until(
    () => leaving.evaluate("storageProbe.waitingForClose === true"),
    "The pending transaction was not staged before closing the page",
  );
  await leaving.close();

  const reopened = await open();
  const afterClose = await reopened.evaluate(`storageProbe.reopen(${JSON.stringify(committed)})`);
  const archived = await reopened.evaluate(
    `storageProbe.reopen(${JSON.stringify(samples.paste)}, ${samples.paste.revision})`,
  );
  const legacyRevision =
    mode === "object"
      ? undefined
      : await reopened.evaluate(`storageProbe.legacyRoundTrip(${JSON.stringify(committed)})`);
  const inventory = await reopened.evaluate("storageProbe.inventory()");
  const historyEviction = await reopened.evaluate(
    `storageProbe.verifyHistoryLimit(${samples.paste.revision})`,
  );
  return {
    samples,
    committed,
    staleFailure,
    cancelled: true,
    afterClose,
    archived,
    legacyRevision,
    inventory,
    historyEviction,
  };
}

async function runQuota(open, origin) {
  const quota = 256 * 1024;
  const page = await open(async (tab) => {
    await tab.send("Storage.overrideQuotaForOrigin", { origin, quotaSize: quota });
    const applied = await tab.send("Storage.getUsageAndQuota", { origin });
    assert.equal(applied.overrideActive, true);
    assert.equal(applied.quota, quota);
  });
  const { initial, committed } = await page.evaluate("storageProbe.seedQuota()");
  const quotaFailure = await page.evaluate('storageProbe.expectFailure("quota")');
  await page.close();
  const reopened = await open();
  const afterQuota = await reopened.evaluate(`storageProbe.reopen(${JSON.stringify(committed)})`);
  const archived = await reopened.evaluate(
    `storageProbe.reopen(${JSON.stringify(initial)}, ${initial.revision})`,
  );
  const inventory = await reopened.evaluate("storageProbe.inventory()");
  return { quota, quotaFailure, afterQuota, archived, inventory };
}

async function inIsolatedBrowser(origin, port, mode, run) {
  const browserReport = {};
  const browser = await launchBrowser({
    ports: [port],
    report: browserReport,
    timeoutMs: 60_000,
    preciseHeapProbe: true,
  });
  try {
    async function open(beforeNavigation) {
      const page = await browser.newPage();
      await beforeNavigation?.(page);
      await page.send("Page.navigate", { url: `${origin}/office-idb-chunks?mode=${mode}` });
      await until(async () => {
        if (browserReport.pageError) throw new Error(browserReport.pageError);
        return page.evaluate("Boolean(window.storageProbe)").catch(() => false);
      }, "The storage probe did not load");
      return page;
    }
    return { browser: browser.version, ...(await run(open)) };
  } finally {
    await browser.close();
  }
}

async function runPerformance(open) {
  const page = await open();
  assert.equal(await page.evaluate("typeof gc"), "function");
  const saved = await page.evaluate("storageProbe.runLarge()");
  await page.close();
  const reopenStart = performance.now();
  const reopened = await open();
  const openPageMs = performance.now() - reopenStart;
  const restored = await reopened.evaluate(
    `storageProbe.reopen(${JSON.stringify(saved.checkpoint)}, undefined, true)`,
  );
  const previous = saved.updates.at(-1);
  const archived = await reopened.evaluate(
    `storageProbe.reopen(${JSON.stringify(previous)}, ${previous.revision})`,
  );
  restored.openPageMs = openPageMs;
  for (const { heap } of [saved.full, ...saved.updates, saved.checkpoint, restored, archived]) {
    assert.ok(heap.peakSampledBytes > 0, "The browser did not report its JavaScript heap.");
    assert.ok(heap.peakSampledBytes >= Math.max(...Object.values(heap.sampled)));
  }
  return { ...saved, restored, archived };
}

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
          if (id === "/office-idb-chunks-page.js") return pageModule;
        },
      },
    ],
  });
  await server.listen();
  const { port } = server.httpServer.address();
  const origin = `http://127.0.0.1:${port}`;
  const preferredOrder = args.small
    ? ["object", "string", "chunks", "partial"]
    : args.partial
      ? ["chunks", "partial"]
      : ["object", "string", "chunks"];
  for (let repeat = 1; repeat <= Number(args.repeats); repeat += 1) {
    const modes = repeat === 1 ? preferredOrder : [...preferredOrder].reverse();
    for (const mode of modes) {
      checkMemory();
      if (!args.small) {
        const timings = await inIsolatedBrowser(origin, port, mode, runPerformance);
        report.results.push({ mode, repeat, ...timings });
        continue;
      }
      const faults = await inIsolatedBrowser(origin, port, mode, (open) => runFaults(open, mode));
      // Set the quota before the first transaction of a clean profile. A running
      // Chromium storage connection may still be using a cached disk-space grant.
      const quota = await inIsolatedBrowser(origin, port, mode, (open) => runQuota(open, origin));
      report.results.push({ mode, repeat, ...faults, quota });
    }
  }
  for (let repeat = 1; repeat <= Number(args.repeats); repeat += 1) {
    const samples = report.results.filter((entry) => entry.repeat === repeat);
    // The three storage arms must retain identical canonical workbook bytes.
    const finalDigest = ({ restored, afterClose }) => (restored ?? afterClose).snapshot.digest;
    assert.equal(
      new Set(samples.map(finalDigest)).size,
      1,
      "Storage arms recovered different workbooks",
    );
    assert.equal(
      new Set(samples.map(({ archived }) => archived.snapshot.digest)).size,
      1,
      "Storage arms recovered different history snapshots",
    );
    if (args.small) {
      for (const name of Object.keys(samples[0].samples)) {
        assert.equal(
          new Set(samples.map((entry) => entry.samples[name].snapshot.digest)).size,
          1,
          `Storage arms differ after ${name}`,
        );
      }
      assert.equal(
        new Set(samples.map(({ quota }) => quota.afterQuota.snapshot.digest)).size,
        1,
        "Storage arms recovered different workbooks after quota rejection",
      );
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
