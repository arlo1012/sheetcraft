import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { checkCell, press, readGrid, waitForGrid } from "./browser-grid.mjs";

async function exerciseSelectionPlugin(step) {
  const find = (selector) => document.querySelector(selector);
  const until = async (predicate, name) => {
    const deadline = performance.now() + 6500;
    do {
      if (predicate()) return;
      await new Promise((r) => setTimeout(r, 20));
    } while (performance.now() < deadline);
    throw new Error(
      "Selection plug-in timed out at " + name + ": " + find("[data-selection-plugins]")?.innerText,
    );
  };
  const click = async (selector) => {
    await until(() => find(selector) && !find(selector).disabled, selector);
    find(selector).click();
  };
  const item = '[data-installed-plugin="selection-statistics"]';
  if (step === "install") {
    await click('[data-plugin-example="statistics"]');
    await click("[data-plugin-install]");
    await until(() => find(item), "statistics");
    await click(item + " [data-plugin-run]");
    await until(() => find("[data-plugin-results]"), "statistics result");
    return [...document.querySelectorAll("[data-plugin-results] dd")].map((el) => el.textContent);
  }
  if (step === "upgrade") {
    const manifest = {
      format: "sheetcraft.selection-plugin",
      manifestVersion: 1,
      id: "selection-statistics",
      version: "2.0.0",
      name: "Controlled preview",
      permissions: ["selection:preview:truncate"],
      program: { kind: "truncate" },
    };
    const file = find("[data-plugin-file]");
    const transfer = new DataTransfer();
    transfer.items.add(
      new File([JSON.stringify(manifest)], "local.json", { type: "application/json" }),
    );
    file.files = transfer.files;
    file.dispatchEvent(new Event("change", { bubbles: true }));
    await until(() => find('[data-selection-plugins] [role="alert"]'), "permission change");
    if (find(item).textContent.includes("2.0.0"))
      throw new Error("New permissions became active before consent");
    await click("[data-plugin-install]");
    await until(() => find(item).textContent.includes("2.0.0"), "upgrade");
    await click(item + " [data-plugin-run]");
    await until(() => find("[data-plugin-diff]"), "review");
    return find("[data-plugin-diff]").textContent;
  }
  if (step === "commit") {
    await click("[data-plugin-approve]");
    await until(() => !find("[data-plugin-diff]"), "approval");
    await click(item + " [data-plugin-revert]");
    await click("[data-plugin-install]");
    await until(() => find(item).querySelector("strong").textContent.includes("1.0.0"), "rollback");
    await click(item + " [data-plugin-remove]");
    await until(() => !find(item), "uninstall");
    return document.querySelectorAll('iframe[sandbox="allow-scripts"]').length;
  }
}

// srcdoc inherits the host policy. Only this reviewed, fixed interpreter may run inline.
export function selectionScriptHash() {
  const source = readFileSync(
    new URL("../../apps/web/src/modules/plugin-sandbox/interpreter.js", import.meta.url),
    "utf8",
  );
  return (
    "'sha256-" + createHash("sha256").update(source.replace(/\r\n?/g, "\n")).digest("base64") + "'"
  );
}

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
    scriptHash: selectionScriptHash(),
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
      await step("close", 0, 3);
      const read = () => evaluate(`(${readGrid})()`);
      const { grid } = await read();
      const clickFirst = async () => {
        for (const type of ["mousePressed", "mouseReleased"])
          await send("Input.dispatchMouseEvent", {
            type,
            button: "left",
            clickCount: 1,
            x: grid.x + grid.w / 2,
            y: grid.y + grid.h / 2,
          });
      };
      await clickFirst();
      await press(send, "3");
      await send("Input.insertText", { text: ".75" });
      await press(send, "Enter");
      await clickFirst();
      checkCell(await read(), "A1", "3.75");
      await step("open", 0, 3);
      const plugin = (name) => evaluate(`(${exerciseSelectionPlugin})("${name}")`);
      assert.deepEqual(await plugin("install"), ["1", "3.75", "3.75", "3.75", "3.75"]);
      assert.match(await plugin("upgrade"), /A1.*3\.75.*→ 3/);
      checkCell(await read(), "A1", "3.75");
      assert.equal(await plugin("commit"), 0);
      report.steps.push(
        "Verify isolated statistics, permission upgrade, approved preview, rollback and uninstall",
      );
      await step("close", 0, 3);
      await clickFirst();
      checkCell(await read(), "A1", "3");
      await press(send, "z", 2);
      checkCell(await read(), "A1", "3.75");
    },
  };
}
