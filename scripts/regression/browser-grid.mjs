import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";

// Read the same formula bar, editor and accessible computed value users see.
// Keep whitespace intact. A single line break in the next cell is the SR-22 bug.
export function readGrid() {
  const editor = document.querySelector("[data-cell-editor]");
  const formula = document.querySelector("[data-formula-input]");
  const anchor = document.querySelector("[data-cell-editor-anchor]")?.getBoundingClientRect();
  const frame = document.querySelector("[data-cell-editor-frame]")?.getBoundingClientRect();
  return {
    status: document.querySelector("[data-save-status]")?.dataset.saveStatus,
    reload: performance.getEntriesByType("navigation")[0]?.type === "reload",
    cell: editor?.dataset.cellEditor,
    editing: editor?.classList.contains("is-editing"),
    draft: editor?.value,
    input: formula?.value,
    display: editor
      ?.getAttribute("aria-label")
      ?.split(/, |，/)
      .at(-1),
    // The idle frame extends one pixel above and left of the active cell.
    grid: anchor &&
      frame && { x: anchor.x, y: anchor.y, w: frame.right - anchor.x, h: frame.bottom - anchor.y },
  };
}

export function checkCell(state, cell, input, display) {
  assert.equal(state.cell, cell);
  assert.equal(state.editing, false, `${cell} unexpectedly in edit mode`);
  assert.equal(state.draft, "", `${cell} retained a draft`);
  if (input !== undefined) assert.equal(state.input, input, `${cell} formula bar`);
  if (display !== undefined) assert.equal(state.display, display, `${cell} computed value`);
}

export async function press(send, key, modifiers = 0) {
  const [code, windowsVirtualKeyCode, text] = {
    Enter: ["Enter", 13, "\r"],
    Tab: ["Tab", 9],
    Escape: ["Escape", 27],
    "=": ["Equal", 187, "="],
  }[key] ?? [
    (/\d/.test(key) ? "Digit" : "Key") + key.toUpperCase(),
    key.toUpperCase().charCodeAt(0),
    key,
  ];
  const event = { key, code, windowsVirtualKeyCode, modifiers };
  // With text, Chromium delivers native editing behavior if keydown isn't canceled.
  await send(
    "Input.dispatchKeyEvent",
    modifiers || !text
      ? { ...event, type: "rawKeyDown" }
      : { ...event, type: "keyDown", text, unmodifiedText: text },
  );
  await send("Input.dispatchKeyEvent", { ...event, type: "keyUp" });
}

export async function waitForGrid(read, status, reload = false, timeout = 30_000) {
  // Page.reload can resolve while the old document still says "saved".
  const deadline = Date.now() + timeout;
  do {
    const state = await read().catch((error) => {
      if (!/context was destroyed|Cannot find context|target navigated/i.test(error.message))
        throw error;
      return {};
    });
    if (state.status === "error") throw new Error("Workbook storage error");
    if (state.status === status && state.reload === reload && state.grid?.w > 0) return state;
    await delay(100);
  } while (Date.now() < deadline);
  throw new Error(`Timed out waiting for ${status} (reload=${reload})`);
}

// This runs only in the temporary browser profile. Exercise the actual recovery
// dialog without assuming how IndexedDB stores, orders or identifies snapshots.
async function restoreFirstVersion() {
  const deadline = Date.now() + 10_000;
  async function waitFor(query, label) {
    while (Date.now() < deadline) {
      const match = query();
      if (match) return match;
      const error = document.querySelector(".workbook-history [role=alert]");
      if (error) throw new Error(error.textContent);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error(`Timed out waiting for ${label}`);
  }
  const click = async (selector) => {
    const element = await waitFor(() => document.querySelector(selector), selector);
    element.click();
  };
  await click('[data-workbook-file="menu"]');
  await click('[data-workbook-file="history"]');
  await click('[data-workbook-version="1"]');
  const confirm = await waitFor(
    () =>
      [...document.querySelectorAll("button:enabled")].find((button) =>
        /^(Restore selected version|恢复所选版本)$/.test(button.textContent.trim()),
      ),
    "restore button",
  );
  confirm.click();
  await waitFor(() => !document.querySelector(".workbook-history"), "restore completion");
}

export async function exerciseGrid(send, url, report) {
  let grid;
  const log = (step) => report.steps.push(step);
  async function evaluate(expression) {
    const { result, exceptionDetails } = await send("Runtime.evaluate", {
      expression,
      returnByValue: true,
    });
    if (exceptionDetails)
      throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  }
  async function read() {
    report.lastState = await evaluate(`(${readGrid})()`);
    return report.lastState;
  }

  async function open(reload) {
    log(reload ? "Reload saved workbook" : "Open blank workbook");
    if (reload) await send("Page.reload");
    else await send("Page.navigate", { url });
    const state = await waitForGrid(read, reload ? "saved" : "idle", reload);
    checkCell(state, "A1", reload ? "0" : "");
    grid = state.grid;
  }

  async function clickAt(x, y) {
    for (const type of ["mousePressed", "mouseReleased"]) {
      await send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
    }
  }

  // This scenario uses only single-letter columns in a default, unscrolled sheet.
  async function click(cell, input, display) {
    log(`Click ${cell}`);
    const x = grid.x + (cell.charCodeAt(0) - 65 + 0.5) * grid.w;
    const y = grid.y + (Number(cell.slice(1)) - 0.5) * grid.h;
    await clickAt(x, y);
    checkCell(await read(), cell, input, display);
  }

  async function enter(cell, text, nextInput = "") {
    await click(cell);
    log(`Type ${text} + Enter`);
    await press(send, text[0]);
    if (text.length > 1) await send("Input.insertText", { text: text.slice(1) });
    await press(send, "Enter");
    checkCell(await read(), cell[0] + (Number(cell.slice(1)) + 1), nextInput);
  }

  async function history(key) {
    log(key === "z" ? "Undo" : "Redo");
    await press(send, key, 2);
  }

  await send("Emulation.setDeviceMetricsOverride", {
    width: 1440,
    height: 960,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await open(false);
  log("SR-22: blank destination");
  await enter("J1", "5");
  await waitForGrid(read, "saved");
  await click("A1", "");
  await click("J2", "");
  await history("z");
  await click("J1", "");
  await history("y");
  await click("J1", "5");
  const blank = "=ISBLANK(J2)";
  await enter("K1", blank);
  await click("K1", blank, "TRUE");

  log("SR-22: occupied destination");
  await enter("J2", "keep");
  await enter("J1", "6", "keep");
  await click("K1", blank, "FALSE");
  await click("J2", "keep");
  await history("z");
  await click("J1", "5");
  await click("J2", "keep");
  await history("y");
  await click("J1", "6");

  log("SR-22: Enter-only variant of SR-03");
  const sum = "=SUM(IF(A1:A2,B1,C1))";
  await enter("A1", "1");
  await enter("B1", "10");
  await enter("C1", "20");
  await enter("D1", sum);
  await click("D1", sum, "30");
  await enter("B1", "45");
  await enter("C1", "14");
  await click("D1", sum, "59");
  await enter("A1", "0");
  await click("D1", sum, "28");
  await history("z");
  await click("D1", sum, "59");
  await history("y");
  await click("D1", sum, "28");
  await click("A2", "");

  log("Wait for autosave");
  await waitForGrid(read, "saved");
  await open(true);
  await click("A2", "");
  await click("D1", sum, "28");
  await click("J1", "6");
  await click("J2", "keep");
  await click("K1", blank, "FALSE");

  await click("F4", "");
  log("Type a + Alt+Enter + b + Tab");
  await press(send, "a");
  await press(send, "Enter", 1);
  await press(send, "b");
  await press(send, "Tab");
  checkCell(await read(), "G4", "");
  await click("F4", "a\nb");

  log("Finish grid composition after clicking the formula bar");
  await click("A3", "");
  await press(send, "p");
  await send("Input.imeSetComposition", { text: "zhong", selectionStart: 5, selectionEnd: 5 });
  const target = await evaluate(`(() => {
    const r = document.querySelector("[data-formula-input]").getBoundingClientRect();
    return { x: r.x + 20, y: r.y + r.height / 2 };
  })()`);
  await clickAt(target.x, target.y);
  await send("Input.insertText", { text: "中文" });
  assert.equal((await read()).input, "p中文");
  assert.deepEqual(
    await evaluate(`(() => {
    const e = document.activeElement;
    return [e.matches("[data-formula-input]"), e.selectionStart, e.selectionEnd];
  })()`),
    [true, 3, 3],
  );
  await history("z");
  assert.equal((await read()).input, "p");
  await history("y");
  assert.equal((await read()).input, "p中文");
  await press(send, "Enter");
  await click("A3", "p中文", "p中文");
  await waitForGrid(read, "saved", true);

  log("Restore the first saved version from the File menu");
  const { exceptionDetails } = await send("Runtime.evaluate", {
    expression: `(${restoreFirstVersion})()`,
    awaitPromise: true,
  });
  if (exceptionDetails)
    throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
  const recovered = await waitForGrid(read, "saved", true);
  checkCell(recovered, "A1", "");
  grid = recovered.grid;
  await click("J1", "5");
  await click("J2", "");
  await click("D1", "");
}
