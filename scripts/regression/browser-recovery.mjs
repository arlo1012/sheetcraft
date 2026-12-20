// Continue the main grid run in its temporary profile. A1 is blank and the
// previously restored document has a saved history entry.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { checkCell, press, readGrid, waitForGrid } from "./browser-grid.mjs";

// Only the damaged-copy case alters the fixture outside the product. Keep the
// revision envelope valid so another tab can repair it by importing a backup.
async function storedCopy(damage) {
  const request = indexedDB.open("sheetcraft-workbook");
  const db = await new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    const tx = db.transaction("workbooks", damage ? "readwrite" : "readonly");
    const store = tx.objectStore("workbooks");
    const read = store.get("current");
    return await new Promise((resolve, reject) => {
      tx.onabort = () => reject(tx.error);
      tx.oncomplete = () => resolve(read.result);
      if (damage) {
        read.onsuccess = () => store.put({ ...read.result, snapshot: { version: -1 } }, "current");
      }
    });
  } finally {
    db.close();
  }
}

async function imageState() {
  const open = indexedDB.open("sheetcraft-image-assets");
  const db = await new Promise((resolve, reject) => {
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  try {
    const tx = db.transaction("assets");
    const store = tx.objectStore("assets");
    const keys = store.getAllKeys();
    const values = store.getAll();
    return await new Promise((resolve, reject) => {
      tx.onabort = () => reject(tx.error);
      tx.oncomplete = () =>
        resolve({
          keys: keys.result,
          sizes: values.result.flatMap((value) => (value.blob ? [value.blob.size] : [])),
        });
    });
  } finally {
    db.close();
  }
}

function selectFile(format, base64) {
  const input = document.querySelector(
    format === "json" ? '[data-workbook-file="input"]' : `[data-${format}-file-input]`,
  );
  const files = new DataTransfer();
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  files.items.add(
    new File([bytes], "table." + format, { type: format === "json" ? "application/json" : "" }),
  );
  input.files = files.files;
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

async function until(tab, expression) {
  const deadline = Date.now() + 10_000;
  do {
    const result = await tab.evaluate(expression);
    if (result) return result;
    await delay(50);
  } while (Date.now() < deadline);
  throw new Error("Missing recovery state: " + expression);
}

function click(tab, selector) {
  const find =
    typeof selector === "string"
      ? `document.querySelector(${JSON.stringify(selector)})`
      : `[...document.querySelectorAll("button:enabled")].find(button => ${selector}.test(button.textContent.trim()))`;
  return until(
    tab,
    `(() => {
    const target = ${find};
    if (!target?.checkVisibility({ visibilityProperty: true }) || target.disabled ||
        target.closest('[aria-disabled="true"], [aria-hidden="true"], [inert]')) return false;
    target.click();
    return true;
  })()`,
  );
}

// Both sources can describe a conflict. Check the action's own message too.
function conflictVisible(autosave) {
  const notice = document.querySelector('[data-workbook-file="feedback"]');
  const label = autosave
    ? /^(自动保存已暂停|Autosave paused)$/
    : /^(文件操作失败|File operation failed)$/;
  return (
    label.test(notice?.textContent.trim()) &&
    /其他标签页|another tab/i.test(notice.getAttribute("aria-label"))
  );
}

export async function exerciseConcurrentRecovery(browser, url, report, trackPage) {
  const recover = '[data-workbook-file="recover"]';
  const menu = '[data-workbook-file="menu"]';
  const conflict = `(${conflictVisible})(false)`;
  const read = (tab) => tab.evaluate(`(${readGrid})()`);
  const current = (tab, damage = false) => tab.evaluate(`(${storedCopy})(${damage})`);
  const focus = (tab) => {
    trackPage(tab.send);
    return tab.send("Page.bringToFront");
  };
  async function open(damaged = false) {
    const tab = await browser.newPage();
    trackPage(tab.send);
    await tab.send("Emulation.setDeviceMetricsOverride", {
      width: 1440,
      height: 960,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await tab.send("Page.navigate", { url });
    if (damaged) await until(tab, `!!document.querySelector('${recover}')`);
    else tab.first = await waitForGrid(() => read(tab), "saved");
    return tab;
  }
  async function selectA1(tab) {
    const { x, y, w, h } = tab.first.grid;
    for (const type of ["mousePressed", "mouseReleased"]) {
      await tab.send("Input.dispatchMouseEvent", {
        type,
        x: x + w / 2,
        y: y + h / 2,
        button: "left",
        clickCount: 1,
      });
    }
  }
  async function edit(tab, value) {
    await focus(tab);
    await selectA1(tab);
    checkCell(await read(tab), "A1", "");
    await press(tab.send, value[0]);
    await tab.send("Input.insertText", { text: value.slice(1) });
    await press(tab.send, "Enter");
    checkCell(await read(tab), "A2", "");
  }
  const choose = (tab, format, bytes) =>
    tab.evaluate(`(${selectFile})("${format}", "${bytes.toString("base64")}")`);
  async function importBackup(tab, snapshot) {
    await focus(tab);
    await choose(tab, "json", Buffer.from(JSON.stringify(snapshot)));
    await click(tab, /^(Replace and import|替换并导入)$/);
  }
  const pictureFile = readFileSync(
    new URL(
      "../../packages/xlsx-io/src/tests/images/fixtures/b2-wps-desktop-untouched.xlsx",
      import.meta.url,
    ),
  );
  const replaceXlsx = /^(确认替换并导入|Replace and import)$/;
  async function preview(tab, format, bytes) {
    await focus(tab);
    await click(tab, menu);
    await until(tab, `!!document.querySelector('[data-${format}-file-input]')`);
    await choose(tab, format, bytes);
    if (format === "csv") {
      const target = '[data-csv-target] input[value="replace-workbook"]';
      await until(tab, `!!document.querySelector('${target}')`);
      await tab.evaluate(`document.querySelector('${target}').closest("label").click()`);
      await until(tab, `document.querySelector('${target}').checked`);
    } else {
      await until(
        tab,
        `[...document.querySelectorAll("button:enabled")].some(b => ${replaceXlsx}.test(b.innerText.trim()))`,
      );
    }
  }
  async function verify(revision) {
    const fresh = await open();
    checkCell(fresh.first, "A1", "728", "728");
    assert.equal((await current(fresh)).revision, revision, "stale tab replaced a newer copy");
    await fresh.close();
    return fresh.first.input;
  }

  report.steps.push("SR-36: select history, then save a newer version in another tab");
  const restore = await open();
  const before = await current(restore);
  await click(restore, menu);
  await click(restore, '[data-workbook-file="history"]');
  await click(restore, '[data-workbook-version="1"]');
  const importer = await open();
  const blank = await open();
  const editor = await open();
  const csv = await open();
  await preview(csv, "csv", Buffer.from("ID,Name\r\n032,Luna\r\n"));
  const pictures = await open();
  await preview(pictures, "xlsx", pictureFile);
  const writer = await open();
  await edit(writer, "728");
  await waitForGrid(() => read(writer), "saved");
  const { revision } = await current(writer);
  assert.ok(revision > before.revision);
  await focus(restore);
  await click(restore, /^(Restore selected version|恢复所选版本)$/);
  await until(
    restore,
    `/history has changed|历史版本已变化/.test(document.querySelector(".workbook-history [role=alert]")?.textContent)`,
  );
  await verify(revision);

  report.steps.push("Reject stale JSON import and new blank workbook");
  await importBackup(importer, before.snapshot);
  await until(importer, conflict);
  await verify(revision);
  await focus(blank);
  await click(blank, menu);
  await click(blank, '[data-workspace-tool="documents"]');
  await click(blank, "[data-local-new-blank]");
  await click(blank, "[data-local-confirm]");
  await until(
    blank,
    `/文档已变化|document changed/i.test(document.querySelector('[data-local-workbook-dialog] [role=alert]')?.textContent)`,
  );
  await verify(revision);

  report.steps.push("Reject stale CSV and XLSX replacements and retain pending picture data");
  await focus(csv);
  await click(csv, "[data-csv-import-confirm]");
  await until(
    csv,
    `/其他标签页|another tab/i.test(document.querySelector("[data-csv-error]")?.textContent)`,
  );
  const csvKept = await verify(revision);
  await csv.close();
  await focus(pictures);
  await click(pictures, replaceXlsx);
  await until(
    pictures,
    `/其他标签页|another tab/i.test(document.querySelector("[data-xlsx-error]")?.textContent)`,
  );
  const xlsxKept = await verify(revision);
  const { keys, sizes } = await pictures.evaluate(`(${imageState})()`);
  assert.deepEqual(sizes, [756]);
  const id = keys.find((key) => typeof key === "string");
  assert.match(id, /^image-/);
  assert.deepEqual(keys, [id, ["pending-import", id]]);
  await pictures.close();

  report.steps.push("SR-29: retain the unsaved edit in the stale tab");
  await edit(editor, "345");
  await until(editor, `(${conflictVisible})(true)`);
  await selectA1(editor);
  const retained = await read(editor);
  checkCell(retained, "A1", "345", "345");
  await verify(revision);

  report.steps.push("SR-35: do not discard a damaged copy repaired in another tab");
  const backup = await current(writer, true);
  const reset = await open(true);
  await click(reset, recover);
  await click(reset, '[data-workbook-file="reset"]');
  const fixed = await open(true);
  await importBackup(fixed, backup.snapshot);
  await waitForGrid(() => read(fixed), "saved");
  const repaired = await current(fixed);
  assert.ok(repaired.revision > revision);
  await focus(reset);
  await click(reset, /^(Discard and start blank|放弃并新建)$/);
  await until(reset, conflict);
  assert.equal(await reset.evaluate(`!!document.querySelector('${recover}')`), false);
  const reopened = await verify(repaired.revision);
  report.recovery = {
    initial: before.revision,
    revision,
    repaired: repaired.revision,
    reopened,
    unsaved: retained.input,
  };

  report.steps.push("Retry the picture workbook and verify the new copy after reload");
  const retry = await open();
  await preview(retry, "xlsx", pictureFile);
  await click(retry, replaceXlsx);
  await until(
    retry,
    `(${storedCopy})(false).then(record => record.revision > ${repaired.revision})`,
  );
  await waitForGrid(() => read(retry), "saved");
  const imported = await open();
  const saved = await current(imported);
  const images = saved.snapshot.sheets[0].floatingImages;
  assert.equal(images.length, 12);
  assert.ok(images.every((image) => image.assetId === id));
  assert.deepEqual(await imported.evaluate(`(${imageState})()`), { keys: [id], sizes });
  report.imports = {
    csvKept,
    xlsxKept,
    pending: keys.filter(Array.isArray).length,
    pictureBytes: sizes[0],
    retry: saved.revision,
    pictures: images.length,
  };
}
