import assert from "node:assert/strict";
import { checkCell, press, readGrid, waitForGrid } from "./browser-grid.mjs";

function observeTasks() {
  const NativeWorker = Worker;
  const state = (window.automationTest = { running: 0, started: 0, hold: false, keys: [] });
  window.Worker = class extends NativeWorker {
    constructor(url, options) {
      super(url, options);
      this.automation = options?.name === "sheetcraft.automation";
      if (this.automation) {
        state.running++;
        state.started++;
      }
    }
    postMessage(message, ...args) {
      if (this.automation) {
        state.keys = Object.keys(message).sort();
        if (state.hold) return;
      }
      super.postMessage(message, ...args);
    }
    terminate() {
      if (this.automation) state.running--;
      this.automation = false;
      super.terminate();
    }
  };
}

async function automationStep(step) {
  const query = (selector) => document.querySelector(selector);
  const until = async (check, label) => {
    const end = performance.now() + 7000;
    do {
      const result = check();
      if (result) return result;
      await new Promise((r) => setTimeout(r, 25));
    } while (performance.now() < end);
    throw Error("Local scripts timed out at " + label);
  };
  const click = async (selector) =>
    (await until(() => query(selector + ":not(:disabled)"), selector)).click();
  const area = () => query("[data-script-editor]");
  const status = (role) =>
    query("[data-automation]")
      ?.closest('[role="dialog"],.t-dialog')
      ?.querySelector('[role="' + role + '"]')?.innerText;
  const fill = async (value) => {
    const editor = area();
    editor.focus();
    editor.value = value;
    editor.dispatchEvent(new Event("input", { bubbles: true }));
    editor.blur();
    await new Promise((r) => requestAnimationFrame(r));
  };
  const preview = async () => {
    await click("[data-script-preview]");
    return await until(() => query("[data-script-diff]")?.innerText, "review");
  };
  if (step === "open") {
    await click('[data-workbook-file="menu"]');
    await click('[data-workspace-tool="automation"]');
    await until(area, "editor");
    return area().value;
  }
  if (step === "invalid") {
    await fill("selection.map((value) =>\n  fetch(value));");
    await click("[data-script-preview]");
    return await until(() => status("alert"), "location");
  }
  if (step === "cancel") {
    await click("[data-script-example]");
    window.automationTest.hold = true;
    await click("[data-script-preview]");
    await click("[data-script-stop]");
    await until(() => !window.automationTest.running, "stop");
    await click("[data-script-preview]");
    await until(() => status("alert"), "timeout");
    window.automationTest.hold = false;
    return status("alert");
  }
  if (step === "typescript") {
    const radio = await until(() => query("[data-script-typescript]"), "TS");
    radio.click();
    await until(() => area().value.includes(": number"), "TypeScript example");
    const diff = await preview();
    await click("[data-script-cancel]");
    return diff;
  }
  if (step === "record") {
    await click("[data-script-record]");
    await click("[data-script-abs]");
    await click("[data-script-truncate]");
    await click("[data-script-generate]");
    await until(area, "script generation");
    const code = area().value;
    const diff = await preview();
    await fill(code + " ");
    if (query("[data-script-approve]")) throw new Error("Changed editor retained an old approval");
    return { code, diff };
  }
  if (step === "apply") {
    await preview();
    await click("[data-script-approve]");
    await until(() => !query("[data-script-diff]"), "approve");
    await click("[data-script-close]");
    await until(() => !query("[data-automation]"), "close");
    return { ...window.automationTest };
  }
}

export function prepareAutomationTest() {
  return {
    plugin: { name: "local-automation" },
    async run(send, url, report) {
      const evaluate = async (expression) => {
        const { result, exceptionDetails } = await send("Runtime.evaluate", {
          expression,
          awaitPromise: true,
          returnByValue: true,
        });
        if (exceptionDetails)
          throw Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
        return result.value;
      };
      const read = () => evaluate(`(${readGrid})()`);
      const step = (name) => evaluate(`(${automationStep})("${name}")`);
      await send("Page.enable");
      await send("Page.addScriptToEvaluateOnNewDocument", { source: `(${observeTasks})()` });
      await send("Page.navigate", { url });
      const { grid } = await waitForGrid(read, "idle");
      const focus = async () => {
        for (const type of ["mousePressed", "mouseReleased"])
          await send("Input.dispatchMouseEvent", {
            type,
            button: "left",
            clickCount: 1,
            x: grid.x + grid.w / 2,
            y: grid.y + grid.h / 2,
          });
      };
      await focus();
      await press(send, "3");
      await send("Input.insertText", { text: ".75" });
      await press(send, "Enter");
      await focus();
      checkCell(await read(), "A1", "3.75");
      assert.match(await step("open"), /trunc/);
      assert.match(await step("invalid"), /第 2 行|Line 2/);
      assert.match(await step("cancel"), /超时|time limit/i);
      checkCell(await read(), "A1", "3.75");
      report.steps.push(
        "Reject unsupported operations with location, stop and time out held tasks",
      );
      assert.match(await step("typescript"), /A1.*3\.75.*→ 4/);
      const recording = await step("record");
      assert.match(recording.code, /Math\.trunc\(Math\.abs\(value\)\)/);
      assert.match(recording.diff, /A1.*3\.75.*→ 3/);
      checkCell(await read(), "A1", "3.75");
      report.steps.push(
        "Review typed rounding, cancel, record two steps and invalidate edited preview",
      );
      const state = await step("apply");
      assert.equal(state.running, 0);
      assert.equal(state.started, 6);
      assert.deepEqual(state.keys, ["language", "source", "values"]);
      await focus();
      checkCell(await read(), "A1", "3");
      await press(send, "z", 2);
      checkCell(await read(), "A1", "3.75");
      report.steps.push("Approve the new preview, verify no worker remains and undo");
    },
  };
}
