import {
  applyWorkbookCommandDetailed,
  createAddSheetCommand,
  createBatchSetCellContentsCommand,
  createDeleteSheetCommand,
  createInsertSheetAxisCommand,
  createSetCellContentCommand,
} from "@sheetcraft/core/commands";
import { createWorkbookCalculationSession } from "@sheetcraft/core/formula";
import {
  CURRENT_SNAPSHOT_VERSION,
  deserializeWorkbook,
  serializeWorkbook,
} from "@sheetcraft/core/serialization";
import { getCell, getCellValue, normalizeCellContent } from "@sheetcraft/core/workbook";
import { createIndexedDbWorkbookStore } from "/src/modules/workbook-persistence/indexedDbWorkbookStore.ts";
import {
  openPrototype,
  requestResult,
  requireProbe as check,
  transactionResult,
} from "./office-idb-chunks-store.mjs";

const mode = new URL(location.href).searchParams.get("mode");
check(["object", "string", "chunks", "partial"].includes(mode), "Unknown storage probe mode");
const raw = mode === "object" ? createIndexedDbWorkbookStore() : undefined;
const prototype = raw ? undefined : await openPrototype(mode);
const noop = () => {};
let workbook;
let revision;
let draftGeneration = 0;
let draftMatchesCommitted = false;
let pendingHint;

const address = (row = 0, column = 0) => ({ row, column });
const literal = (value) => ({ kind: "literal", value });
const change = (sheetId, row, column, content) => ({
  sheetId,
  address: address(row, column),
  content,
});

function apply(command) {
  draftGeneration++;
  draftMatchesCommitted = false;
  pendingHint = undefined;
  const applied = applyWorkbookCommandDetailed(workbook, command);
  check(applied, `Expected a change from ${command.type}`);
  return applied.mutation;
}

function plainInteger(cell) {
  return (
    cell?.content?.kind === "literal" &&
    Object.keys(cell).length === 1 &&
    Number.isSafeInteger(cell.content.value) &&
    !Object.is(cell.content.value, -0)
  );
}

function edit(value, sheetId = "data", target = address()) {
  const sheet = workbook.sheets.get(sheetId);
  const fromCommitted = draftMatchesCommitted;
  const previous = getCell(sheet, target);
  const mutation = apply(createSetCellContentCommand(sheetId, target, literal(value)));
  const next = getCell(sheet, target);
  const cells = mutation.changedContentCells;
  // A proof for these fixture commands only. Table and merge edits can affect
  // other cells or metadata even when their command lists just one address.
  if (
    fromCommitted &&
    !sheet.tables?.length &&
    !sheet.mergedCells.length &&
    plainInteger(previous) &&
    plainInteger(next) &&
    mutation.layoutStable &&
    mutation.calculationInvalidation === "cells" &&
    cells?.length === 1 &&
    cells[0].sheetId === sheetId &&
    cells[0].address.row === target.row &&
    cells[0].address.column === target.column
  ) {
    pendingHint = {
      sheetId,
      address: target,
      before: normalizeCellContent(previous.content),
      after: normalizeCellContent(next.content),
    };
  }
  return pendingHint;
}

async function withLegacyDatabase(operation) {
  const request = indexedDB.open("sheetcraft-workbook", 1);
  request.onupgradeneeded = () => request.result.createObjectStore("workbooks");
  const database = await requestResult(request);
  try {
    const tx = database.transaction("workbooks", "readwrite");
    const completion = transactionResult(tx);
    const result = await operation(tx.objectStore("workbooks"));
    await completion;
    return result;
  } finally {
    database.close();
  }
}

function sampleHeap() {
  globalThis.gc?.();
  const usage = () => performance.memory?.usedJSHeapSize ?? 0;
  const baselineBytes = usage();
  const sampled = {};
  return {
    mark(phase) {
      sampled[phase] = Math.max(sampled[phase] ?? 0, usage());
    },
    result() {
      const peakSampledBytes = Math.max(baselineBytes, ...Object.values(sampled));
      return {
        baselineBytes,
        peakSampledBytes,
        peakDeltaBytes: peakSampledBytes - baselineBytes,
        lastBytes: usage(),
        sampled,
      };
    },
  };
}

async function localUsage() {
  const info = await navigator.storage.estimate();
  return {
    usage: info.usage ?? null,
    idb: info.usageDetails?.indexedDB ?? null,
    quota: info.quota ?? null,
  };
}

async function write(snapshot, hint, fault, mark, stats) {
  let intercepted = false;
  function prepareCommit(store, key) {
    if (fault === "cancel") {
      intercepted = true;
      store.transaction.abort();
    } else if (fault === "close") {
      // Keep a request outstanding so the transaction cannot complete before the
      // controller closes this page. The handler stops with the page.
      const pending = () => {
        store.get(key).onsuccess = pending;
      };
      pending();
      window.storageProbe.waitingForClose = true;
    }
  }

  try {
    if (prototype)
      return await prototype.save(snapshot, revision, hint, stats, mark, prepareCommit);
    stats.strategy = "whole";
    const originalGet = IDBObjectStore.prototype.get;
    const originalPut = IDBObjectStore.prototype.put;
    const originalAdd = IDBObjectStore.prototype.add;
    let checkpointStart;
    function observeWrite(original, store, value, key) {
      const started = performance.now();
      try {
        const result = original.call(store, value, key);
        if (key === "current:meta" && store.name === "workbooks") prepareCommit(store, key);
        return result;
      } finally {
        stats.putSyncMs += performance.now() - started;
        stats.putCalls++;
        if (original === originalAdd) stats.checkpointPutSyncMs += performance.now() - started;
        if (key === "history:index" && checkpointStart !== undefined)
          stats.checkpointMs = performance.now() - checkpointStart;
        mark("queuedPut");
      }
    }
    IDBObjectStore.prototype.put = function (value, key) {
      return observeWrite(originalPut, this, value, key);
    };
    IDBObjectStore.prototype.add = function (value, key) {
      return observeWrite(originalAdd, this, value, key);
    };
    IDBObjectStore.prototype.get = function (key) {
      if (key === "current" && this.name === "workbooks") checkpointStart = performance.now();
      return originalGet.call(this, key);
    };
    const transactionStarted = performance.now();
    try {
      return await raw.save(snapshot, revision);
    } finally {
      IDBObjectStore.prototype.put = originalPut;
      IDBObjectStore.prototype.add = originalAdd;
      IDBObjectStore.prototype.get = originalGet;
      stats.transactionMs = performance.now() - transactionStarted;
    }
  } catch (error) {
    if (intercepted) throw new DOMException("Cancelled before commit", "AbortError");
    throw error;
  }
}

async function digest(snapshot) {
  const text = new TextEncoder().encode(JSON.stringify(snapshot));
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", text));
  return {
    bytes: text.byteLength,
    digest: Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(""),
  };
}

async function save({ hint, fault, compare = false } = {}) {
  const generation = draftGeneration;
  const provenHint = hint === pendingHint ? hint : undefined;
  pendingHint = undefined;
  draftMatchesCommitted = false;
  const partial = mode === "partial" && provenHint !== undefined;
  const heap = sampleHeap();
  const stats = {
    locateMs: 0,
    encodeMs: 0,
    putSyncMs: 0,
    putCalls: 0,
    checkpointPutSyncMs: 0,
    ...(prototype && { writtenBlocks: 0, writtenBytes: 0, deletedBlocks: 0 }),
  };
  const start = performance.now();
  const snapshot = partial ? undefined : serializeWorkbook(workbook);
  const serialized = performance.now();
  if (!partial) heap.mark("serialized");
  const receipt = await write(snapshot, provenHint, fault, heap.mark, stats);
  const done = performance.now();
  heap.mark("committed");
  revision = receipt.revision;
  draftMatchesCommitted = draftGeneration === generation;
  const sample = {
    revision,
    serializeMs: partial ? 0 : serialized - start,
    storeMs: done - serialized,
    totalMs: done - start,
    ...stats,
    heap: heap.result(),
  };
  if (compare) {
    const canonical = snapshot ?? serializeWorkbook(workbook);
    const current = await read();
    check(
      current.revision === revision &&
        JSON.stringify(current.snapshot) === JSON.stringify(canonical),
      "Stored workbook differs from the canonical snapshot",
    );
    sample.snapshot = await digest(canonical);
  }
  return sample;
}

async function read(mark = noop, historyRevision) {
  if (prototype) return prototype.read(mark, historyRevision);
  if (historyRevision !== undefined) {
    const index = await raw.history.list();
    const item = index.find((entry) => entry.revision === historyRevision);
    return item && raw.history.read(item.id);
  }
  const current = await raw.load();
  mark("read");
  return current;
}

async function ageHistory(age) {
  if (prototype) return prototype.ageHistory(age);
  return withLegacyDatabase(async (store) => {
    const meta = await requestResult(store.get("current:meta"));
    await requestResult(store.put({ ...meta, historyCheckedAt: Date.now() - age }, "current:meta"));
  });
}

async function loadFixture() {
  workbook = deserializeWorkbook(await (await fetch("/office-idb-fixture.json")).json());
  draftGeneration++;
  draftMatchesCommitted = false;
  pendingHint = undefined;
}

async function loadCurrent() {
  const record = await read();
  check(record, "Missing current workbook");
  workbook = deserializeWorkbook(record.snapshot);
  revision = record.revision;
  draftGeneration++;
  draftMatchesCommitted = record.snapshot.version === CURRENT_SNAPSHOT_VERSION;
  pendingHint = undefined;
  return revision;
}

async function reopen(expected, historyRevision, large = false) {
  const heap = sampleHeap();
  const start = performance.now();
  const record = await read(heap.mark, historyRevision);
  const fetched = performance.now();
  check(
    record?.revision === (historyRevision ?? expected.revision),
    "Unexpected reopened revision",
  );
  const restored = deserializeWorkbook(record.snapshot);
  const done = performance.now();
  heap.mark("deserialized");
  const metrics = {
    readMs: fetched - start,
    deserializeMs: done - fetched,
    totalMs: done - start,
    heap: heap.result(),
  };
  const snapshot = await digest(record.snapshot);
  check(
    snapshot.digest === expected.snapshot.digest && snapshot.bytes === expected.snapshot.bytes,
    "Reopened snapshot differs",
  );
  if (!large) return { ...metrics, revision: record.revision, snapshot };

  const sheet = restored.sheets.get("data");
  const cells = sheet.cells.size;
  let total = 0;
  for (let row = 0; row < 100_000; row++) total += getCellValue(sheet, address(row, 7));
  const aFirst = getCellValue(sheet, address());
  const hLast = getCellValue(sheet, address(99_999, 7));
  check(
    cells === 800_000 && total === 60_702_896 && aFirst === 13 && hLast === 1356,
    "Incorrect ledger values",
  );
  return {
    ...metrics,
    revision: record.revision,
    snapshot,
    checks: { cells, total, aFirst, hLast },
  };
}

async function runLarge() {
  await loadFixture();
  const usageBefore = await localUsage();
  const full = await save();
  await ageHistory(0);
  const updates = [];
  for (const value of [10, 11, 12]) updates.push(await save({ hint: edit(value) }));
  const usageAfterRegular = await localUsage();
  updates.at(-1).snapshot = await digest(serializeWorkbook(workbook));
  await ageHistory(360_000);
  const checkpoint = await save({ hint: edit(13) });
  checkpoint.snapshot = await digest(serializeWorkbook(workbook));
  if (mode === "partial") {
    for (const sample of [...updates, checkpoint])
      check(
        sample.strategy === "patch" && sample.writtenBlocks === 1 && sample.serializeMs === 0,
        "Large trace unexpectedly serialized the whole workbook",
      );
  }
  await expectFailure("cancel");
  revision -= 1;
  await expectFailure("stale");
  return {
    full,
    updates,
    checkpoint,
    usageBefore,
    usageAfterRegular,
    usageAfterCheckpoint: await localUsage(),
    atomicity: { cancelled: true, stale: true },
  };
}

async function runSmall() {
  await loadFixture();
  const samples = { full: await save({ compare: true }) };
  await ageHistory(0);
  const scratch = "scratch";
  apply(createAddSheetCommand(workbook, { id: scratch, name: "Scratch" }));
  samples.addSheet = await save({ compare: true });
  apply(
    createBatchSetCellContentsCommand([
      change(scratch, 0, 8, literal("跨列块 A")),
      change(scratch, 2000, 0, literal(3)),
      change("data", 1999, 0, literal(4)),
      change("data", 2000, 8, { kind: "formula", formula: { source: "=A2000+Scratch!A2001" } }),
    ]),
  );
  samples.paste = await save({ compare: true });
  await ageHistory(360_000);
  samples.checkpoint = await save({ compare: true, hint: edit(6, scratch, address(2000)) });
  check(
    (await read(noop, samples.paste.revision))?.revision === samples.paste.revision,
    "Checkpoint missing",
  );
  apply(
    createBatchSetCellContentsCommand([
      { ...change("data", 0, 2, literal(80)), style: { bold: true } },
    ]),
  );
  samples.addStyle = await save({ compare: true });
  samples.styledCell = await save({ compare: true, hint: edit(81, "data", address(0, 2)) });
  samples.textCell = await save({ compare: true, hint: edit("文本更新", scratch, address(0, 8)) });
  edit(8);
  samples.twoCells = await save({ compare: true, hint: edit(7, scratch, address(2000)) });
  apply(createSetCellContentCommand(scratch, address(0, 8), null));
  samples.clearBlock = await save({ compare: true });
  apply(createInsertSheetAxisCommand("data", "row", 1999, 1));
  samples.insertRow = await save({ compare: true });
  const reopened = deserializeWorkbook((await read()).snapshot);
  check(
    createWorkbookCalculationSession(reopened)
      .getEvaluator("data")
      .getComputedValue(address(2001, 8)) === 11,
    "Incorrect cross-block formula after row insertion",
  );
  apply(createSetCellContentCommand("data", address(2001, 8), null));
  apply(createDeleteSheetCommand(workbook, scratch));
  samples.deleteSheet = await save({ compare: true });
  if (prototype) {
    const inventory = await prototype.inventory();
    check(inventory.history.includes(samples.paste.revision), "Missing retained checkpoint");
    if (mode === "chunks" || mode === "partial") {
      check(
        samples.checkpoint.strategy === (mode === "partial" ? "patch" : "address") &&
          samples.checkpoint.writtenBlocks === 1,
        "Incremental edit did not isolate one block",
      );
      for (const name of [
        "addStyle",
        "styledCell",
        "textCell",
        "twoCells",
        "clearBlock",
        "insertRow",
        "deleteSheet",
      ])
        check(
          samples[name].strategy === "all" && samples[name].serializeMs > 0,
          `${name} did not use a full snapshot`,
        );
      check(
        samples.clearBlock.liveBlocks === samples.checkpoint.liveBlocks - 1,
        "Cleared block remains current",
      );
      check(
        samples.deleteSheet.liveBlocks < samples.insertRow.liveBlocks,
        "Deleted sheet blocks remain current",
      );
    }
  }
  return samples;
}

async function expectFailure(fault) {
  let hint;
  if (fault === "quota") {
    // A compressible repeated string does not reliably consume disk quota.
    const decoder = new TextDecoder();
    const bytes = new Uint8Array(30_000);
    let seed = 1;
    const changes = Array.from({ length: 100 }, (_, row) => {
      for (let index = 0; index < bytes.length; index++) {
        seed ^= seed << 13;
        seed ^= seed >>> 17;
        seed ^= seed << 5;
        bytes[index] = 32 + ((seed >>> 0) % 95);
      }
      return change("data", row, 8, literal(decoder.decode(bytes)));
    });
    apply(createBatchSetCellContentsCommand(changes));
  } else hint = edit(fault === "stale" ? 98 : 97);
  try {
    await save({ hint, fault });
  } catch (error) {
    const classification =
      error.code === "quota" || error.code === "conflict" ? error.code : error.name;
    const expected = {
      quota: ["quota", "QuotaExceededError"],
      stale: ["conflict", "InvalidStateError"],
      cancel: ["AbortError"],
    };
    check(
      expected[fault].includes(classification),
      `Unexpected ${fault} failure: ${classification}: ${error.message}`,
    );
    return classification;
  }
  throw Error(`Expected ${fault} save to fail`);
}

async function legacyRoundTrip(expected) {
  check(prototype, "Use a separate profile for the legacy readback");
  const current = await read();
  await withLegacyDatabase((store) => requestResult(store.put(current, "current")));
  const copy = await createIndexedDbWorkbookStore().load();
  check(
    copy.revision === expected.revision &&
      (await digest(copy.snapshot)).digest === expected.snapshot.digest,
    "Legacy current-only envelope differs",
  );
  deserializeWorkbook(copy.snapshot);
  return copy.revision;
}

async function verifyHistoryLimit(evicted) {
  await loadCurrent();
  let sample;
  for (const value of [20, 21, 22, 23, 24, 25]) {
    await ageHistory(360_000);
    sample = await save({ compare: true, hint: edit(value) });
  }
  const inventory = prototype
    ? await prototype.inventory()
    : { history: (await raw.history.list()).map((entry) => entry.revision) };
  check(
    inventory.history.length === 5 && !(await read(noop, evicted)),
    "Old history did not expire",
  );
  return { revision: sample.revision, inventory };
}

window.storageProbe = {
  runLarge,
  runSmall,
  async seedQuota() {
    await loadFixture();
    const initial = await save({ compare: true });
    await ageHistory(360_000);
    const committed = await save({ compare: true, hint: edit(11) });
    return { initial, committed };
  },
  reopen,
  loadCurrent,
  saveEdit: (value, fault) => save({ hint: edit(value), fault, compare: !fault }),
  expectFailure,
  legacyRoundTrip,
  verifyHistoryLimit,
  inventory: () => prototype?.inventory(),
};
