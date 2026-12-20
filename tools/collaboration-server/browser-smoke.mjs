import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, realpathSync } from "node:fs";
import { rm } from "node:fs/promises";
import { press } from "../../scripts/regression/browser-grid.mjs";
import { launchBrowser } from "../../scripts/regression/chromium.mjs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
const workspace = fileURLToPath(new URL("../../", import.meta.url));
const importRoot = (file) => import(pathToFileURL(join(workspace, file)));
const { createServer } = await importRoot("node_modules/vite/dist/node/index.js");
const { createCollaborationServer } = await importRoot("tools/collaboration-server/server.mjs");
const { createFileStorage } = await importRoot("tools/collaboration-server/storage.mjs");
const { createCollaborationOperation, replayCollaboration } = await importRoot(
  "packages/core/dist/collaboration/index.js",
);
const { serializeWorkbook } = await importRoot("packages/core/dist/serialization.js");
const mount = `
import { createApp, h } from "vue";
import "tdesign-vue-next/es/style/index.css";
import "/src/shared/styles/index.scss";
import { createWorkbook, getActiveSheet, getCellValue, setCellValue } from "@sheetcraft/core/workbook";
import { applyWorkbookCommand, createBatchSetCellContentsCommand } from "@sheetcraft/core/commands";
import { runNumberScript } from "@sheetcraft/core/automation/number-script";
import { createAppI18n } from "/src/shared/i18n/index.ts";
import { enUS } from "/src/app/i18n/messages/en-US.ts";
import CollaborationDialog from "/src/modules/collaboration/CollaborationDialog.vue";
const workbook = createWorkbook({ id:"original", sheetId:"sheet", sheetName:"Original" });
setCellValue(getActiveSheet(workbook), {row:0,column:0}, "local baseline");
const app = createApp({render:() => h(CollaborationDialog, { visible:true, workbook, "onUpdate:visible": () => app.unmount() })});
app.use(createAppI18n("en-US", { "en-US": enUS }));
app.mount("#app");
window.originalValue = () => getCellValue(getActiveSheet(workbook), {row:0,column:0});
window.applyLocalNumberScript = (source, initial) => {
  const local = createWorkbook({ id: "local-number-script", sheetId: "local" });
  const sheet = getActiveSheet(local);
  const address = { row: 0, column: 0 };
  setCellValue(sheet, address, initial);
  const [value] = runNumberScript(source, "typescript", [initial]);
  const command = createBatchSetCellContentsCommand([{ sheetId: sheet.id, address, content: { kind: "literal", value } }]);
  if (!applyWorkbookCommand(local, command)) throw Error("Expected the local numeric command to apply.");
  return getCellValue(sheet, address);
};
`;
const vite = await createServer({
  root: join(workspace, "apps/web"),
  cacheDir: mkdtempSync(join(tmpdir(), "sheetcraft-collab-vite-")),
  server: { host: "127.0.0.1", port: 0, watch: null },
  plugins: [
    {
      name: "collaboration-ui-smoke",
      configureServer(server) {
        server.middlewares.use((req, res, next) => {
          if (req.url !== "/__collaboration-smoke") return next();
          res.setHeader("content-type", "text/html");
          res.end(
            '<div id="app"></div><script type="module" src="/__collaboration-module.js"></script>',
          );
        });
      },
      resolveId(id) {
        if (id === "/__collaboration-module.js") return "\0collaboration-smoke";
      },
      load(id) {
        if (id === "\0collaboration-smoke") return mount;
      },
    },
  ],
});
await vite.listen();
const appOrigin = "http://127.0.0.1:" + vite.httpServer.address().port;
let serviceRequests = 0;
let backgroundAutomation;
let bobTokenGranted = true;
let carolRole = "reader";
const scheduledAt = 2_000_000;
const storageDirectory = mkdtempSync(join(realpathSync(tmpdir()), "sheetcraft-collab-local-"));
const service = createCollaborationServer({
  readConfig: async () => {
    serviceRequests++;
    return {
      allowedOrigins: [appOrigin],
      identities: [
        { token: "alice-local", actorId: "alice", tenantId: "local" },
        ...(bobTokenGranted ? [{ token: "bob-local", actorId: "bob", tenantId: "local" }] : []),
        { token: "carol-local", actorId: "carol", tenantId: "local" },
      ],
      documents: { local: { testdoc: { alice: "owner", bob: "writer", carol: carolRole } } },
      backgroundAutomation,
    };
  },
  storage: createFileStorage(storageDirectory),
  now: () => scheduledAt,
});
let browser;
try {
  service.listen(0, "127.0.0.1");
  await once(service, "listening");
  const serviceUrl = "http://127.0.0.1:" + service.address().port;
  browser = await launchBrowser({
    ports: [vite.httpServer.address().port, service.address().port],
  });
  async function newTab() {
    const { send, evaluate, close } = await browser.newPage();
    await send("Page.enable");
    await send("Page.addScriptToEvaluateOnNewDocument", {
      source: `window.smokeErrors = [];
        addEventListener("error", (event) => window.smokeErrors.push(event.message));
        addEventListener("unhandledrejection", (event) => window.smokeErrors.push(String(event.reason)));`,
    });
    await send("Page.navigate", { url: appOrigin + "/__collaboration-smoke" });
    const wait = async (expression) => {
      for (let index = 0; index < 165; index++) {
        if (await evaluate(expression)) return;
        await delay(170);
      }
      throw Error(
        "Page did not reach condition: " +
          expression +
          ". Body: " +
          (await evaluate("document.body.innerText")),
      );
    };
    const click = (label) =>
      evaluate(
        `Array.from(document.querySelectorAll('button')).find(button => button.textContent.trim() === ${JSON.stringify(label)})?.click()`,
      );
    const set = (selector, index, value) =>
      evaluate(
        `(() => { const i = document.querySelectorAll(${JSON.stringify(selector)})[${index}]; i.value=${JSON.stringify(value)}; i.dispatchEvent(new Event('input',{bubbles:true})); })()`,
      );
    await wait("document.querySelectorAll('.collaboration-dialog__form input').length === 3");
    const setOffline = async (offline) => {
      await send("Network.enable");
      await send("Network.emulateNetworkConditions", {
        offline,
        latency: 0,
        downloadThroughput: -1,
        uploadThroughput: -1,
      });
    };
    const cell = (address, value, extra) =>
      wait(
        `document.querySelector('[data-collaboration-cell="${address}"]')?.textContent.trim() === ${JSON.stringify(address + " " + value)}` +
          (extra ? " && document.body.innerText.includes(" + JSON.stringify(extra) + ")" : ""),
      );
    const go = async (address) => {
      await wait("document.querySelector('.collaboration-sheet .sheet-grid') !== null");
      await set(
        "[data-collaboration-address] input, input[data-collaboration-address]",
        0,
        address,
      );
      await click("Go to cell");
      await wait(`document.querySelector('[data-collaboration-cell="${address}"]') !== null`);
    };
    const edit = (text) =>
      set("[data-collaboration-input] input, input[data-collaboration-input]", 0, text);
    const enterGrid = async (address, value) => {
      await go(address);
      await send("Page.bringToFront");
      await wait(`document.activeElement?.closest('[data-cell-editor="${address}"]') !== null`);
      const position = () =>
        evaluate(
          "document.querySelector('.collaboration-sheet .sheet-grid').getBoundingClientRect().top",
        );
      const top = await position();
      await send("Input.insertText", { text: value });
      await wait("document.body.innerText.includes('Unsaved edit')");
      assert.ok(Math.abs((await position()) - top) <= 1, "Typing must not move the grid");
      await press(send, "Enter");
    };
    return {
      send,
      cell,
      go,
      edit,
      enterGrid,
      evaluate,
      wait,
      click,
      set,
      setOffline,
      async close() {
        assert.deepEqual(await evaluate("window.smokeErrors"), []);
        await close();
      },
    };
  }
  const alice = await newTab();
  const bob = await newTab();
  assert.equal(serviceRequests, 0);
  async function credentials(tab, token) {
    await tab.set(".collaboration-dialog__form input", 0, serviceUrl);
    await tab.set(".collaboration-dialog__form input", 1, token);
    await tab.set(".collaboration-dialog__form input", 2, "testdoc");
  }
  await credentials(alice, "alice-local");
  await credentials(bob, "bob-local");
  await alice.click("Share a copy of this workbook");
  await alice.wait("document.querySelector('.collaboration-sheet') !== null");
  const initialReader = await newTab();
  await credentials(initialReader, "carol-local");
  await initialReader.click("Open shared workbook");
  await initialReader.wait(
    "document.querySelector('.collaboration-sheet') !== null && document.body.innerText.includes('Up to date with the service')",
  );
  await initialReader.close();
  await bob.click("Open shared workbook");
  await bob.wait("document.querySelector('.collaboration-sheet') !== null");
  await bob.go("B2");
  await alice.wait(
    "Array.from(document.querySelectorAll('[data-collaboration-peer]')).some(node => node.textContent.includes('bob') && node.textContent.includes('B2'))",
  );
  await alice.enterGrid("A1", "42");
  await alice.wait("document.querySelector('[data-collaboration-cell=A2]') !== null");
  await bob.go("A1");
  await bob.cell("A1", 42);
  assert.equal(await alice.evaluate("window.originalValue()"), "local baseline");
  await alice.setOffline(true);
  await alice.go("A1");
  await alice.edit("43");
  await alice.click("Save cell");
  await alice.cell("A1", 43, "Waiting to send");
  await bob.cell("A1", 42);
  await alice.setOffline(false);
  await alice.evaluate("window.dispatchEvent(new Event('online'))");
  await bob.cell("A1", 43);
  const source = "selection.map((value: number): number => value * 2 + 1)";
  const browserResult = await alice.evaluate(
    `window.applyLocalNumberScript(${JSON.stringify(source)}, 43)`,
  );
  assert.equal(browserResult, 87);
  await alice.click("Disconnect");
  await bob.click("Disconnect");
  await delay(350);
  const before = serviceRequests;
  await delay(3500);
  assert.equal(serviceRequests, before);
  await alice.close();
  await bob.close();

  const offline = await newTab();
  await credentials(offline, "bob-local");
  await offline.click("Open shared workbook");
  await offline.cell("A1", 43);
  await offline.setOffline(true);
  await offline.go("B1");
  await offline.edit("11");
  await offline.click("Save cell");
  await offline.cell("B1", 11, "Waiting to send");
  await offline.close();
  bobTokenGranted = false;
  const recovery = await newTab();
  await credentials(recovery, "bob-local");
  await recovery.click("Open shared workbook");
  await recovery.wait("document.body.innerText.includes('The service denied access')");
  const beforeRecovery = serviceRequests;
  await recovery.setOffline(true);
  await recovery.click("Find local copies");
  await recovery.wait("document.body.innerText.includes('Anyone using this browser profile')");
  assert.equal(
    await recovery.evaluate("document.querySelector('.collaboration-sheet') === null"),
    true,
  );
  await recovery.click("Tenant local · Identity bob");
  await recovery.go("B1");
  await recovery.cell("B1", 11, "Local recovery only");
  assert.equal(
    await recovery.evaluate(
      "document.body.innerText.includes('Download original collaboration journal') && !document.body.innerText.includes('Sync now')",
    ),
    true,
  );
  assert.equal(serviceRequests, beforeRecovery);
  await recovery.close();
  bobTokenGranted = true;
  const openTabs = await browser.targets();
  assert.ok(openTabs.every(({ url }) => !url.includes("/__collaboration-smoke")));

  const serviceEndpoint = `${serviceUrl}/v1/documents/testdoc`;
  const auth = { authorization: "Bearer alice-local" };
  const snapshot = await (await fetch(`${serviceEndpoint}/snapshot`, { headers: auth })).json();
  const beforeRun = await (
    await fetch(`${serviceEndpoint}/operations?after=0&baselineId=${snapshot.baseline.id}`, {
      headers: auth,
    })
  ).json();
  assert.ok(beforeRun.operations.every(({ actorId }) => actorId !== "bob"));
  const address = { row: 0, column: 0 };
  backgroundAutomation = {
    mode: "background",
    version: 1,
    jobs: [
      {
        tenantId: "local",
        actorId: "alice",
        documentId: "testdoc",
        scheduledAt,
        permissionVersion: 1,
        baselineId: snapshot.baseline.id,
        snapshotVersion: snapshot.baseline.snapshot.version,
        revision: snapshot.revision,
        sheetId: "sheet",
        range: { start: address, end: address },
        source,
        language: "typescript",
      },
    ],
  };
  assert.deepEqual(
    (await service.runAutomationDue()).results.map(({ status }) => status),
    ["committed"],
  );
  assert.deepEqual(
    (await service.runAutomationDue()).results.map(({ status }) => status),
    ["duplicate"],
  );

  const reopened = await newTab();
  await credentials(reopened, "bob-local");
  await reopened.click("Open shared workbook");
  await reopened.cell("A1", browserResult);
  await reopened.go("B1");
  await reopened.cell("B1", 11);
  let operations = [];
  for (let attempt = 0; attempt < 35; attempt += 1) {
    const log = await (
      await fetch(`${serviceEndpoint}/operations?after=0&baselineId=${snapshot.baseline.id}`, {
        headers: auth,
      })
    ).json();
    operations = log.operations;
    if (operations.some(({ actorId }) => actorId === "bob")) break;
    await delay(150);
  }
  assert.equal(
    operations.filter(({ replicaId }) => replicaId === "sheetcraft-background").length,
    1,
  );
  assert.ok(
    operations.some(({ actorId, intent }) => actorId === "bob" && intent.value.value === 11),
  );
  await reopened.close();
  const observed = await (await fetch(`${serviceEndpoint}/snapshot`, { headers: auth })).json();
  const checkpointSnapshot = serializeWorkbook(
    replayCollaboration(observed.baseline, operations).workbook,
  );
  const checkpoint = await fetch(`${serviceEndpoint}/snapshot`, {
    method: "PUT",
    headers: { ...auth, "content-type": "application/json" },
    body: JSON.stringify({
      baseline: { id: "next-checkpoint", snapshot: checkpointSnapshot },
      expectedRevision: observed.revision,
      confirmedOperationIds: operations.map(({ id }) => id),
    }),
  });
  assert.equal(checkpoint.status, 200);
  const reader = await newTab();
  await credentials(reader, "carol-local");
  await reader.click("Open shared workbook");
  await reader.cell("A1", browserResult, "Up to date with the service");
  await reader.go("B1");
  await reader.cell("B1", 11);
  assert.equal(await reader.evaluate("document.body.innerText.includes('Sync paused')"), false);
  await reader.close();

  // This device observes the first checkpoint. Bob will deliberately miss both.
  const firstCheckpoint = await newTab();
  await credentials(firstCheckpoint, "alice-local");
  await firstCheckpoint.click("Open shared workbook");
  await firstCheckpoint.cell("A1", browserResult, "Up to date with the service");
  await firstCheckpoint.close();

  const base = (await checkpoint.json()).baseline;
  const author = { actorId: "alice", replicaId: "testing-owner" };
  const left = createCollaborationOperation(base, [], author, "archive-value", {
    kind: "write-cell",
    sheetId: "sheet",
    address,
    value: 99,
  });
  const right = createCollaborationOperation(
    base,
    [],
    { actorId: "bob", replicaId: "testing-writer" },
    "archive-formula",
    {
      kind: "write-reference",
      sheetId: "sheet",
      address,
      source: "=B1",
    },
  );
  const resolve = createCollaborationOperation(
    base,
    [left, right],
    author,
    "archive-use-original",
    {
      kind: "restore-original",
      sourceOperationId: left.id,
    },
  );
  const conflictOperations = [left, right, resolve];
  for (const operation of conflictOperations) {
    const submitted = await fetch(`${serviceEndpoint}/operations`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${operation.actorId}-local`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ baselineId: base.id, operations: [operation] }),
    });
    assert.equal(submitted.status, 200);
  }
  const beforeArchive = await (
    await fetch(`${serviceEndpoint}/snapshot`, { headers: auth })
  ).json();
  const archiveCheckpoint = await fetch(`${serviceEndpoint}/snapshot`, {
    method: "PUT",
    headers: { ...auth, "content-type": "application/json" },
    body: JSON.stringify({
      baseline: {
        id: "with-archive",
        snapshot: serializeWorkbook(replayCollaboration(base, conflictOperations).workbook),
      },
      expectedRevision: beforeArchive.revision,
      confirmedOperationIds: conflictOperations.map(({ id }) => id),
    }),
  });
  assert.equal(archiveCheckpoint.status, 200);
  const archiveReader = await newTab();
  await archiveReader.evaluate(`(() => {
    const request = window.fetch.bind(window);
    window.archiveReads = 0;
    window.fetch = (resource, options) => {
      if (new URL(String(resource), location.href).pathname.endsWith('/conflict-history')) window.archiveReads++;
      return request(resource, options);
    };
  })()`);
  await credentials(archiveReader, "carol-local");
  await archiveReader.click("Open shared workbook");
  await archiveReader.cell("A1", 99, "Up to date with the service");
  assert.equal(await archiveReader.evaluate("window.archiveReads"), 0);
  await archiveReader.click("Load archived conflicts");
  await archiveReader.wait(
    "document.querySelector('.conflict-archive code')?.textContent === '=B1' && document.body.innerText.includes('testing-owner')",
  );
  assert.equal(await archiveReader.evaluate("window.archiveReads"), 1);
  assert.equal(
    await archiveReader.evaluate("document.body.innerText.includes('Use in original cell')"),
    false,
  );
  assert.equal(
    await archiveReader.evaluate("document.body.innerText.includes('Copy into selected cell')"),
    false,
  );
  await archiveReader.click("Disconnect");
  carolRole = "writer";
  await credentials(archiveReader, "carol-local");
  await archiveReader.click("Open shared workbook");
  await archiveReader.wait(
    "document.querySelector('.collaboration-sheet') !== null && document.body.innerText.includes('Up to date with the service')",
  );
  await archiveReader.go("B2");
  await archiveReader.click("Load archived conflicts");
  await archiveReader.wait("document.body.innerText.includes('Copy into selected cell')");
  await archiveReader.click("Copy into selected cell");
  await archiveReader.cell("B2", 99, "Up to date with the service");
  const archivedAt = await archiveCheckpoint.json();
  const afterArchive = await (
    await fetch(
      `${serviceEndpoint}/operations?after=${archivedAt.checkpointCursor}&baselineId=with-archive`,
      { headers: auth },
    )
  ).json();
  assert.deepEqual(
    afterArchive.operations.map(({ actorId, intent }) => ({ actorId, intent })),
    [
      {
        actorId: "carol",
        intent: {
          kind: "write-cell",
          target: { sheetId: "sheet", row: { operationId: null, offset: 1 }, column: 1 },
          value: { kind: "literal", value: 99 },
        },
      },
    ],
  );
  const stale = await newTab();
  await credentials(stale, "bob-local");
  await stale.click("Open shared workbook");
  await stale.cell("A1", browserResult, "The service has a different checkpoint");
  await stale.go("B1");
  await stale.cell("B1", 11, "Read-only");
  assert.equal(
    await stale.evaluate("!!document.querySelector('[data-collaboration-input]')"),
    false,
  );
  await stale.evaluate(`(() => {
    window.downloads = {};
    document.addEventListener("click", (event) => {
      const anchor = event.target.closest("a[download]");
      if (!anchor) return;
      event.preventDefault();
      window.downloads[anchor.download] = fetch(anchor.href).then(response => response.json());
    }, true);
  })()`);
  await stale.click("Download saved workbook JSON");
  await stale.click("Download original collaboration journal");
  await stale.wait("Object.keys(window.downloads).length === 2");
  const saved = await stale.evaluate('window.downloads["sheetcraft-workbook.json"]');
  const journal = await stale.evaluate('window.downloads["sheetcraft-recovery.json"]');
  assert.deepEqual(saved, JSON.parse(JSON.stringify(checkpointSnapshot)));
  assert.deepEqual(journal.snapshot, saved);
  assert.deepEqual(
    JSON.parse(
      JSON.stringify(
        serializeWorkbook(replayCollaboration(journal.baseline, journal.operations).workbook),
      ),
    ),
    saved,
  );
  await stale.close();

  const owner = await newTab();
  await credentials(owner, "alice-local");
  await owner.click("Open shared workbook");
  await owner.cell("A1", 99, "Up to date with the service");
  await archiveReader.go("D1");
  await archiveReader.edit("discarded");
  const focusValue = () =>
    archiveReader.evaluate(
      `document.querySelector('[data-collaboration-input] input, input[data-collaboration-input]').focus()`,
    );
  await focusValue();
  await press(archiveReader.send, "Escape");
  await archiveReader.wait(
    "!document.body.innerText.includes('Unsaved edit') && !!document.querySelector('.collaboration-sheet')",
  );
  await archiveReader.edit("my draft");
  await archiveReader.wait("document.body.innerText.includes('Unsaved edit')");
  await archiveReader.click("Disconnect");
  assert.equal(
    await archiveReader.evaluate("!!document.querySelector('.collaboration-sheet')"),
    true,
  );
  await owner.enterGrid("D1", "peer change");
  await owner.wait("document.querySelector('[data-collaboration-cell=D2]') !== null");
  await archiveReader.wait("document.body.innerText.includes('This copy has changed')");
  await focusValue();
  await press(archiveReader.send, "s", 2);
  await archiveReader.wait("document.body.innerText.includes('Conflicting edits')");
  await owner.wait("document.body.innerText.includes('Conflicting edits')");
  for (const tab of [owner, archiveReader]) {
    const text = await tab.evaluate("document.body.innerText");
    assert.match(text, /my draft/);
    assert.match(text, /peer change/);
    assert.equal(await tab.evaluate("window.originalValue()"), "local baseline");
  }

  await owner.enterGrid("C1", "=SUM(A1:B1)");
  await owner.wait("document.body.innerText.includes('Upgrade this shared copy?')");
  await owner.click("Cancel");
  await owner.wait(
    "!document.body.innerText.includes('Upgrade this shared copy?') && document.body.innerText.includes('Unsaved edit')",
  );
  assert.equal(
    await owner.evaluate(
      `document.querySelector('[data-collaboration-input] input, input[data-collaboration-input]').value`,
    ),
    "=SUM(A1:B1)",
  );
  await owner.click("Save cell");
  await owner.wait("document.body.innerText.includes('Upgrade this shared copy?')");
  await owner.click("Upgrade and save");
  await owner.cell("C1", 110, "Up to date with the service");
  await archiveReader.go("C1");
  await archiveReader.cell("C1", 110);
  assert.equal((await fetch(`${serviceEndpoint}/snapshot`, { headers: auth })).status, 409);
  assert.equal(
    (await fetch(`${serviceEndpoint}/snapshot?protocolVersion=2`, { headers: auth })).status,
    200,
  );
  await owner.close();
  await archiveReader.close();
  console.log(
    JSON.stringify({
      browser: browser.version,
      participants: 3,
      cellRoundTrip: true,
      sharedGridEnterAndNavigate: true,
      originalUnchanged: true,
      remoteEditMergedWithDraft: true,
      formulaUpgradeCancelledAndConfirmed: true,
      selectionRoundTrip: true,
      offlineRoundTrip: true,
      backgroundWithAllPagesClosed: true,
      browserCommandParity: browserResult,
      reopenedOfflineReplicaRoundTrip: true,
      revokedIdentityReadOnlyRecovery: true,
      readerMissedCheckpointRecovered: true,
      multipleCheckpointsPreservedReadOnly: true,
      conflictArchiveLoadedOnDemand: true,
      archivedScalarCopiedToSelectedCell: true,
      noCallsBeforeEnable: true,
      noCallsAfterDisconnect: true,
    }),
  );
} finally {
  try {
    await Promise.all([
      browser?.close(),
      vite.close(),
      new Promise((resolve) => service.close(resolve)),
    ]);
  } finally {
    assert.equal(realpathSync(storageDirectory), storageDirectory);
    await rm(storageDirectory, { recursive: true, maxRetries: 5 });
  }
}
