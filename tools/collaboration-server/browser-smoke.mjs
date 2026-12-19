import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
const workspace = fileURLToPath(new URL("../../", import.meta.url));
const importRoot = (file) => import(pathToFileURL(join(workspace, file)));
const executable = [
  process.env.SHEETCRAFT_BROWSER_PATH,
  ...[process.env.ProgramFiles, process.env["ProgramFiles(x86)"], process.env.LOCALAPPDATA]
    .filter(Boolean)
    .flatMap((root) => [
      join(root, "Google/Chrome/Application/chrome.exe"),
      join(root, "Microsoft/Edge/Application/msedge.exe"),
    ]),
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
].find((path) => path && existsSync(path));
assert.ok(executable, "Set SHEETCRAFT_BROWSER_PATH to an installed Chrome, Edge or Chromium.");
const { createServer } = await importRoot("node_modules/vite/dist/node/index.js");
const { createCollaborationServer } = await importRoot("tools/collaboration-server/server.mjs");
const { createFileStorage } = await importRoot("tools/collaboration-server/storage.mjs");
const mount = `
import { createApp, h } from "vue";
import { createWorkbook, getActiveSheet, getCellValue, setCellValue } from "@sheetcraft/core/workbook";
import { applyWorkbookCommand, createBatchSetCellContentsCommand } from "@sheetcraft/core/commands";
import { runNumberScript } from "@sheetcraft/core/automation/number-script";
import { createAppI18n } from "/src/shared/i18n/index.ts";
import { enUS } from "/src/app/i18n/messages/en-US.ts";
import CollaborationDialog from "/src/modules/workbook-persistence/collaboration/CollaborationDialog.vue";
const workbook = createWorkbook({ id:"original", sheetId:"sheet", sheetName:"Original" });
setCellValue(getActiveSheet(workbook), {row:0,column:0}, "local baseline");
const app = createApp({render:() => h(CollaborationDialog, { visible:true, workbook, "onUpdate:visible": () => app.unmount() })});
app.use(createAppI18n("en-US", { "en-US": enUS }));
app.mount("#app");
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
const scheduledAt = 2_000_000;
const service = createCollaborationServer({
  readConfig: async () => {
    serviceRequests++;
    return {
      allowedOrigins: [appOrigin],
      identities: [
        { token: "alice-local", actorId: "alice", tenantId: "local" },
        { token: "bob-local", actorId: "bob", tenantId: "local" },
      ],
      documents: { local: { testdoc: { alice: "owner", bob: "writer" } } },
      backgroundAutomation,
    };
  },
  storage: createFileStorage(mkdtempSync(join(tmpdir(), "sheetcraft-collab-local-"))),
  now: () => scheduledAt,
});
service.listen(0, "127.0.0.1");
await once(service, "listening");
const serviceUrl = "http://127.0.0.1:" + service.address().port;
const profile = mkdtempSync(join(tmpdir(), "sheetcraft-collab-chrome-"));
const chrome = spawn(
  executable,
  [
    "--headless=new",
    "--no-first-run",
    "--disable-gpu",
    "--disable-background-networking",
    "--remote-debugging-port=0",
    "--user-data-dir=" + profile,
    "about:blank",
  ],
  { windowsHide: true, stdio: "ignore" },
);
try {
  const portFile = join(profile, "DevToolsActivePort");
  for (let loop = 0; !existsSync(portFile) && loop < 100; loop++) await delay(100);
  const port = readFileSync(portFile, "utf8").split(/\r?\n/)[0];
  const endpoint = "http://127.0.0.1:" + port;
  async function newTab() {
    const tab = await (
      await fetch(endpoint + "/json/new?" + encodeURI(appOrigin + "/__collaboration-smoke"), {
        method: "PUT",
      })
    ).json();
    const socket = new WebSocket(tab.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      socket.onopen = resolve;
      socket.onerror = reject;
    });
    let serial = 0;
    const requests = new Map();
    socket.onmessage = ({ data }) => {
      const response = JSON.parse(data);
      const call = requests.get(response.id);
      if (!call) return;
      requests.delete(response.id);
      if (response.error) call.reject(Error(response.error.message));
      else call.resolve(response.result);
    };
    const send = (method, params) => {
      const id = ++serial;
      const promise = Promise.withResolvers();
      requests.set(id, promise);
      socket.send(JSON.stringify({ id, method, params }));
      return promise.promise;
    };
    const evaluate = async (expression) => {
      const result = await send("Runtime.evaluate", {
        expression,
        awaitPromise: true,
        returnByValue: true,
      });
      if (result.exceptionDetails)
        throw Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
      return result.result.value;
    };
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
    return {
      evaluate,
      wait,
      click,
      set,
      setOffline,
      close: async () => {
        // Keep CDP offline emulation in force until the target itself closes.
        const reply = await fetch(endpoint + "/json/close/" + tab.id);
        assert.equal(reply.status, 200);
        for (let attempt = 0; attempt < 50; attempt += 1) {
          const open = await (await fetch(endpoint + "/json/list")).json();
          if (!open.some(({ id }) => id === tab.id)) break;
          assert.ok(attempt < 49, "Chrome did not close the test page.");
          await delay(50);
        }
        socket.close();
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
  await bob.click("Open shared workbook");
  await bob.wait("document.querySelector('.collaboration-sheet') !== null");
  await bob.evaluate("document.querySelector('button[aria-label^=\"B2 \"]').click()");
  await alice.wait(
    "document.querySelector('button[aria-label^=\"B2 \"] .collaboration-sheet__peers')?.textContent.trim() === 'bob'",
  );
  await alice.set(".collaboration-sheet input", 2, "42");
  await alice.click("Save cell");
  await bob.wait("document.querySelector('button[aria-label=\"A1 42\"]') !== null");
  await alice.setOffline(true);
  await alice.set(".collaboration-sheet input", 2, "43");
  await alice.click("Save cell");
  await alice.wait(
    "document.querySelector('button[aria-label=\"A1 43\"]') !== null && document.body.innerText.includes('Waiting to send')",
  );
  assert.equal(
    await bob.evaluate("document.querySelector('button[aria-label=\"A1 42\"]') !== null"),
    true,
  );
  await alice.setOffline(false);
  await alice.evaluate("window.dispatchEvent(new Event('online'))");
  await bob.wait("document.querySelector('button[aria-label=\"A1 43\"]') !== null");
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
  await offline.wait("document.querySelector('button[aria-label=\"A1 43\"]') !== null");
  await offline.setOffline(true);
  await offline.evaluate(
    'document.querySelector(\'button[aria-label^="B1 "], button[aria-label="B1"]\').click()',
  );
  await offline.set(".collaboration-sheet input", 2, "11");
  await offline.click("Save cell");
  await offline.wait(
    "document.querySelector('button[aria-label=\"B1 11\"]') !== null && document.body.innerText.includes('Waiting to send')",
  );
  await offline.close();
  const openTabs = await (await fetch(endpoint + "/json/list")).json();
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
  await reopened.wait(
    `document.querySelector('button[aria-label="A1 ${browserResult}"]') !== null && document.querySelector('button[aria-label="B1 11"]') !== null`,
  );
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
  console.log(
    JSON.stringify({
      browser: executable,
      participants: 2,
      cellRoundTrip: true,
      selectionRoundTrip: true,
      offlineRoundTrip: true,
      backgroundWithAllPagesClosed: true,
      browserCommandParity: browserResult,
      reopenedOfflineReplicaRoundTrip: true,
      noCallsBeforeEnable: true,
      noCallsAfterDisconnect: true,
    }),
  );
} finally {
  chrome.kill();
  await vite.close();
  await new Promise((resolve) => service.close(resolve));
}
