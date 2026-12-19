import { deserializeWorkbook, serializeWorkbook } from "@sheetcraft/core/serialization";
import { getActiveSheet, getCellValue, setCellValue } from "@sheetcraft/core/workbook";
import { createIndexedDbWorkbookStore } from "/src/modules/workbook-persistence/indexedDbWorkbookStore.ts";

// This probe runs on a synthetic, row-ordered, dense worksheet. Only A1 changes in the update rounds.
const mode = new URL(location.href).searchParams.get("mode");
if (!["object", "string", "chunks"].includes(mode)) throw new Error("Unknown storage probe mode.");
const CHUNK_CELLS = 16_000;
const raw = mode === "object" ? createIndexedDbWorkbookStore() : undefined;
let workbook;
let effectiveRevision;
let ownDb;
let mark;
let stats;
let abortInjected = false;

const check = (condition, description) => {
  if (!condition) throw Error(description);
};
const use = (request) =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
function finished(transaction) {
  const promised = new Promise((resolve, reject) => {
    transaction.oncomplete = resolve;
    transaction.onabort = () =>
      reject(transaction.error ?? new DOMException("abort", "AbortError"));
    transaction.onerror = () =>
      reject(transaction.error ?? new DOMException("error", "AbortError"));
  });
  void promised.catch(() => {});
  return promised;
}
async function setup() {
  const initial = await (await fetch("/office-idb-fixture.json")).json();
  workbook = deserializeWorkbook(initial);
  if (mode !== "object") {
    const request = indexedDB.open("f06-prototype", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("saved");
    ownDb = await use(request);
  }
}
function usage() {
  return performance.memory?.usedJSHeapSize ?? 0;
}
function begin() {
  globalThis.gc?.();
  const baseline = usage();
  const points = {};
  let peak = baseline;
  mark = (phase) => {
    const used = usage();
    peak = Math.max(used, peak);
    points[phase] = Math.max(points[phase] ?? 0, used);
  };
  return () => {
    mark = undefined;
    return {
      baselineBytes: baseline,
      peakSampledBytes: peak,
      peakDeltaBytes: Math.max(0, peak - baseline),
      lastBytes: usage(),
      sampled: points,
    };
  };
}
async function localUsage() {
  try {
    const info = await navigator.storage.estimate();
    return {
      usage: info.usage ?? null,
      idb: info.usageDetails?.indexedDB ?? null,
      quota: info.quota ?? null,
    };
  } catch {
    return undefined;
  }
}
async function ageCurrentHistory() {
  const db = await use(indexedDB.open("sheetcraft-workbook", 1));
  try {
    const tx = db.transaction("workbooks", "readwrite");
    const completion = finished(tx);
    const store = tx.objectStore("workbooks");
    const meta = await use(store.get("current:meta"));
    await use(store.put({ ...meta, historyCheckedAt: Date.now() }, "current:meta"));
    await completion;
  } finally {
    db.close();
  }
}
function put(store, value, key) {
  const started = performance.now();
  try {
    return store.put(value, key);
  } finally {
    if (stats) {
      stats.putSyncMs += performance.now() - started;
      stats.putCalls++;
    }
    mark?.("afterPut");
  }
}
async function writePrototype(snapshot, expected, incremental, abort = false) {
  const tx = ownDb.transaction("saved", "readwrite");
  const completion = finished(tx);
  const store = tx.objectStore("saved");
  try {
    let old = await use(store.get("manifest"));
    if (old?.revision !== expected) throw new DOMException("revision", "InvalidStateError");
    const revision = (expected ?? 0) + 1;
    let written = 0;
    let recordBytes;
    if (mode === "string") {
      const start = performance.now();
      const text = JSON.stringify(snapshot);
      stats.encodeMs += performance.now() - start;
      mark?.("encoded");
      written = recordBytes = text.length;
      await use(put(store, text, "snapshot"));
      await use(put(store, { revision }, "manifest"));
    } else {
      const sheet = snapshot.sheets[0];
      const cells = sheet.cells;
      const head = { ...snapshot, sheets: [{ ...sheet, cells: [] }] };
      if (incremental) {
        check(
          JSON.stringify(old.head) === JSON.stringify(head),
          "Unexpected metadata mutation in single-block comparison",
        );
      }
      const blocks = incremental ? [...old.blocks] : [];
      const previous = [];
      const count = incremental ? 1 : Math.ceil(cells.length / CHUNK_CELLS);
      for (let index = 0; index < count; index++) {
        const key = "chunk:" + revision + ":" + index;
        const start = performance.now();
        const text = JSON.stringify(cells.slice(index * CHUNK_CELLS, (index + 1) * CHUNK_CELLS));
        stats.encodeMs += performance.now() - start;
        mark?.("encoded");
        const firstRow = cells[index * CHUNK_CELLS].address.row;
        const lastRow = cells[Math.min(cells.length, (index + 1) * CHUNK_CELLS) - 1].address.row;
        if (incremental) {
          check(
            blocks[0].firstRow === firstRow && blocks[0].lastRow === lastRow,
            "Chunk range drifted",
          );
          previous.push(blocks[index].key);
        }
        blocks[index] = { key, firstRow, lastRow, bytes: text.length };
        written += text.length;
        await use(put(store, text, key));
      }
      const manifest = { revision, head, blocks };
      const manifestBytes = JSON.stringify(manifest).length;
      recordBytes = manifestBytes + blocks.reduce((total, block) => total + block.bytes, 0);
      written += manifestBytes;
      await use(put(store, manifest, "manifest"));
      for (const key of previous) await use(store.delete(key));
    }
    if (abort) {
      abortInjected = true;
      tx.abort();
    }
    await completion;
    return { revision, written, recordBytes };
  } catch (cause) {
    try {
      tx.abort();
    } catch {}
    await completion.catch(() => {});
    throw cause;
  }
}
async function write(snapshot, expected, incremental, abort = false) {
  if (mode !== "object") return writePrototype(snapshot, expected, incremental, abort);
  const original = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function (value, key) {
    const start = performance.now();
    try {
      const result = original.call(this, value, key);
      if (abort && key === "current" && this.name === "workbooks") {
        abortInjected = true;
        this.transaction.abort();
      }
      return result;
    } finally {
      stats.putSyncMs += performance.now() - start;
      stats.putCalls++;
      mark?.("afterPut");
    }
  };
  try {
    const receipt = await raw.save(snapshot, expected);
    return { revision: receipt.revision };
  } finally {
    IDBObjectStore.prototype.put = original;
  }
}
async function save(value, incremental) {
  const complete = begin();
  stats = { encodeMs: 0, putSyncMs: 0, putCalls: 0 };
  if (incremental) setCellValue(getActiveSheet(workbook), { row: 0, column: 0 }, value);
  const start = performance.now();
  const snapshot = serializeWorkbook(workbook);
  const serialized = performance.now();
  mark("serialized");
  const receipt = await write(snapshot, effectiveRevision, incremental);
  mark("committed");
  const done = performance.now();
  effectiveRevision = receipt.revision;
  return {
    revision: receipt.revision,
    serializeMs: serialized - start,
    storeMs: done - serialized,
    totalMs: done - start,
    ...stats,
    writtenBytes: receipt.written,
    livePayloadBytes: receipt.recordBytes,
    heap: complete(),
  };
}
async function read() {
  if (mode === "object") {
    const current = await raw.load();
    mark("read");
    return current;
  }
  const tx = ownDb.transaction("saved", "readonly");
  const completion = finished(tx);
  const store = tx.objectStore("saved");
  const manifest = await use(store.get("manifest"));
  check(manifest, "Missing manifest");
  if (mode === "string") {
    const text = await use(store.get("snapshot"));
    mark("readString");
    const snapshot = JSON.parse(text);
    mark("parsed");
    await completion;
    return { revision: manifest.revision, snapshot };
  }
  const snapshot = manifest.head;
  for (const part of manifest.blocks) {
    const text = await use(store.get(part.key));
    check(text.length === part.bytes, "Missing or truncated stored chunk");
    mark("readChunk");
    const cells = JSON.parse(text);
    check(
      cells[0].address.row === part.firstRow && cells.at(-1).address.row === part.lastRow,
      "Recovered the wrong chunk",
    );
    snapshot.sheets[0].cells.push(...cells);
    mark("parsedChunk");
  }
  await completion;
  return { revision: manifest.revision, snapshot };
}
function verify(value) {
  const sheet = getActiveSheet(workbook);
  const cells = sheet.cells.size;
  let total = 0;
  for (let row = 0; row < 100_000; row++) {
    const quantity = 1 + (row % 20);
    const price = 10 + ((17 * row) % 97);
    const discount = row % 5;
    const amount = quantity * price;
    const expected = [
      row === 0 ? value : quantity,
      "Item " + (row + 1),
      price,
      discount,
      "Region " + (row % 8),
      row + 1,
      amount,
      amount - discount,
    ];
    for (let column = 0; column < expected.length; column++) {
      if (getCellValue(sheet, { row, column }) !== expected[column])
        throw new Error(`Incorrect cell at row ${row + 1}, column ${column + 1}`);
    }
    total += amount - discount;
  }
  const aFirst = getCellValue(sheet, { row: 0, column: 0 });
  const hLast = getCellValue(sheet, { row: 99999, column: 7 });
  check(
    cells === 800000 && total === 60702896 && aFirst === value && hLast === 1356,
    "Bad restoration",
  );
  return { cells, total, aFirst, hLast };
}
async function restore(value) {
  workbook = undefined;
  const complete = begin();
  const start = performance.now();
  const record = await read();
  const fetched = performance.now();
  check(record.revision === effectiveRevision, "Unexpected current revision");
  workbook = deserializeWorkbook(record.snapshot);
  const done = performance.now();
  mark("deserialized");
  const result = {
    readMs: fetched - start,
    deserializeMs: done - fetched,
    totalMs: done - start,
    heap: complete(),
  };
  return { ...result, checks: verify(value) };
}
async function run() {
  await setup();
  const usageBefore = await localUsage();
  const full = await save(1, false);
  if (mode === "object") await ageCurrentHistory();
  const updates = [];
  for (const value of [10, 11, 12]) updates.push(await save(value, true));
  await new Promise((resolve) => setTimeout(resolve, 120));
  const usageAfter = await localUsage();
  let aborted = false,
    stale = false;
  setCellValue(getActiveSheet(workbook), { row: 0, column: 0 }, 99);
  stats = { encodeMs: 0, putSyncMs: 0, putCalls: 0 };
  const snapshot = serializeWorkbook(workbook);
  // Both failures happen after a valid committed revision and before readback.
  try {
    await write(snapshot, effectiveRevision, true, true);
  } catch {
    aborted = abortInjected;
  }
  try {
    await write(snapshot, effectiveRevision - 1, true);
  } catch (cause) {
    stale = mode === "object" ? cause.code === "conflict" : cause.name === "InvalidStateError";
  }
  check(aborted && stale, "Expected rollback and optimistic revision failures");
  return {
    full,
    updates,
    usageBefore,
    usageAfter,
    atomicity: { aborted, stale, committedRevision: effectiveRevision },
  };
}
window.runCapacityPhase = run;
window.restoreCapacityPhase = () => restore(12);
