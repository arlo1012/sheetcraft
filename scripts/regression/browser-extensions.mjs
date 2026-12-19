import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { readGrid, waitForGrid } from "./browser-grid.mjs";

export function countWorkers() {
  const NativeWorker = Worker;
  window.releaseWorkers = { started: 0, running: 0 };
  window.Worker = class extends NativeWorker {
    constructor(url, options) {
      super(url, options);
      this.proof = options?.name === "sheetcraft.proofreading";
      if (this.proof) {
        window.releaseWorkers.started++;
        window.releaseWorkers.running++;
      }
    }
    terminate() {
      if (this.proof) window.releaseWorkers.running--;
      this.proof = false;
      return super.terminate();
    }
  };
}

async function interact(action) {
  const deadline = performance.now() + 8000;
  async function until(predicate, label) {
    do {
      const node = predicate();
      if (node) return node;
      await new Promise((resolve) => setTimeout(resolve, 25));
    } while (performance.now() < deadline);
    throw new Error("Extension UI timed out at " + label);
  }
  const find = (selector) => until(() => document.querySelector(selector), selector);
  const click = async (selector) => (await find(selector)).click();
  if (action === "open") {
    await click('[data-workbook-file="menu"]');
    await click('[data-workspace-tool="extensions"]');
    await find("[data-extension-manager]");
  } else if (action === "check") {
    await click("[data-release-check]");
    await find("[data-release-install]");
  } else if (action === "close") {
    await click("[data-release-close]");
    await until(() => !document.querySelector("[data-extension-manager]"), "close manager");
    return { ...window.releaseWorkers };
  } else if (action === "reject") {
    await click("[data-release-install]");
    await find('[role="alert"]');
    await click("[data-release-cancel]");
  } else {
    await click("[data-release-" + action + "]");
    const next = { install: "disable", enable: "disable", disable: "enable", remove: "check" }[
      action
    ];
    await find("[data-release-" + next + "]");
    if (action === "remove")
      await until(() => !document.querySelector("[data-release-remove]"), "uninstall");
  }
  return {
    status: (await find("[data-release-status]")).textContent,
    ...window.releaseWorkers,
  };
}

export async function prepareBenchmarkPlugin(evaluate, state, version) {
  const start = performance.now();
  const step = (action) => evaluate(`(${interact})("${action}")`);
  const workers = () => evaluate("window.releaseWorkers");
  const result = { id: "sheetcraft.proofreading", version, state };
  assert.deepEqual(await workers(), { started: 0, running: 0 });
  if (state !== "off") {
    await step("open");
    await step("check");
    const active = await step("install");
    result.activationMs = performance.now() - start;
    assert.ok(active.status.includes(version));
    assert.equal(active.running, 1);
    if (state === "stopped") await step("disable");
    await step("close");
  }
  const counts = await workers();
  assert.equal(counts.running, state === "active" ? 1 : 0);
  assert.equal(counts.started, state === "off" ? 0 : 1);
  return { ...result, ...counts };
}

export function prepareExtensionTest(outDir) {
  const root = join(outDir, "extensions/proofreading");
  const original = JSON.parse(readFileSync(join(root, "release.json"), "utf8"));
  const bytes = readFileSync(join(root, original.entry));
  const next = Buffer.concat([bytes, Buffer.from("\n// release probe\n")]);
  const sha256 = createHash("sha256").update(next).digest("hex");
  const version = original.version === "1.1.0" ? "1.2.0" : "1.1.0";
  const upgrade = {
    ...original,
    version,
    sha256,
    entry: `proofreading-${version}-${sha256.slice(0, 12)}.js`,
  };
  let state = "original";
  return {
    plugin: {
      name: "local-proofreading-upgrade",
      configurePreviewServer(server) {
        server.middlewares.use((request, response, fallback) => {
          if (state === "original") return fallback();
          if (request.url === "/extensions/proofreading/release.json") {
            response.setHeader("Content-Type", "application/json");
            response.end(JSON.stringify(upgrade));
          } else if (request.url === "/extensions/proofreading/" + upgrade.entry) {
            response.end(state === "corrupt" ? bytes : next);
          } else fallback();
        });
      },
    },
    async run(send, url, report) {
      const evaluate = async (expression) => {
        const { result, exceptionDetails } = await send("Runtime.evaluate", {
          expression,
          awaitPromise: true,
          returnByValue: true,
        });
        if (exceptionDetails)
          throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
        return result.value;
      };
      await send("Page.enable");
      await send("Page.addScriptToEvaluateOnNewDocument", { source: `(${countWorkers})()` });
      await send("Page.navigate", { url });
      await waitForGrid(() => evaluate(`(${readGrid})()`), "idle");
      async function step(action, expectedRunning, expectedStarted, version) {
        const info = await evaluate(`(${interact})("${action}")`);
        report.steps.push({ action, ...info });
        assert.equal(info.running, expectedRunning);
        assert.equal(info.started, expectedStarted);
        if (version) assert.ok(info.status.includes(version));
      }
      await step("open", 0, 0);
      await step("check", 0, 0);
      await step("install", 1, 1, original.version);
      state = "corrupt";
      await step("check", 1, 1);
      await step("reject", 1, 1, original.version);
      state = "upgrade";
      await step("check", 1, 1);
      await step("install", 1, 2, version);
      await step("disable", 0, 2, version);
      await step("enable", 1, 3, version);
      await step("remove", 0, 3);
    },
  };
}
