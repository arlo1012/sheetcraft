import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cpus, totalmem } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { checkCell, press, readGrid, waitForGrid } from "../regression/browser-grid.mjs";
import { isolateClipboard } from "../regression/browser-clipboard.mjs";
import { measureOfficeBatch } from "./office-batch.mjs";
import { createOfficeFixture } from "./office-fixture.mjs";
import { countWorkers, prepareBenchmarkPlugin } from "../regression/browser-extensions.mjs";

import { serveFixture, seedFixture } from "../regression/browser-fixture.mjs";

export function summarize(values) {
  assert.ok(values.length && values.every((ms) => Number.isFinite(ms) && ms >= 0));
  const sorted = [...values].sort((a, b) => a - b);
  return {
    samples: sorted.length,
    medianMs: sorted[Math.ceil(sorted.length / 2) - 1],
    p95Ms: sorted[Math.ceil(sorted.length * 0.95) - 1],
    maxMs: sorted.at(-1),
  };
}

// Time starts with the real browser key event, not the Node/CDP round trip.
// The second frame is an upper-bound proxy for the previous frame's paint.
function observeInput() {
  window.inputSamples = [];
  window.addEventListener(
    "keydown",
    (event) => {
      if (event.key !== "Enter") return;
      const start = performance.now();
      requestAnimationFrame(() =>
        requestAnimationFrame(() => window.inputSamples.push(performance.now() - start)),
      );
    },
    true,
  );
}

function observeScroll() {
  const samples = (window.scrollSamples = []);
  let previous;
  function tick(now) {
    if (previous !== undefined) samples.push(now - previous);
    previous = now;
    if (window.scrollSamples) requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
}

export function prepareBenchmark(workload, report, pluginState, outDir, options = {}) {
  const release =
    pluginState &&
    JSON.parse(readFileSync(join(outDir, "extensions/proofreading/release.json"), "utf8"));
  const { json, description } = createOfficeFixture(workload, options.small ? 1_000 : undefined);
  const cpu = cpus();
  report.environment = {
    cpu: cpu[0]?.model,
    logicalProcessors: cpu.length,
    memoryBytes: totalmem(),
    revision: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
    dirty: Boolean(execFileSync("git", ["status", "--porcelain"], { encoding: "utf8" }).trim()),
    viewport: "1440x960@1",
    build: "production",
    plugins: [],
  };
  report.fixture = description;
  return {
    plugin: serveFixture(json),
    run: (send, url, info) => runBenchmark(send, url, info, pluginState, release, options),
  };
}

async function runBenchmark(
  send,
  url,
  report,
  pluginState,
  release,
  { long, batch, reloadTiming },
) {
  async function evaluate(expression) {
    const { result, exceptionDetails } = await send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (exceptionDetails)
      throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  }
  const read = async () => (report.lastState = await evaluate(`(${readGrid})()`));
  await send("Emulation.setDeviceMetricsOverride", {
    width: 1440,
    height: 960,
    deviceScaleFactor: 1,
    mobile: false,
  });
  report.steps.push("Seed isolated profile");
  await seedFixture(send, url, evaluate);
  report.steps.push("Open seeded workbook");
  if (batch)
    await send("Page.addScriptToEvaluateOnNewDocument", { source: `(${isolateClipboard})()` });
  if (pluginState) {
    await send("Page.enable");
    await send("Page.addScriptToEvaluateOnNewDocument", { source: `(${countWorkers})()` });
  }
  await send("Page.navigate", { url });
  const ready = await waitForGrid(read, "saved", false, 120_000);
  checkCell(ready, "A1", "1");
  report.openMs = await evaluate("performance.now()");
  if (pluginState) {
    const plugin = await prepareBenchmarkPlugin(evaluate, pluginState, release.version);
    report.environment.plugins.push({ ...plugin, sha256: release.sha256 });
  }
  report.assets = await evaluate(
    "Array.from(document.scripts, s => new URL(s.src, location.href).pathname)",
  );
  const sampleMemory = async () => {
    const { usedSize } = await send("Runtime.getHeapUsage");
    report.peakSampledHeapBytes = Math.max(report.peakSampledHeapBytes ?? 0, usedSize);
    return usedSize;
  };
  await sampleMemory();
  const { x, y, w, h } = ready.grid;
  const click = async (column, row = 0) => {
    for (const type of ["mousePressed", "mouseReleased"]) {
      await send("Input.dispatchMouseEvent", {
        type,
        x: x + (column + 0.5) * w,
        y: y + (row + 0.5) * h,
        button: "left",
        clickCount: 1,
      });
    }
  };
  const edit = async (digit, previous) => {
    await click(0);
    checkCell(await read(), "A1", previous);
    await press(send, digit);
    await press(send, "Enter");
  };
  const saved = async () => waitForGrid(read, "saved", false, 120_000);
  if (batch)
    return measureOfficeBatch({
      send,
      evaluate,
      read,
      report,
      click,
      saved,
      sampleMemory,
      reloadTiming,
    });
  report.steps.push("Check recalculation and undo");
  await edit("8", "1");
  checkCell(await read(), "A2", report.fixture.workload === "sparse" ? "" : "2");
  await click(7);
  const formula = report.fixture.workload === "formula";
  checkCell(await read(), "H1", formula ? "=G1-D1" : "10", formula ? "80" : "10");
  await press(send, "z", 2);
  await click(0);
  checkCell(await read(), "A1", "1");
  await click(7);
  checkCell(await read(), "H1", formula ? "=G1-D1" : "10", "10");
  await saved();
  report.steps.push("Measure edits");
  await evaluate(`(${observeInput})()`);
  report.rounds = [];
  let previous = "1";
  const rounds = long ? 15 : 5;
  for (let round = 0; round < rounds; round++) {
    for (let i = 0; i < 100; i++) {
      const next = i % 2 ? "4" : "7";
      await edit(next, previous);
      previous = next;
      await evaluate(
        "new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))",
      );
      if (i % 10 === 9) await sampleMemory();
    }
    const started = performance.now();
    await saved();
    const saveWaitMs = performance.now() - started;
    const samples = await evaluate("window.inputSamples.splice(0)");
    assert.equal(samples.length, 100);
    const summary = summarize(samples);
    const usedHeapBytes = await sampleMemory();
    await send("HeapProfiler.collectGarbage");
    const retainedHeapBytes = await sampleMemory();
    const dom = long ? await send("Memory.getDOMCounters") : undefined;
    report.rounds.push({ ...summary, saveWaitMs, usedHeapBytes, retainedHeapBytes, dom });
    console.log(
      `Round ${round + 1}: p95=${summary.p95Ms.toFixed(1)}ms; save wait=${saveWaitMs.toFixed(1)}ms`,
    );
    await click(0);
    checkCell(await read(), "A1", "4");
    await click(7);
    checkCell(await read(), "H1", formula ? "=G1-D1" : "10", formula ? "40" : "10");
  }
  report.retainedHeapGrewEveryRound = report.rounds.every(
    (value, index, all) =>
      index === 0 || value.retainedHeapBytes > all[index - 1].retainedHeapBytes,
  );
  report.steps.push("Measure scroll");
  const scrollTop = () => evaluate('document.querySelector(".sheet-grid__scroller").scrollTop');
  const startOffset = await scrollTop();
  await evaluate(`(${observeScroll})()`);
  for (let i = 0; i < 60; i++) {
    await send("Input.dispatchMouseEvent", {
      type: "mouseWheel",
      x: 700,
      y: 500,
      deltaX: 0,
      deltaY: 150,
    });
    await delay(16);
  }
  const frames = await evaluate(
    "(() => { const frames = window.scrollSamples; delete window.scrollSamples; return frames; })()",
  );
  const distancePx = (await scrollTop()) - startOffset;
  assert.ok(distancePx > 0, "Wheel input did not scroll the grid");
  const over33ms = frames.filter((ms) => ms > 33.34).length;
  report.scroll = {
    ...summarize(frames),
    distancePx,
    over33ms,
    longFrameRatio: over33ms / frames.length,
  };
  report.steps.push("Verify persisted edit after reload");
  if (pluginState) {
    const plugin = report.environment.plugins[0];
    assert.deepEqual(await evaluate("window.releaseWorkers"), {
      started: plugin.started,
      running: plugin.running,
    });
  }
  await send("Page.reload");
  checkCell(await waitForGrid(read, "saved", true, 120_000), "A1", "4");
  report.reloadMs = await evaluate("performance.now()");
  if (pluginState)
    assert.deepEqual(await evaluate("window.releaseWorkers"), { started: 0, running: 0 });
  await click(7);
  checkCell(await read(), "H1", formula ? "=G1-D1" : "10", formula ? "40" : "10");
}
