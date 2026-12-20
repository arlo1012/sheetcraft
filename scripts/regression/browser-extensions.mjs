import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createOfficePaletteRelease } from "../extensions/office-palette.mjs";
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
  if (step === "preview" || step === "reinstall") {
    const truncate = '[data-installed-plugin="selection-truncate"]';
    if (step === "reinstall") {
      await click(truncate + " [data-plugin-remove]");
      await until(() => !find(truncate), "uninstall before reinstall");
    }
    await click('[data-plugin-example="truncate"]');
    await click("[data-plugin-install]");
    await until(() => find(truncate), "install truncate");
    if (step === "reinstall") return;
    await click(truncate + " [data-plugin-run]");
    await until(() => find("[data-plugin-diff]"), "review before reinstall");
    return find("[data-plugin-diff]").textContent;
  }
  if (step === "stale-approval") {
    await click("[data-plugin-approve]");
    await until(() => !find("[data-plugin-diff]"), "stale approval");
    return find("[data-plugin-status]")?.getAttribute("role");
  }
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

async function interact(action, pack = "proofreading") {
  const deadline = performance.now() + 8000;
  async function until(predicate, label) {
    do {
      const node = predicate();
      if (node) return node;
      await new Promise((resolve) => setTimeout(resolve, 25));
    } while (performance.now() < deadline);
    throw new Error("Extension UI timed out at " + label);
  }
  const root =
    action === "close"
      ? document
      : (document.querySelector('[data-extension-pack="' + pack + '"]') ?? document);
  const query = (selector) => root.querySelector(selector);
  const find = (selector) => until(() => query(selector), selector);
  const click = async (selector) => (await find(selector)).click();
  if (action === "swatches") {
    await click('[data-ribbon-color-control="fill"] [data-ribbon-split-menu]');
    const grid = await find(".color-palette__grid--single");
    return [...grid.querySelectorAll("[data-color-swatch]")].map(
      (node) => node.dataset.colorSwatch,
    );
  }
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
  } else if (action === "updated") {
    await find("[data-release-enable]");
  } else if (action === "removed") {
    await find("[data-release-check]");
    await until(() => !query("[data-release-remove]"), "uninstall from another tab");
  } else if (action === "rollback") {
    await click("[data-palette-rollback]");
    await until(() => !query("[data-palette-rollback]"), "rollback");
  } else if (action.startsWith("choose-")) {
    const scheme = '[data-palette-scheme="' + action.slice(7) + '"]';
    await click(scheme);
    await find(scheme + '[aria-pressed="true"]');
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
    if (action === "remove") await until(() => !query("[data-release-remove]"), "uninstall");
  }
  return {
    status: (await find("[data-release-status]")).textContent,
    selected: query('[data-palette-scheme][aria-pressed="true"]')?.dataset.paletteScheme,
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
  const v1 = createOfficePaletteRelease(1);
  const paletteDir = join(outDir, "extensions/office-palette");
  const current = JSON.parse(readFileSync(join(paletteDir, "release.json"), "utf8"));
  assert.equal(current.paletteVersion, 2);
  const paletteData = JSON.parse(readFileSync(join(paletteDir, current.entry), "utf8"));
  let paletteState = "v1";
  let state = "original";
  return {
    scriptHash: selectionScriptHash(),
    plugin: {
      name: "local-proofreading-upgrade",
      configurePreviewServer(server) {
        server.middlewares.use((request, response, fallback) => {
          if (request.url.startsWith("/extensions/office-palette/")) {
            if (paletteState === "published") return fallback();
            const release = paletteState === "v1" ? v1.release : current;
            if (request.url === "/extensions/office-palette/release.json") {
              response.setHeader("Content-Type", "application/json");
              response.end(JSON.stringify(release));
            } else if (request.url === "/extensions/office-palette/" + release.entry) {
              response.setHeader("Content-Type", "application/json");
              response.end(v1.data);
            } else fallback();
            return;
          }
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
    async run(send, url, report, browser) {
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
      async function visit(page, read, status) {
        await page("Page.enable");
        await page("Page.addScriptToEvaluateOnNewDocument", { source: `(${countWorkers})()` });
        await page("Page.navigate", { url });
        await waitForGrid(() => read(`(${readGrid})()`), status);
      }
      await visit(send, evaluate, "idle");
      async function step(action, expectedRunning, expectedStarted, version, read = evaluate) {
        const info = await read(`(${interact})("${action}")`);
        report.steps.push({ action: read === evaluate ? action : "peer-" + action, ...info });
        assert.equal(info.running, expectedRunning);
        assert.equal(info.started, expectedStarted);
        if (version) assert.ok(info.status.includes(version));
      }
      await step("open", 0, 0);
      await step("check", 0, 0);
      await step("install", 1, 1, original.version);
      const palette = async (action, version, scheme) => {
        const info = await evaluate(`(${interact})("${action}", "office-palette")`);
        report.steps.push({ action: "palette-" + action, ...info });
        assert.equal(info.running, 1);
        assert.equal(info.started, 1);
        if (version) assert.ok(info.status.includes(version));
        if (scheme !== undefined) assert.equal(info.selected, scheme);
      };
      const swatches = async () => {
        await step("close", 1, 1);
        const result = await evaluate(`(${interact})("swatches")`);
        await press(send, "Escape");
        await step("open", 1, 1);
        return result;
      };
      const builtin = await swatches();
      const review = "review-signals";
      await palette("check");
      await palette("install", v1.release.version, "boardroom");
      await palette("choose-" + review, v1.release.version, review);
      paletteState = "corrupt";
      await palette("check");
      await palette("reject", v1.release.version, review);
      paletteState = "published";
      await palette("check");
      await palette("install", current.version, review);
      const expected = paletteData.schemes.find(({ id }) => id === review).colors;
      assert.notDeepEqual(expected, builtin);
      assert.deepEqual(await swatches(), expected);
      await palette("choose-data-series", current.version, "data-series");
      await palette("disable", current.version);
      assert.deepEqual(await swatches(), builtin);
      await palette("enable", current.version, "data-series");
      await palette("rollback", v1.release.version, review);
      assert.deepEqual(await swatches(), expected);
      await palette("remove");
      assert.deepEqual(await swatches(), builtin);
      const peer = await browser.newPage();
      await visit(peer.send, peer.evaluate, "saved");
      await step("open", 0, 0, original.version, peer.evaluate);
      await step("enable", 1, 1, original.version, peer.evaluate);
      await send("Page.bringToFront");
      state = "corrupt";
      await step("check", 1, 1);
      await step("reject", 1, 1, original.version);
      state = "upgrade";
      await step("check", 1, 1);
      await step("check", 1, 1, original.version, peer.evaluate);
      await step("install", 1, 2, version);
      await step("updated", 0, 1, version, peer.evaluate);
      await step("enable", 1, 2, version, peer.evaluate);
      await step("disable", 0, 2, version);
      await step("enable", 1, 3, version);
      assert.equal(await peer.evaluate("window.releaseWorkers.running"), 1);
      await step("remove", 0, 3);
      await step("removed", 0, 2, undefined, peer.evaluate);
      await peer.close();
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
      await waitForGrid(read, "saved");
      // Let approval run before this dialog processes any of the other tab's storage events.
      await evaluate(
        'window.addEventListener("storage", event => event.stopImmediatePropagation(), true)',
      );
      await step("open", 0, 3);
      assert.match(await plugin("preview"), /A1.*3\.75.*→ 3/);
      const installer = await browser.newPage();
      await visit(installer.send, installer.evaluate, "saved");
      await step("open", 0, 0, undefined, installer.evaluate);
      await installer.evaluate(`(${exerciseSelectionPlugin})("reinstall")`);
      await installer.close();
      await send("Page.bringToFront");
      const approval = await plugin("stale-approval");
      await step("close", 0, 3);
      checkCell(await read(), "A1", "3.75");
      assert.equal(approval, "alert");
      report.steps.push("Reject an old preview after an identical reinstall in a second tab");
    },
  };
}
