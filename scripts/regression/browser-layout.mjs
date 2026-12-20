import assert from "node:assert/strict";
import { checkCell, press, readGrid, waitForGrid } from "./browser-grid.mjs";

async function control(action) {
  const find = (selector) => document.querySelector(selector);
  async function until(check, label) {
    const deadline = performance.now() + 7000;
    do {
      if (check()) return;
      await new Promise((resolve) => setTimeout(resolve, 25));
    } while (performance.now() < deadline);
    throw new Error("Layout did not reach " + label);
  }
  const click = async (selector) => {
    await until(() => find(selector), selector);
    find(selector).click();
  };
  async function fileMenu() {
    await click('[data-workbook-file="menu"]');
    await until(() => find('[data-workspace-tool="extensions"]'), "extensions item");
  }
  function surface() {
    const scroller = find(".sheet-grid__scroller");
    return {
      stable: scroller === window.previousScroller,
      top: scroller.scrollTop,
      left: scroller.scrollLeft,
      compact: !!find("[data-compact-toolbar]"),
      formula: !!find("[data-compact-formula]"),
      status: !!find("[data-compact-status]"),
      tabs: !!find(".workbook-sheet-tabs--compact"),
      recovery: !!find("[data-workspace-restore]"),
      inert: find(".spreadsheet-workspace").inert,
      selection: find("[data-cell-editor]")?.dataset.cellEditor,
    };
  }
  switch (action) {
    case "remember":
      window.previousScroller = find(".sheet-grid__scroller");
      break;
    case "cancel-delayed":
      await fileMenu();
      await click('[data-workspace-tool="assistant"]');
      await click("[data-cancel-tool-load]");
      await until(() => !find(".spreadsheet-workspace").inert, "grid after cancel");
      break;
    case "open":
      await fileMenu();
      await click('[data-workspace-tool="extensions"]');
      await until(() => find("[data-layout-apply]"), "layout controls");
      break;
    case "partial":
      await click('[data-layout-part="formula"]');
      await click("[data-layout-apply]");
      await until(
        () => !find("[data-extension-manager]") && find("[data-compact-formula]"),
        "formula only",
      );
      break;
    case "tabs":
      await click('[data-layout-part="sheetTabs"]');
      await click("[data-layout-apply]");
      await until(
        () => !find("[data-extension-manager]") && find(".workbook-sheet-tabs--compact"),
        "compact tabs",
      );
      break;
    case "offline":
      await click("[data-layout-compact]");
      await click("[data-layout-apply]");
      await until(
        () => /界面未能加载|Could not load the layout/i.test(document.body.innerText),
        "offline notice",
      );
      await click("[data-release-close]");
      await until(() => !find("[data-extension-manager]"), "close before going online");
      break;
    case "crash":
      await click("[data-layout-compact]");
      await click("[data-layout-apply]");
      await until(
        () => /精简界面遇到问题|compact layout encountered/i.test(document.body.innerText),
        "crash recovery",
      );
      await until(
        () => !find("[data-extension-manager]") && find('[role="tablist"]'),
        "default controls",
      );
      break;
    case "all":
      await click("[data-layout-compact]");
      await click("[data-layout-apply]");
      await until(
        () =>
          !find("[data-extension-manager]") &&
          find("[data-compact-toolbar]") &&
          find("[data-compact-status]"),
        "full compact UI",
      );
      break;
    case "categories":
      await click("[data-ribbon-expand]");
      for (const category of ["insert", "data", "review", "view"]) {
        const selector = `[data-ribbon-category="${category}"]`;
        await click(selector);
        await until(
          () =>
            find(selector)?.getAttribute("aria-selected") === "true" &&
            find('[role="tabpanel"]')?.getAttribute("aria-labelledby") === find(selector).id,
          `expanded ${category} tools`,
        );
      }
      await click("[data-ribbon-expand]");
      await until(
        () => find("[data-compact-toolbar]") && !find(".spreadsheet-ribbon__panel"),
        "compact tools again",
      );
      break;
    case "dashboard":
      await click("[data-ribbon-expand]");
      await click('[data-ribbon-category="insert"]');
      await click("[data-insert-dashboard]");
      await click(".t-dialog:has(.create-dashboard) .t-dialog__footer .t-button--theme-primary");
      await until(
        () => find(".dashboard-bar [data-workspace-restore]") && find("[data-compact-status]"),
        "dashboard recovery",
      );
      await click(".dashboard-bar [data-workspace-restore]");
      await until(
        () =>
          find(".dashboard-bar") &&
          !find("[data-workspace-restore]") &&
          !find("[data-compact-status]"),
        "default dashboard UI",
      );
      return true;
    case "start-watch":
      await click('[data-ribbon-category="formulas"]');
      await click('[data-formula-audit="watch-window"]');
      await until(() => find("[data-watch-reference-input] input"), "watch draft input");
      find("[data-watch-reference-input] input").focus();
      break;
    case "finish-watch":
      await click("[data-compact-watch-add]");
      await until(
        () => find("[data-compact-watch-reference] input")?.value === "B7",
        "B7 draft after layout switch",
      );
      await click("[data-compact-watch-confirm]");
      await until(
        () => find("[data-compact-watch] li strong")?.textContent.includes("B7"),
        "saved B7 reference",
      );
      await click("[data-compact-watch-toggle]");
      break;
    case "watch":
      await click("[data-compact-watch-toggle]");
      await click("[data-compact-watch-add]");
      await click("[data-compact-watch-confirm]");
      await until(() => find("[data-compact-watch] li"), "first watch");
      await click("[data-compact-watch-toggle]");
      break;
    case "undo":
      await click("[data-compact-undo]");
      break;
    case "save":
      await fileMenu();
      await click("[data-compact-file]");
      break;
    case "restore":
      await click("[data-workspace-restore]");
      await until(
        () => !find("[data-workspace-restore]") && find('[role="tablist"]'),
        "default workspace",
      );
      break;
  }
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  return surface();
}

function visibleControls() {
  const inspect = (selector) => {
    const region = document.querySelector(selector)?.getBoundingClientRect();
    if (!region) return false;
    const x = region.x + region.width / 2;
    const y = region.y + region.height / 2;
    return !!document.elementFromPoint(x, y)?.closest(selector);
  };
  return {
    file: inspect('[data-workbook-file="menu"]'),
    restore: inspect("[data-workspace-restore]"),
    grid: document.querySelector(".sheet-grid__scroller").clientWidth,
    documentWidth: document.documentElement.scrollWidth,
  };
}

export function prepareLayoutTest() {
  let crash = false;
  let failToolbarCss = false;
  let toolbarCssRequests = 0;
  const assistant = Promise.withResolvers();
  return {
    plugin: {
      name: "workspace-layout-fault",
      configurePreviewServer(server) {
        server.middlewares.use((req, res, next) => {
          if (/^\/assets\/AssistantDialog-[\w-]+\.js$/.test(req.url)) {
            void assistant.promise.then(next);
            return;
          }
          if (/^\/assets\/CompactToolbar-[\w-]+\.css$/.test(req.url)) toolbarCssRequests++;
          if (failToolbarCss && /^\/assets\/CompactToolbar-[\w-]+\.css$/.test(req.url)) {
            failToolbarCss = false;
            res.writeHead(503, { "Cache-Control": "no-store" });
            res.end();
            return;
          }
          if (!crash || !/^\/assets\/CompactToolbar-[\w-]+\.js$/.test(req.url)) return next();
          res.setHeader("Content-Type", "text/javascript");
          res.setHeader("Cache-Control", "no-store");
          res.end("export default {setup(){throw new Error('layout fixture');}}");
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
      const read = () => evaluate(`(${readGrid})()`);
      const narrow = async (compact) => {
        await send("Emulation.setDeviceMetricsOverride", {
          width: 360,
          height: 660,
          deviceScaleFactor: 1.25,
          mobile: false,
        });
        await evaluate("new Promise(r=>setTimeout(r,200))");
        const controls = await evaluate(`(${visibleControls})()`);
        const tree = await send("Accessibility.getFullAXTree");
        const buttons = tree.nodes.filter(
          (node) => !node.ignored && node.role?.value === "button" && node.name?.value,
        );
        const hasRestore = buttons.some((node) =>
          /恢复默认界面|Restore default UI/i.test(node.name.value),
        );
        report.steps.push({
          action: "narrow",
          compact,
          ...controls,
          hasRestore,
          namedButtons: buttons.length,
        });
        assert.ok(controls.grid > 0 && controls.documentWidth <= 360);
        assert.equal(controls.file, true);
        assert.equal(controls.restore, compact);
        assert.equal(hasRestore, compact);
        await send("Emulation.setDeviceMetricsOverride", {
          width: 1440,
          height: 960,
          deviceScaleFactor: 1,
          mobile: false,
        });
        await evaluate("new Promise(r=>setTimeout(r,200))");
      };
      const step = async (action) => {
        const state = await evaluate(`(${control})("${action}")`);
        report.steps.push({ action, ...state });
        assert.ok(state.stable, "The grid was remounted");
        if (action !== "open") assert.equal(state.inert, false);
        return state;
      };
      const offline = async (value) =>
        send("Network.emulateNetworkConditions", {
          offline: value,
          latency: 0,
          downloadThroughput: -1,
          uploadThroughput: -1,
        });
      await send("Network.enable");
      await send("Emulation.setDeviceMetricsOverride", {
        width: 1440,
        height: 960,
        deviceScaleFactor: 1,
        mobile: false,
      });
      await send("Network.setCacheDisabled", { cacheDisabled: true });
      await send("Page.navigate", { url });
      await waitForGrid(read, "idle");
      await narrow(false);
      const ready = await read();
      for (const type of ["mousePressed", "mouseReleased"]) {
        await send("Input.dispatchMouseEvent", {
          type,
          button: "left",
          clickCount: 1,
          x: ready.grid.x + ready.grid.w / 2,
          y: ready.grid.y + ready.grid.h / 2,
        });
      }
      await press(send, "6");
      await press(send, "Enter");
      await waitForGrid(read, "saved");
      await step("remember");
      await step("open");
      const first = await step("partial");
      assert.equal(first.formula, true);
      assert.equal(first.compact, false);
      assert.equal(first.status, false);
      assert.equal(first.selection, "A2");
      assert.equal(first.tabs, false);
      await step("open");
      const tabs = await step("tabs");
      assert.deepEqual(tabs, { ...first, tabs: true });
      report.steps.push("Changed worksheet tabs independently of status and formula controls");
      await step("open");
      await offline(true);
      const failed = await step("offline");
      assert.deepEqual(failed, tabs);
      await offline(false);
      const reload = async () => {
        await send("Page.reload");
        // A second reload has the same navigation type as the old document.
        const fresh = await waitForGrid(
          () => evaluate(`window.previousScroller ? {} : (${readGrid})()`),
          "saved",
          true,
        );
        await step("remember");
        return fresh;
      };
      await reload();
      toolbarCssRequests = 0;
      failToolbarCss = true;
      await step("open");
      await step("offline");
      assert.equal(failToolbarCss, false, "The compact stylesheet was not requested");
      await step("open");
      await step("all");
      assert.equal(toolbarCssRequests, 2, "Retry must request the missing stylesheet");
      assert.equal(
        await evaluate(
          `getComputedStyle(document.querySelector("[data-compact-toolbar]")).display`,
        ),
        "flex",
        "Retry must apply the compact toolbar styles before switching",
      );
      await step("restore");
      report.steps.push("Retried a failed compact stylesheet without reloading the page");
      try {
        await step("cancel-delayed");
      } finally {
        assistant.resolve();
      }
      await step("open");
      assert.ok(await evaluate(`!document.querySelector(".assistant-dialog")`));
      report.steps.push("Cancelled a delayed tool and opened another without losing the grid");
      await reload();
      crash = true;
      await step("open");
      const restored = await step("crash");
      assert.equal(restored.recovery, false);
      assert.equal(restored.compact, false);
      crash = false;
      await reload();
      await step("start-watch");
      await send("Input.insertText", { text: "B7" });
      await step("open");
      await step("all");
      await step("finish-watch");
      await step("restore");
      report.steps.push("Preserved an unsubmitted B7 watch across layout replacement");
      await reload();
      const initial = await read();
      const clickFirst = async () => {
        for (const type of ["mousePressed", "mouseReleased"])
          await send("Input.dispatchMouseEvent", {
            type,
            button: "left",
            clickCount: 1,
            x: initial.grid.x + initial.grid.w / 2,
            y: initial.grid.y + initial.grid.h / 2,
          });
      };
      await clickFirst();
      checkCell(await read(), "A1", "6");
      await press(send, "9");
      await press(send, "Enter");
      await evaluate("new Promise(r=>setTimeout(r,110))");
      await send("Input.dispatchMouseEvent", {
        type: "mouseWheel",
        x: initial.grid.x + 300,
        y: initial.grid.y + 100,
        deltaX: 138,
        deltaY: 196,
      });
      await evaluate("new Promise(r=>setTimeout(r,260))");
      const before = await step("remember");
      assert.ok(before.top > 0 && before.left > 0);
      await step("open");
      const compact = await step("all");
      assert.equal(compact.selection, before.selection);
      assert.equal(compact.top, before.top);
      assert.equal(compact.left, before.left);
      assert.ok(compact.recovery && compact.formula);
      await narrow(true);
      const returned = await step("categories");
      assert.equal(returned.stable, true);
      assert.equal(returned.selection, compact.selection);
      assert.ok(returned.compact && returned.status && returned.tabs && returned.recovery);
      report.steps.push(
        "Opened insert, data, review and view tools and returned to compact controls",
      );
      await step("watch");
      await step("undo");
      await evaluate(
        "(()=>{const grid=document.querySelector('.sheet-grid__scroller');grid.scrollTo(0,0);})()",
      );
      await evaluate("new Promise(r=>setTimeout(r,180))");
      const anchor = await read();
      const center = await evaluate(
        "(()=>{const s=document.querySelector('.sheet-grid__scroller').getBoundingClientRect();return {x:s.x,y:s.y}})()",
      );
      for (const type of ["mousePressed", "mouseReleased"])
        await send("Input.dispatchMouseEvent", {
          type,
          button: "left",
          clickCount: 1,
          x: center.x + anchor.grid.w / 2,
          y: center.y + anchor.grid.h / 2,
        });
      checkCell(await read(), "A1", "6");
      await press(send, "7");
      await press(send, "Enter");
      await step("save");
      await waitForGrid(read, "saved", true);
      const normal = await step("restore");
      assert.equal(normal.compact, false);
      assert.equal(normal.status, false);
      assert.equal(normal.tabs, false);
      checkCell(await reload(), "A1", "7");
      report.steps.push("Verified compact save and reload in default layout");
      await step("open");
      await step("all");
      assert.equal(await evaluate(`(${control})("dashboard")`), true);
      report.steps.push("Restored the default layout from the dashboard without the ribbon");
    },
  };
}
