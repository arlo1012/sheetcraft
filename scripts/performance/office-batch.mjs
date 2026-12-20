import assert from "node:assert/strict";
import { dispatchClipboard } from "../regression/browser-clipboard.mjs";
import { checkCell, press, waitForGrid } from "../regression/browser-grid.mjs";

// Start at event capture so the CDP round trip is outside the measurement.
// A lazy filter panel must also have rendered its choices before we time paint.
function watchAction(event, readySelector) {
  window.batchPaint = new Promise((resolve) => {
    window.addEventListener(
      event,
      () => {
        const start = performance.now();
        function nextFrame() {
          if (
            readySelector &&
            !document.querySelector(readySelector) &&
            performance.now() - start < 30000
          )
            return requestAnimationFrame(nextFrame);
          requestAnimationFrame(() => resolve(performance.now() - start));
        }
        requestAnimationFrame(nextFrame);
      },
      { capture: true, once: true },
    );
  });
}

async function clickTool(selector) {
  const start = performance.now();
  while (!document.querySelector(selector)) {
    if (performance.now() - start > 10000) throw new Error("Missing " + selector);
    await new Promise((resolve) => requestAnimationFrame(resolve));
  }
  document.querySelector(selector).click();
  await new Promise((resolve) => requestAnimationFrame(resolve));
}

export async function measureOfficeBatch({
  send,
  evaluate,
  read,
  report,
  click,
  saved,
  sampleMemory,
}) {
  const { rows, workload } = report.fixture;
  const formula = workload === "formula";
  const metrics = (report.metrics = {});
  const activate = (selector) => evaluate(`(${clickTool})(${JSON.stringify(selector)})`);
  async function measure(name, event, action, readySelector) {
    report.steps.push(name);
    await evaluate(`(${watchAction})("${event}",${JSON.stringify(readySelector)})`);
    await action();
    const paintMs = await evaluate("window.batchPaint");
    assert.ok(Number.isFinite(paintMs) && paintMs > 0);
    const sample = (metrics[name] = { paintMs });
    if (!readySelector) {
      const start = performance.now();
      await saved();
      sample.saveWaitMs = performance.now() - start;
    }
    sample.usedHeapBytes = await sampleMemory();
    console.log(name, sample);
  }
  async function visit(address, value) {
    await evaluate('document.querySelector("[data-address-input]").focus()');
    await send("Input.insertText", { text: address });
    await press(send, "Enter");
    checkCell(await read(), address, value);
  }
  async function checkNet(expected) {
    await click(7);
    checkCell(await read(), "H1", formula ? "=G1-D1" : expected, expected);
  }
  async function undo(name) {
    await click(0);
    await measure(name, "keydown", () => press(send, "z", 2));
    await click(0);
    checkCell(await read(), "A1", "1");
    await checkNet("10");
    await click(0);
  }

  await click(0);
  const text = Array.from({ length: 128 }, (_, i) => 11 + (i % 20)).join("\n");
  await measure("paste128", "paste", async () => {
    const handled = await evaluate(
      `(${dispatchClipboard})("paste",[["text/plain",${JSON.stringify(text)}]]).handled`,
    );
    assert.equal(handled, true);
  });
  await visit("A128", "18");
  await visit("A129", "9");
  await visit("A1", "11");
  await checkNet(formula ? "110" : "10");
  await undo("undoPaste");
  await visit("A128", "8");
  await visit("A1", "1");

  await activate('[data-ribbon-category="data"]');
  await activate('[data-data-action="sort"]');
  await measure("sortDesc", "click", () => activate('[data-data-sort="descending"]'));
  await click(0);
  checkCell(await read(), "A1", "20");
  await click(1);
  checkCell(await read(), "B1", "Item 20");
  await checkNet("836");
  // The final record after a stable descending sort is the last 1 in the repeating 1–20 series.
  const lastOne = rows - ((rows - 1) % 20);
  await visit(`B${rows}`, `Item ${lastOne}`);
  await visit("A1", "20");
  await undo("undoSort");
  await visit(`B${rows}`, `Item ${rows}`);
  await visit("A1", "1");

  await measure("filterToggle", "click", () =>
    activate('[data-data-action="filter"] .ribbon-split-button__main'),
  );
  await measure(
    "filterMenu",
    "click",
    () => activate('[data-filter-column="0"]'),
    ".filter-value-list__label",
  );
  const options = await evaluate(
    'Array.from(document.querySelectorAll(".filter-value-list__label"),v=>v.textContent.trim())',
  );
  assert.equal(options.length, 20);
  assert.ok(options.includes("20"));
  await activate('.filter-value-list__tools input[type="checkbox"]');
  await evaluate(`Array.from(document.querySelectorAll(".filter-value-list__label"))
    .find(v=>v.textContent.trim()==="20").closest(".filter-value-list__row").querySelector("input").click()`);
  await measure("filterApply", "click", () => activate(".filter-panel-actions button:last-child"));
  await click(0, 1);
  checkCell(await read(), "A20", "20");
  report.steps.push("Reload and verify filtered rows");
  await send("Page.reload");
  await waitForGrid(read, "saved", true, 120000);
  report.reloadMs = await evaluate("performance.now()");
  await click(1, 1);
  checkCell(await read(), "B20", "Item 20");
  await click(1, 2);
  checkCell(await read(), "B40", "Item 40");
}
