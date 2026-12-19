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
import { createWorkbook, getActiveSheet, setCellValue } from "@sheetcraft/core/workbook";
import { createAppI18n } from "/src/shared/i18n/index.ts";
import { enUS } from "/src/app/i18n/messages/en-US.ts";
import CollaborationDialog from "/src/modules/workbook-persistence/collaboration/CollaborationDialog.vue";
const workbook = createWorkbook({ id:"original", sheetId:"sheet", sheetName:"Original" });
setCellValue(getActiveSheet(workbook), {row:0,column:0}, "local baseline");
const app = createApp({render:() => h(CollaborationDialog, { visible:true, workbook, "onUpdate:visible": () => app.unmount() })});
app.use(createAppI18n("en-US", { "en-US": enUS }));
app.mount("#app");
`;
const vite = await createServer({
  root: join(workspace, "apps/web"),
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
    };
  },
  storage: createFileStorage(mkdtempSync(join(tmpdir(), "sheetcraft-collab-local-"))),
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
        socket.close();
        await fetch(endpoint + "/json/close/" + tab.id);
      },
    };
  }
  const alice = await newTab();
  const bob = await newTab();
  assert.equal(serviceRequests, 0);
  for (const [tab, token] of [
    [alice, "alice-local"],
    [bob, "bob-local"],
  ]) {
    await tab.set(".collaboration-dialog__form input", 0, serviceUrl);
    await tab.set(".collaboration-dialog__form input", 1, token);
    await tab.set(".collaboration-dialog__form input", 2, "testdoc");
  }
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
  await alice.click("Disconnect");
  await bob.click("Disconnect");
  await delay(350);
  const before = serviceRequests;
  await delay(3500);
  assert.equal(serviceRequests, before);
  console.log(
    JSON.stringify({
      browser: executable,
      participants: 2,
      cellRoundTrip: true,
      selectionRoundTrip: true,
      offlineRoundTrip: true,
      noCallsBeforeEnable: true,
      noCallsAfterDisconnect: true,
    }),
  );
  await alice.close();
  await bob.close();
} finally {
  chrome.kill();
  await vite.close();
  await new Promise((resolve) => service.close(resolve));
}
