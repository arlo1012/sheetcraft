import assert from "node:assert/strict";
import { checkCell, press, readGrid, waitForGrid } from "./browser-grid.mjs";

export function isolateClipboard() {
  const execCommand = document.execCommand.bind(document);
  document.execCommand = (command, ...args) =>
    /^(copy|cut|paste)$/i.test(command) ? false : execCommand(command, ...args);
  Object.defineProperty(navigator, "clipboard", { value: undefined });
}

export function dispatchClipboard(type, entries = []) {
  const editor = document.querySelector("[data-cell-editor]");
  const clipboardData = new DataTransfer();
  for (const [mime, value] of entries) clipboardData.setData(mime, value);
  const event = new ClipboardEvent(type, { clipboardData, bubbles: true, cancelable: true });
  editor.dispatchEvent(event);
  return {
    handled: event.defaultPrevented,
    entries: clipboardData.types.map((mime) => [mime, clipboardData.getData(mime)]),
  };
}

export async function exerciseClipboard(send, url, report) {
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
  const settled = () => evaluate("new Promise(resolve => requestAnimationFrame(resolve))");
  const clipboard = (type, entries) =>
    evaluate(`(${dispatchClipboard})(${JSON.stringify(type)}, ${JSON.stringify(entries ?? [])})`);

  await send("Emulation.setDeviceMetricsOverride", {
    width: 1440,
    height: 960,
    deviceScaleFactor: 1,
    mobile: false,
  });
  report.steps.push("Open isolated Chromium profile with system clipboard access disabled");
  await send("Page.addScriptToEvaluateOnNewDocument", { source: `(${isolateClipboard})()` });
  await send("Page.navigate", { url });
  const ready = await waitForGrid(read, "idle");
  checkCell(ready, "A1", "");
  const grid = ready.grid;

  async function click(cell) {
    const x = grid.x + (cell.charCodeAt(0) - 65 + 0.5) * grid.w;
    const y = grid.y + (Number(cell.slice(1)) - 0.5) * grid.h;
    for (const type of ["mousePressed", "mouseReleased"]) {
      await send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
    }
    await settled();
  }

  async function enter(cell, text) {
    await click(cell);
    await press(send, text[0]);
    if (text.length > 1) await send("Input.insertText", { text: text.slice(1) });
    await press(send, "Enter");
    await settled();
  }

  async function selectSheet(index) {
    await evaluate(`document.querySelectorAll(".workbook-sheet-tabs__tab")[${index}].click()`);
    await settled();
    assert.equal(
      await evaluate(
        `document.querySelectorAll(".workbook-sheet-tabs__tab")[${index}].ariaSelected`,
      ),
      "true",
    );
  }

  report.steps.push("Copy formula as DOM clipboard data and paste on another sheet");
  const sourceName = await evaluate(
    'document.querySelector(".workbook-sheet-tabs__tab .workbook-sheet-tabs__name").textContent',
  );
  const sourceRef = `'${sourceName.replaceAll("'", "''")}'!$A$1`;
  await evaluate('document.querySelector(".workbook-sheet-tabs__add").click()');
  await settled();
  await selectSheet(1);
  await enter("A1", "10");
  await enter("B2", "5");
  await selectSheet(0);
  await enter("A1", "7");
  await enter("B1", `=A1+$A$1+${sourceRef}`);
  await click("B1");
  checkCell(await read(), "B1", undefined, "21");
  const copied = await clipboard("copy");
  assert.equal(copied.handled, true);
  assert.equal(new Map(copied.entries).get("text/plain"), "21");
  assert.ok(copied.entries.some(([type, value]) => type !== "text/plain" && value));

  await selectSheet(1);
  await click("C2");
  checkCell(await read(), "C2", "");
  assert.equal((await clipboard("paste", copied.entries)).handled, true);
  await settled();
  const pasted = await read();
  checkCell(pasted, "C2", undefined, "22");
  assert.ok(pasted.input.startsWith("=B2+$A$1+"));
  assert.ok(pasted.input.endsWith("!$A$1"));
  await press(send, "z", 2);
  checkCell(await read(), "C2", "");
  await press(send, "y", 2);
  checkCell(await read(), "C2", pasted.input, "22");

  report.steps.push("Paste external TSV as one transaction and verify Undo/Redo");
  await click("D4");
  assert.equal((await clipboard("paste", [["text/plain", "9\t中英\r\n11\t12"]])).handled, true);
  await settled();
  await click("E4");
  checkCell(await read(), "E4", "中英");
  await click("D5");
  checkCell(await read(), "D5", "11");
  await press(send, "z", 2);
  checkCell(await read(), "D5", "");
  await click("E4");
  checkCell(await read(), "E4", "");
  await press(send, "y", 2);
  checkCell(await read(), "E4", "中英");
  await click("D5");
  checkCell(await read(), "D5", "11");

  report.steps.push("Reject oversized TSV with a visible limit and no undo entry");
  await click("F5");
  const limitVisible = () => evaluate('document.body.innerText.includes("100,000")');
  assert.equal(await limitVisible(), false);
  assert.equal(
    await evaluate(
      `(${dispatchClipboard})("paste", [["text/plain", "7\\n".repeat(150000)]]).handled`,
    ),
    true,
  );
  await settled();
  assert.equal(await limitVisible(), true);
  checkCell(await read(), "F5", "");
  await press(send, "z", 2);
  await click("D5");
  checkCell(await read(), "D5", "");
  await press(send, "y", 2);
  checkCell(await read(), "D5", "11");
}
