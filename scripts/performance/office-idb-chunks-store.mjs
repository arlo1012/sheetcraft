const ROWS_PER_BLOCK = 2000;
const COLUMNS_PER_BLOCK = 8;
const HISTORY_LIMIT = 5;
const CHECKPOINT_INTERVAL_MS = 5 * 60_000;

export function requireProbe(condition, message) {
  if (!condition) throw new Error(message);
}

export function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export function transactionResult(transaction) {
  const completion = new Promise((resolve, reject) => {
    transaction.oncomplete = resolve;
    transaction.onabort = () =>
      reject(transaction.error ?? new DOMException("Transaction aborted", "AbortError"));
    transaction.onerror = (event) => reject(event.target.error ?? transaction.error);
  });
  void completion.catch(() => {});
  return completion;
}

function blockKey(sheetId, row, column) {
  return JSON.stringify([
    sheetId,
    Math.floor(row / ROWS_PER_BLOCK),
    Math.floor(column / COLUMNS_PER_BLOCK),
  ]);
}

function locateBlock(snapshot, { sheetId, address }) {
  const sheet = snapshot.sheets.find((candidate) => candidate.id === sheetId);
  const rowStart = Math.floor(address.row / ROWS_PER_BLOCK) * ROWS_PER_BLOCK;
  const columnStart = Math.floor(address.column / COLUMNS_PER_BLOCK) * COLUMNS_PER_BLOCK;
  const { cells } = sheet;
  let start = 0;
  let end = cells.length;
  while (start < end) {
    const middle = Math.floor((start + end) / 2);
    if (cells[middle].address.row < rowStart) start = middle + 1;
    else end = middle;
  }
  const selected = [];
  for (let index = start; index < cells.length; index++) {
    const cell = cells[index];
    if (cell.address.row >= rowStart + ROWS_PER_BLOCK) break;
    if (cell.address.column >= columnStart && cell.address.column < columnStart + COLUMNS_PER_BLOCK)
      selected.push(cell);
  }
  return new Map([[blockKey(sheetId, address.row, address.column), selected]]);
}

function partition(snapshot) {
  const blocks = new Map();
  for (const sheet of snapshot.sheets) {
    const columns = new Map();
    let rowBand = -1;
    for (const cell of sheet.cells) {
      const row = Math.floor(cell.address.row / ROWS_PER_BLOCK);
      if (row !== rowBand) {
        columns.clear();
        rowBand = row;
      }
      const column = Math.floor(cell.address.column / COLUMNS_PER_BLOCK);
      let block = columns.get(column);
      if (!block) {
        block = [];
        columns.set(column, block);
        blocks.set(JSON.stringify([sheet.id, row, column]), block);
      }
      block.push(cell);
    }
  }
  return blocks;
}

function payloadBytes(text) {
  return /[^ -~]/u.test(text) ? new TextEncoder().encode(text).byteLength : text.length;
}

function put(store, value, key, finish, stats) {
  const started = performance.now();
  try {
    return store.put(value, key);
  } finally {
    stats.putSyncMs += performance.now() - started;
    stats.putCalls++;
    finish("queuedPut");
  }
}

function records(manifest) {
  return manifest?.blocks.map(([, block]) => block.key) ?? [];
}

export async function openPrototype(mode) {
  const request = indexedDB.open(`sheetcraft-idb-chunks-probe-${mode}`, 1);
  request.onupgradeneeded = () => request.result.createObjectStore("saved");
  const database = await requestResult(request);

  async function transact(mode, operation) {
    const transaction = database.transaction("saved", mode);
    const completion = transactionResult(transaction);
    const store = transaction.objectStore("saved");
    try {
      const result = await operation(store);
      await completion;
      return result;
    } catch (cause) {
      try {
        transaction.abort();
      } catch {
        // A failing request may have already aborted the transaction.
      }
      await completion.catch(() => {});
      throw cause;
    }
  }

  return {
    async save(snapshot, expectedRevision, hint, stats, mark, prepareCommit) {
      const started = performance.now();
      const chunks = mode === "chunks";
      const selected = chunks && (hint ? locateBlock(snapshot, hint) : partition(snapshot));
      stats.locateMs = performance.now() - started;
      stats.strategy = !chunks ? "whole" : hint ? "address" : "all";
      mark("located");
      const headStarted = performance.now();
      const head = chunks
        ? { ...snapshot, sheets: snapshot.sheets.map((sheet) => ({ ...sheet, cells: [] })) }
        : null;
      stats.headMs = performance.now() - headStarted;
      const transactionStarted = performance.now();
      const result = await transact("readwrite", async (store) => {
        const old = await requestResult(store.get("current"));
        if (old?.revision !== expectedRevision)
          throw new DOMException("Revision conflict", "InvalidStateError");
        const revision = (expectedRevision ?? 0) + 1;
        const savedAt = Date.now();
        let historyCheckedAt = old?.historyCheckedAt;
        const due =
          old &&
          (historyCheckedAt === undefined ||
            savedAt < historyCheckedAt ||
            savedAt - historyCheckedAt >= CHECKPOINT_INTERVAL_MS);
        const checkpointStart = performance.now();
        const history = (await requestResult(store.get("history"))) ?? [];
        const retained = due ? [old, ...history].slice(0, HISTORY_LIMIT) : history;
        if (due) {
          historyCheckedAt = savedAt;
          await requestResult(put(store, retained, "history", mark, stats));
          stats.checkpointMs = performance.now() - checkpointStart;
        }

        const blocks = new Map(hint && chunks ? old.blocks : []);
        const inputs = chunks ? selected : [["snapshot", snapshot]];
        for (const [coordinate, value] of inputs) {
          if (chunks && !value.length) {
            blocks.delete(coordinate);
            continue;
          }
          const encodedAt = performance.now();
          const text = JSON.stringify(value);
          const bytes = payloadBytes(text);
          stats.encodeMs += performance.now() - encodedAt;
          mark("encoded");
          const key = [revision, coordinate];
          blocks.set(coordinate, { key, bytes });
          stats.writtenBlocks++;
          stats.writtenBytes += bytes;
          await requestResult(put(store, text, key, mark, stats));
        }
        const manifest = { revision, savedAt, historyCheckedAt, head, blocks: [...blocks] };
        const manifestBytes = payloadBytes(JSON.stringify(manifest));
        stats.writtenBytes += manifestBytes;
        await requestResult(put(store, manifest, "current", mark, stats));

        // A block can be referenced by both the current workbook and multiple checkpoints.
        const inUse = new Set(
          [manifest, ...retained].flatMap(records).map((key) => JSON.stringify(key)),
        );
        const evicted = due ? history[HISTORY_LIMIT - 1] : undefined;
        for (const key of [old, evicted].flatMap(records)) {
          const id = JSON.stringify(key);
          if (inUse.has(id)) continue;
          await requestResult(store.delete(key));
          stats.deletedBlocks++;
          inUse.add(id);
        }
        prepareCommit(store, "current");
        stats.livePayloadBytes =
          manifestBytes + [...blocks.values()].reduce((sum, block) => sum + block.bytes, 0);
        stats.liveBlocks = blocks.size;
        return { revision, savedAt };
      });
      stats.transactionMs = performance.now() - transactionStarted;
      return result;
    },

    ageHistory: (age) =>
      transact("readwrite", async (store) => {
        const current = await requestResult(store.get("current"));
        await requestResult(
          store.put({ ...current, historyCheckedAt: Date.now() - age }, "current"),
        );
      }),

    async read(mark, historyRevision) {
      return transact("readonly", async (store) => {
        const manifest =
          historyRevision === undefined
            ? await requestResult(store.get("current"))
            : (await requestResult(store.get("history"))).find(
                (entry) => entry.revision === historyRevision,
              );
        if (!manifest) return undefined;
        const { revision, savedAt, head, blocks } = manifest;
        const sheets = new Map(head?.sheets.map((sheet) => [sheet.id, sheet.cells]));
        const seen = new Set();
        let snapshot = head;
        for (const [coordinate, { key, bytes }] of blocks) {
          requireProbe(!seen.has(coordinate) && key[1] === coordinate, "Invalid block identity");
          seen.add(coordinate);
          const text = await requestResult(store.get(key));
          requireProbe(
            typeof text === "string" && payloadBytes(text) === bytes,
            "Missing or truncated block",
          );
          mark("readBlock");
          const value = JSON.parse(text);
          if (mode === "chunks") {
            const [sheetId, rowBand, columnBand] = JSON.parse(coordinate);
            const cells = sheets.get(sheetId);
            requireProbe(cells && Array.isArray(value) && value.length > 0, "Invalid cell block");
            for (const cell of value) {
              requireProbe(
                Math.floor(cell.address.row / ROWS_PER_BLOCK) === rowBand &&
                  Math.floor(cell.address.column / COLUMNS_PER_BLOCK) === columnBand,
                "Cell outside its block",
              );
              cells.push(cell);
            }
          } else snapshot = value;
          mark("parsedBlock");
        }
        for (const cells of sheets.values()) {
          cells.sort(
            (left, right) =>
              left.address.row - right.address.row || left.address.column - right.address.column,
          );
        }
        return { revision, savedAt, snapshot };
      });
    },

    async inventory() {
      return transact("readonly", async (store) => {
        const current = await requestResult(store.get("current"));
        const history = (await requestResult(store.get("history"))) ?? [];
        const keys = (await requestResult(store.getAllKeys())).filter(Array.isArray);
        const reachable = new Set(
          [current, ...history].flatMap(records).map((key) => JSON.stringify(key)),
        );
        requireProbe(
          keys.length === reachable.size && keys.every((key) => reachable.has(JSON.stringify(key))),
          "Unreferenced or missing block",
        );
        return { blocks: keys.length, history: history.map((entry) => entry.revision) };
      });
    },
  };
}
