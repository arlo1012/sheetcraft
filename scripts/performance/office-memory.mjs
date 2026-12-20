import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const intervalMs = 200;
const probe = fileURLToPath(new URL("./office-memory.win.ps1", import.meta.url));

export function processMemoryPeaks(samples) {
  // A renderer may exit between browser enumeration and the Windows counter read.
  const complete = samples.filter(({ measured, requested }) => measured === requested);
  assert.ok(complete.length >= 2, "Insufficient complete browser memory samples");
  return {
    completeSamples: complete.length,
    peakPrivateBytes: Math.max(...complete.map((sample) => sample.privateBytes)),
    peakWorkingSetBytes: Math.max(...complete.map((sample) => sample.workingSetBytes)),
  };
}

/** Optional second pass. Never collect garbage during a timed batch operation. */
export async function measureProcessMemory(browser, page, report, run) {
  const worker = spawn("pwsh.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-File", probe], {
    windowsHide: true,
    stdio: ["pipe", "pipe", "inherit"],
  });
  await once(worker, "spawn");
  const lines = createInterface({ input: worker.stdout, crlfDelay: Infinity });
  const samples = [];
  const memory = (report.processMemory = { intervalMs, samples });
  let active = true,
    failure;
  worker.stdin.on("error", (error) => {
    failure ??= error;
  });

  async function sample() {
    const start = Date.now();
    const ids = await browser.processIds();
    const line = once(lines, "line", { signal: AbortSignal.timeout(5000) });
    worker.stdin.write(ids.join(" ") + "\n");
    const [measured, privateBytes, workingSetBytes] = (await line)[0].split(" ").map(Number);
    assert.ok(
      measured > 0 && measured <= ids.length && privateBytes > 0 && workingSetBytes > 0,
      "Invalid browser memory counters",
    );
    const time = Date.now();
    samples.push({
      time,
      costMs: time - start,
      phase: report.steps.at(-1) ?? "Start",
      requested: ids.length,
      measured,
      privateBytes,
      workingSetBytes,
    });
  }

  async function monitor() {
    while (active && !failure) {
      await delay(Math.max(0, intervalMs - samples.at(-1).costMs));
      if (active) await sample();
    }
  }

  let pending;
  try {
    await sample();
    pending = monitor().catch((error) => {
      failure ??= error;
    });
    await run();
    report.steps.push("Collect restored page memory after verification");
    memory.beforeGcBytes = (await page("Runtime.getHeapUsage")).usedSize;
    await page("HeapProfiler.collectGarbage");
    memory.afterGcBytes = (await page("Runtime.getHeapUsage")).usedSize;
  } finally {
    active = false;
    await pending;
    lines.close();
    worker.stdin.end();
    if (worker.exitCode === null && worker.signalCode === null) {
      const timer = setTimeout(() => worker.kill(), 3000);
      await once(worker, "exit");
      clearTimeout(timer);
    }
  }
  if (failure) throw failure;
  assert.equal(worker.exitCode, 0, "Windows memory counter failed");
  Object.assign(memory, processMemoryPeaks(samples));
}
