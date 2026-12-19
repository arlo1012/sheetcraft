// Exercises the fixed interpreter and browser restrictions against a synthetic loopback fixture.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, realpathSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const browser = [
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
].find((path) => path && existsSync(path));
assert.ok(browser, "Set SHEETCRAFT_BROWSER_PATH to an installed Chromium browser.");

// A separate, first-party diagnostic script uses the same document policy. It never reads cell data.
const diagnostic = String.raw`
addEventListener("message", async (event) => {
  if (event.source !== parent || event.data !== "probe" || event.ports.length !== 1) return;
  const port = event.ports[0];
  const origin = document.currentScript?.dataset.parentOrigin ?? document.querySelector("script[nonce]").dataset.parentOrigin;
  const denied = async (inspect) => {
    try { await inspect(); return false; } catch { return true; }
  };
  const result = {
    ancestorDom: await denied(() => parent.document.title),
    localStorage: await denied(() => localStorage.getItem("local-probe")),
    sessionStorage: await denied(() => sessionStorage.getItem("session-probe")),
    indexedDb: await denied(() => new Promise((resolve, reject) => {
      const request = indexedDB.open("sandbox-probe");
      request.onsuccess = () => { request.result.close(); resolve(); };
      request.onerror = () => reject(request.error);
    })),
    network: await denied(() => fetch(origin + "/__plugin-network-probe", { cache: "no-store" })),
    inlineWithoutNonce: globalThis.untrustedInlineRan !== true,
  };
  port.postMessage(result);
}, { once: true });`;
const moduleSource = `
import { createSelectionPluginSandbox, selectionStatisticsExample, selectionTruncateExample } from '/src/modules/plugin-sandbox/index.ts';
import { createSandboxDocument } from '/src/modules/plugin-sandbox/sandbox-document.ts';

window.runProbe = async () => {
  const runner = createSelectionPluginSandbox();
  let reads = 0;
  const readSelection = () => { reads++; return [2, -4, 5]; };
  const running = runner.run(selectionStatisticsExample, readSelection);
  const frame = document.querySelector('iframe');
  const flags = frame?.getAttribute('sandbox');
  const statistics = await running;
  const catches = async (operation) => { try { await operation(); return 'unexpected-success'; } catch (error) { return error.code; } };
  const truncate = await runner.requestPreview(selectionTruncateExample);
  const frozenTruncate = Object.isFrozen(truncate);
  const statisticFromPreview = await catches(() => runner.requestPreview(selectionStatisticsExample));
  const truncateFromStatistics = await catches(() => runner.run(selectionTruncateExample, readSelection));
  const broadenedTruncate = JSON.parse(selectionTruncateExample);
  broadenedTruncate.program.digits = 0;
  const invalidTruncate = await catches(() => runner.requestPreview(JSON.stringify(broadenedTruncate)));
  const unauthorized = await catches(() => runner.run(selectionStatisticsExample, () => { throw Error('revoked'); }));
  const wrongVersion = await catches(() => runner.run(selectionStatisticsExample.replace('"manifestVersion": 1', '"manifestVersion": 2'), readSelection));
  const overflow = await catches(() => runner.run(selectionStatisticsExample, () => [Number.MAX_VALUE, Number.MAX_VALUE]));
  const aborter = new AbortController();
  const pending = runner.run(selectionStatisticsExample, readSelection, { signal: aborter.signal });
  aborter.abort();
  const aborted = await catches(() => pending);
  const stalled = runner.run(selectionStatisticsExample, readSelection, { timeoutMs: 80 });
  document.querySelector('iframe')?.remove();
  const timedOut = await catches(() => stalled);
  const disabling = runner.run(selectionStatisticsExample, readSelection);
  runner.dispose();
  const disabled = await catches(() => disabling);
  const destroyed = document.querySelectorAll('iframe').length === 0;

  const nonce = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');
  const trusted = createSandboxDocument(nonce, location.origin);
  const negotiationFrame = document.createElement('iframe');
  negotiationFrame.hidden = true;
  negotiationFrame.setAttribute('sandbox', 'allow-scripts');
  negotiationFrame.srcdoc = trusted;
  const negotiation = new MessageChannel();
  let incompatibleProtocol;
  try {
    incompatibleProtocol = await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(Error('Browser protocol negotiation timed out.')), 3000);
      negotiation.port1.onmessage = ({data}) => {
        clearTimeout(timeout);
        resolve(data.type === 'selection-plugin:unsupported' && data.protocolVersion === 1 && data.documentToken === nonce);
      };
      negotiationFrame.onload = () => negotiationFrame.contentWindow.postMessage({ type:'selection-plugin:init', protocolVersion: 2 }, '*', [negotiation.port2]);
      document.body.append(negotiationFrame);
    });
  } finally {
    negotiation.port1.close();
    negotiationFrame.remove();
  }
  const headerEnd = trusted.indexOf('>', trusted.indexOf('<script ')) + 1;
  const probe = document.createElement('iframe');
  probe.setAttribute('sandbox', 'allow-scripts');
  probe.hidden = true;
  probe.srcdoc = trusted.slice(0, headerEnd) + ${JSON.stringify(diagnostic)} + '</script>' +
    '<script>globalThis.untrustedInlineRan = true;</script>';
  const channel = new MessageChannel();
  const promise = new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(Error('Browser restrictions probe timed out.')), 3000);
    channel.port1.onmessage = ({data}) => { clearTimeout(timeout); resolve(data); };
    probe.onload = () => probe.contentWindow.postMessage('probe', '*', [channel.port2]);
    document.body.append(probe);
  });
  try {
    const restrictions = await promise;
    return { flags, statistics, truncate, frozenTruncate, statisticFromPreview, truncateFromStatistics, invalidTruncate, reads, unauthorized, wrongVersion, incompatibleProtocol, overflow, aborted, timedOut, disabled, destroyed, restrictions };
  } finally {
    channel.port1.close();
    probe.remove();
  }
};
`;

let networkHits = 0;
const vite = await createServer({
  configFile: false,
  root: join(root, "apps/web"),
  server: { host: "127.0.0.1", port: 0, watch: null },
  plugins: [
    {
      name: "plugin-sandbox-smoke",
      configureServer(server) {
        server.middlewares.use((request, response, next) => {
          if (request.url === "/__plugin-sandbox-smoke") {
            response.setHeader("content-type", "text/html");
            response.end(
              '<!doctype html><meta charset="utf-8"><script type="module" src="/__plugin-sandbox-module.js"></script>',
            );
          } else if (request.url === "/__plugin-network-probe") {
            networkHits += 1;
            response.end("local diagnostic endpoint");
          } else next();
        });
      },
      resolveId(id) {
        if (id === "/__plugin-sandbox-module.js") return "\0plugin-sandbox-smoke";
      },
      load(id) {
        if (id === "\0plugin-sandbox-smoke") return moduleSource;
      },
    },
  ],
});
await vite.listen();
const appUrl = `http://127.0.0.1:${vite.httpServer.address().port}/__plugin-sandbox-smoke`;
const profileRoot = realpathSync(tmpdir());
const profile = mkdtempSync(join(profileRoot, "sheetcraft-plugin-sandbox-"));
const chrome = spawn(
  browser,
  [
    "--headless=new",
    "--no-first-run",
    "--disable-gpu",
    "--disable-background-networking",
    "--remote-debugging-port=0",
    `--user-data-dir=${profile}`,
    "about:blank",
  ],
  { windowsHide: true, stdio: "ignore" },
);
try {
  const portFile = join(profile, "DevToolsActivePort");
  for (let attempt = 0; !existsSync(portFile) && attempt < 120; attempt += 1) await delay(100);
  const port = readFileSync(portFile, "utf8").split(/\r?\n/u)[0];
  const endpoint = `http://127.0.0.1:${port}`;
  const { Browser } = await (await fetch(endpoint + "/json/version")).json();
  const tab = await (await fetch(`${endpoint}/json/new?${appUrl}`, { method: "PUT" })).json();
  const socket = new WebSocket(tab.webSocketDebuggerUrl);
  await once(socket, "open", { signal: AbortSignal.timeout(5000) });
  let next = 0;
  const pending = new Map();
  socket.onmessage = ({ data }) => {
    const reply = JSON.parse(data);
    pending.get(reply.id)?.resolve(reply);
  };
  async function evaluate(expression) {
    const id = ++next;
    const result = Promise.withResolvers();
    pending.set(id, result);
    const timeout = setTimeout(
      () => result.reject(new Error("Plugin browser probe timed out.")),
      15000,
    );
    try {
      socket.send(
        JSON.stringify({
          id,
          method: "Runtime.evaluate",
          params: { expression, awaitPromise: true, returnByValue: true },
        }),
      );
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
      pending.delete(id);
    }
  }
  try {
    for (
      let attempt = 0;
      !(await evaluate("typeof window.runProbe === 'function'"));
      attempt += 1
    ) {
      if (attempt > 120) throw new Error("Plugin test page failed to load.");
      await delay(100);
    }
    const result = await evaluate("window.runProbe()");
    assert.deepEqual(result, {
      flags: "allow-scripts",
      statistics: { count: 3, sum: 3, min: -4, max: 5, mean: 1 },
      truncate: { kind: "truncate" },
      frozenTruncate: true,
      statisticFromPreview: "invalid-manifest",
      truncateFromStatistics: "invalid-manifest",
      invalidTruncate: "invalid-manifest",
      reads: 1,
      unauthorized: "unauthorized",
      wrongVersion: "unsupported-manifest-version",
      incompatibleProtocol: true,
      overflow: "numeric-overflow",
      aborted: "aborted",
      timedOut: "timeout",
      disabled: "disabled",
      destroyed: true,
      restrictions: {
        ancestorDom: true,
        localStorage: true,
        sessionStorage: true,
        indexedDb: true,
        network: true,
        inlineWithoutNonce: true,
      },
    });
    assert.equal(networkHits, 0);
    console.log(JSON.stringify({ browser: Browser, networkHits, ...result }, null, 2));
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
  assert.ok(basename(disposable).startsWith("sheetcraft-plugin-sandbox-"));
  await rm(disposable, { recursive: true, maxRetries: 5, retryDelay: 100 });
}
