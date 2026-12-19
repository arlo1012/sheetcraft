// Run after building Core and the workspace packages. The fixture runs in a separate Chromium profile.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { cpus, tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { createServer } from "vite";
import { createOfficeFixture } from "./office-fixture.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const args = parseArgs({
  options: {
    workload: { type: "string", default: "ledger" },
    rows: { type: "string", default: "100000" },
    rounds: { type: "string", default: "5" },
    "core-dir": { type: "string" },
    report: { type: "string" },
  },
}).values;
const rows = Number(args.rows);
const rounds = Number(args.rounds);
assert.ok(
  ["ledger", "formula"].includes(args.workload) &&
    Number.isInteger(rows) &&
    rows >= 2 &&
    rows <= 100000,
);
assert.ok(Number.isInteger(rounds) && rounds >= 2 && rounds <= 10);
const coreDir = resolve(args["core-dir"] ?? join(root, "packages/core/dist"));
const fixture = createOfficeFixture(args.workload, rows);
const browserPath = [
  process.env.SHEETCRAFT_BROWSER_PATH,
  ...[process.env.ProgramFiles, process.env["ProgramFiles(x86)"], process.env.LOCALAPPDATA]
    .filter(Boolean)
    .flatMap((base) => [
      join(base, "Google/Chrome/Application/chrome.exe"),
      join(base, "Microsoft/Edge/Application/msedge.exe"),
    ]),
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
].find((candidate) => candidate && existsSync(candidate));
assert.ok(browserPath, "Set SHEETCRAFT_BROWSER_PATH to an installed Chromium browser.");

const instrument = `
export * from '@sheetcraft/core/serialization';
import { serializeWorkbook as serialize } from '@sheetcraft/core/serialization';
export function serializeWorkbook(workbook) {
  const start = performance.now();
  try { return serialize(workbook); }
  finally {
    if (window.storageSample) window.storageSample.serialize.push({ start, ms: performance.now() - start });
  }
}
`;
const page = `
import { effectScope, ref } from 'vue';
import { getActiveSheet, getCellValue, setCellValue } from '@sheetcraft/core/workbook';
import { useWorkbookPersistence } from '/src/modules/workbook-persistence/useWorkbookPersistence.ts';
import { createIndexedDbWorkbookStore } from '/src/modules/workbook-persistence/indexedDbWorkbookStore.ts';
const raw = createIndexedDbWorkbookStore();
let expectedRevision;
const address = { row: 0, column: 0 };
const initial = await (await fetch('/storage-fixture.json')).json();
await raw.save(initial, undefined);
// Beginning with a verified checkpoint isolates normal saves. Force the same threshold once at the end.
async function setHistoryAge(age) {
  const open = indexedDB.open('sheetcraft-workbook', 1);
  const db = await new Promise((resolve, reject) => {
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  const tx = db.transaction('workbooks', 'readwrite');
  const store = tx.objectStore('workbooks');
  const read = store.get('current:meta');
  read.onsuccess = () => store.put({ ...read.result, historyCheckedAt: Date.now() - age }, 'current:meta');
  await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onabort = () => reject(tx.error); });
  db.close();
}
const originalPut = IDBObjectStore.prototype.put;
const originalAdd = IDBObjectStore.prototype.add;
function observeWrite(write, value, key) {
  const start = performance.now();
  try { return write.call(this, value, key); }
  finally {
    if (window.storageSample) window.storageSample.put.push({ key: String(key).split(':').slice(0, 2).join(':'), ms: performance.now() - start });
  }
}
IDBObjectStore.prototype.put = function (value, key) { return observeWrite.call(this, originalPut, value, key); };
IDBObjectStore.prototype.add = function (value, key) { return observeWrite.call(this, originalAdd, value, key); };
const revision = ref(0);
let workbook;
let finishSave;
const wrapped = {
  ...raw,
  async save(...args) {
    const sample = window.storageSample;
    const start = performance.now();
    try {
      const receipt = await raw.save(...args);
      if (sample) { sample.storeStart = start; sample.commit = performance.now(); }
      expectedRevision = receipt.revision;
      return receipt;
    } finally {
      queueMicrotask(() => finishSave?.());
    }
  },
};
const scope = effectScope();
const persistence = scope.run(() => useWorkbookPersistence({
  store: wrapped, getWorkbook: () => workbook, getRevision: () => revision.value,
  replaceWorkbook: (next) => { workbook = next; },
}));
await persistence.ready;
if (!workbook || persistence.error.value) throw Error('Fixture did not open.');
window.runStorageSample = async (value, checkpoint) => {
  await setHistoryAge(checkpoint ? 360000 : 0);
  window.gc?.();
  const sample = { serialize: [], put: [], start: performance.now(), checkpoint };
  window.storageSample = sample;
  const saved = new Promise(resolve => { finishSave = resolve; });
  setCellValue(getActiveSheet(workbook), address, value);
  revision.value += 1;
  await saved;
  if (sample.commit === undefined) throw Error('Save transaction failed.');
  if (getCellValue(getActiveSheet(workbook), address) !== value) throw Error('Edited value was lost.');
  window.storageSample = undefined;
  const first = sample.serialize[0];
  return {
    checkpoint,
    debounceAndQueueMs: first.start - sample.start,
    serializeCount: sample.serialize.length,
    serializationMs: sample.serialize.reduce((sum, {ms}) => sum + ms, 0),
    storeMs: sample.commit - sample.storeStart,
    synchronousWrites: sample.put,
    totalMs: sample.commit - sample.start,
    revision: expectedRevision,
  };
};
window.readSavedValue = async () => (await raw.load()).snapshot.sheets[0].cells[0].content.value;
`;

const vite = await createServer({
  configFile: false,
  root: join(root, "apps/web"),
  server: { host: "127.0.0.1", port: 0, watch: null, fs: { allow: [root, coreDir] } },
  resolve: {
    alias: [
      { find: "@sheetcraft/core/serialization", replacement: join(coreDir, "serialization.js") },
      { find: "@sheetcraft/core/workbook", replacement: join(coreDir, "workbook.js") },
    ],
  },
  plugins: [
    {
      name: "office-storage-probe",
      enforce: "pre",
      configureServer(server) {
        server.middlewares.use((request, response, next) => {
          if (request.url === "/storage-fixture.json") {
            response.setHeader("content-type", "application/json");
            response.end(fixture.json);
          } else if (request.url === "/__office-storage") {
            response.setHeader("content-type", "text/html");
            response.end('<script type="module" src="/__office-storage-module.js"></script>');
          } else next();
        });
      },
      resolveId(id) {
        if (id === "/__office-storage-module.js" || id === "office-storage:instrument")
          return "\0" + id;
      },
      load(id) {
        if (id === "\0/__office-storage-module.js") return page;
        if (id === "\0office-storage:instrument") return instrument;
      },
      transform(code, id) {
        if (id.endsWith("/workbook-persistence/useWorkbookPersistence.ts")) {
          return code.replace(
            'from "@sheetcraft/core/serialization"',
            'from "office-storage:instrument"',
          );
        }
      },
    },
  ],
});
await vite.listen();
const appUrl = "http://127.0.0.1:" + vite.httpServer.address().port + "/__office-storage";
const profileRoot = realpathSync(tmpdir());
const profilePrefix = "sheetcraft-office-storage-";
const profile = mkdtempSync(join(profileRoot, profilePrefix));
const chrome = spawn(
  browserPath,
  [
    "--headless=new",
    "--no-first-run",
    "--disable-gpu",
    "--disable-background-networking",
    "--remote-debugging-port=0",
    "--user-data-dir=" + profile,
    "--js-flags=--expose-gc",
    "about:blank",
  ],
  { windowsHide: true, stdio: "ignore" },
);

try {
  const portFile = join(profile, "DevToolsActivePort");
  for (let attempt = 0; !existsSync(portFile) && attempt < 150; attempt++) await delay(100);
  const port = readFileSync(portFile, "utf8").split(/\r?\n/u)[0];
  const endpoint = `http://127.0.0.1:${port}`;
  const version = await (await fetch(endpoint + "/json/version")).json();
  const tab = await (await fetch(endpoint + "/json/new?" + appUrl, { method: "PUT" })).json();
  const socket = new WebSocket(tab.webSocketDebuggerUrl);
  await once(socket, "open", { signal: AbortSignal.timeout(5000) });
  let id = 0;
  const pending = new Map();
  socket.onmessage = ({ data }) => {
    const reply = JSON.parse(data);
    pending.get(reply.id)?.resolve(reply);
  };
  async function evaluate(expression) {
    const messageId = ++id;
    const result = Promise.withResolvers();
    const timeout = setTimeout(
      () => result.reject(new Error("Browser benchmark timed out.")),
      45_000,
    );
    pending.set(messageId, result);
    socket.send(
      JSON.stringify({
        id: messageId,
        method: "Runtime.evaluate",
        params: { expression, awaitPromise: true, returnByValue: true },
      }),
    );
    try {
      const reply = await result.promise;
      if (reply.error || reply.result.exceptionDetails)
        throw new Error(
          reply.error?.message ??
            reply.result.exceptionDetails.exception?.description ??
            reply.result.exceptionDetails.text,
        );
      return reply.result.result.value;
    } finally {
      clearTimeout(timeout);
      pending.delete(messageId);
    }
  }
  try {
    for (let attempt = 0; !(await evaluate("Boolean(window.runStorageSample)")); attempt++) {
      if (attempt > 200) throw new Error("Storage probe did not initialize.");
      await delay(100);
    }
    // Warm the save path once. One additional sample forces a full old-workbook history checkpoint.
    await evaluate("window.runStorageSample(200, false)");
    const samples = [];
    for (let index = 0; index <= rounds; index++) {
      const value = 300 + index;
      const sample = await evaluate(`window.runStorageSample(${value}, ${index === rounds})`);
      assert.equal(sample.serializeCount, 1);
      assert.equal(await evaluate("window.readSavedValue()"), value);
      samples.push(sample);
    }
    const report = {
      fixture: fixture.description,
      coreDir,
      cpu: cpus()[0]?.model,
      browser: version.Browser,
      node: process.version,
      samples,
    };
    if (args.report) writeFileSync(args.report, JSON.stringify(report, null, 2) + "\n");
    console.log(JSON.stringify(report, null, 2));
  } finally {
    socket.close();
  }
} finally {
  if (chrome.exitCode === null && chrome.signalCode === null) {
    const exited = once(chrome, "exit");
    chrome.kill();
    await exited;
  }
  await vite.close();
  const disposable = realpathSync(profile);
  assert.equal(dirname(disposable), profileRoot);
  assert.ok(basename(disposable).startsWith(profilePrefix));
  await rm(disposable, { recursive: true, maxRetries: 5, retryDelay: 100 });
}
