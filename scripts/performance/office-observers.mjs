// Build workspace packages before running. This entry builds a separate production probe.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import {
  createReadStream,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { rm } from "node:fs/promises";
import { createServer } from "node:http";
import { cpus, tmpdir } from "node:os";
import { basename, dirname, extname, join, resolve, sep } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { build } from "vite";
import { createOfficeFixture } from "./office-fixture.mjs";

const options = parseArgs({
  options: {
    rows: { type: "string", default: "10000" },
    rounds: { type: "string", default: "3" },
    batches: { type: "string", default: "12" },
    "batch-size": { type: "string", default: "12" },
    report: { type: "string" },
  },
}).values;
const {
  rows,
  rounds,
  batches,
  "batch-size": batchSize,
} = Object.fromEntries(Object.entries(options).map(([key, value]) => [key, Number(value)]));
assert.ok(
  [rows, rounds, batches, batchSize].every(Number.isInteger) &&
    rounds >= 1 &&
    rounds <= 8 &&
    batches >= 2 &&
    batchSize >= 2 &&
    batches * batchSize <= 1000 &&
    rows >= batches * batchSize + 10 &&
    rows <= 100000,
);

const root = fileURLToPath(new URL("../../", import.meta.url));
const web = join(root, "apps/web");
const base = join(root, "test-results/performance");
mkdirSync(base, { recursive: true });
const runRoot = mkdtempSync(join(base, "office-observers-run-"));
const artifact = join(runRoot, "build");
const browserPath = [
  process.env.SHEETCRAFT_BROWSER_PATH,
  ...[process.env.ProgramFiles, process.env["ProgramFiles(x86)"], process.env.LOCALAPPDATA]
    .filter(Boolean)
    .flatMap((dir) => [
      join(dir, "Google/Chrome/Application/chrome.exe"),
      join(dir, "Microsoft/Edge/Application/msedge.exe"),
    ]),
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
].find((path) => path && existsSync(path));
assert.ok(browserPath, "Set SHEETCRAFT_BROWSER_PATH to an installed Chrome, Edge or Chromium.");

writeFileSync(
  join(runRoot, "index.html"),
  '<!doctype html><meta charset="utf-8"><script type="module" src="/entry.mjs"></script>',
);
writeFileSync(
  join(runRoot, "entry.mjs"),
  `
import { checkObserverRelease, measureObservers } from '@observer-probe';
const fixture = await (await fetch('/fixture.json')).json();
window.measureObservers = (...args) => measureObservers(fixture, ...args);
window.checkObserverRelease = () => checkObserverRelease(fixture);
`,
);
await build({
  configFile: join(web, "vite.config.ts"),
  root: runRoot,
  resolve: {
    alias: {
      "@observer-app": join(web, "src"),
      "@observer-probe": join(root, "scripts/performance/office-observers.probe.mjs"),
      vue: join(web, "node_modules/vue/dist/vue.runtime.esm-bundler.js"),
    },
  },
  build: { outDir: artifact, emptyOutDir: true, reportCompressedSize: false },
  logLevel: "warn",
});
const fixture = createOfficeFixture("formula", rows);
const types = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
};
const server = createServer((request, response) => {
  const { pathname } = new URL(request.url, "http://127.0.0.1");
  if (pathname === "/fixture.json") {
    response.setHeader("content-type", "application/json");
    response.end(fixture.json);
    return;
  }
  const path = resolve(artifact, pathname === "/" ? "index.html" : `.${pathname}`);
  if (!path.startsWith(artifact + sep) || !existsSync(path) || !types[extname(path)]) {
    response.writeHead(404).end();
    return;
  }
  response.setHeader("content-type", types[extname(path)]);
  createReadStream(path)
    .on("error", () => response.destroy())
    .pipe(response);
});

server.listen(0, "127.0.0.1");
await once(server, "listening");
const profile = mkdtempSync(join(realpathSync(tmpdir()), "sheetcraft-office-observers-"));
const chrome = spawn(
  browserPath,
  [
    "--headless=new",
    "--no-first-run",
    "--disable-gpu",
    "--disable-background-networking",
    "--js-flags=--expose-gc",
    "--remote-debugging-port=0",
    `--user-data-dir=${profile}`,
    "about:blank",
  ],
  { windowsHide: true, stdio: "ignore" },
);

function summarize(values) {
  verifyNumbers(values);
  const sorted = [...values].sort((left, right) => left - right);
  return {
    count: values.length,
    medianMs: sorted[Math.ceil(sorted.length / 2) - 1],
    p95Ms: sorted[Math.ceil(sorted.length * 0.95) - 1],
    maxMs: sorted.at(-1),
  };
}

function verifyNumbers(values) {
  assert.ok(values.length > 0 && values.every((ms) => Number.isFinite(ms) && ms >= 0));
}

async function connect() {
  const portFile = join(profile, "DevToolsActivePort");
  for (let attempt = 0; !existsSync(portFile) && attempt < 120; attempt += 1) await delay(100);
  const port = readFileSync(portFile, "utf8").split(/\r?\n/u)[0];
  const endpoint = `http://127.0.0.1:${port}`;
  const browser = (await (await fetch(endpoint + "/json/version")).json()).Browser;
  const tab = await (
    await fetch(`${endpoint}/json/new?http://127.0.0.1:${server.address().port}/`, {
      method: "PUT",
    })
  ).json();
  const socket = new WebSocket(tab.webSocketDebuggerUrl);
  await once(socket, "open", { signal: AbortSignal.timeout(5000) });
  let nextId = 0;
  const pending = new Map();
  socket.onmessage = ({ data }) => {
    const reply = JSON.parse(data);
    pending.get(reply.id)?.resolve(reply);
  };
  async function evaluate(expression) {
    const id = ++nextId;
    const result = Promise.withResolvers();
    const timer = setTimeout(
      () => result.reject(new Error("Observer measurement timed out.")),
      30_000,
    );
    pending.set(id, result);
    try {
      socket.send(
        JSON.stringify({
          id,
          method: "Runtime.evaluate",
          params: { expression, awaitPromise: true, returnByValue: true },
        }),
      );
      const message = await result.promise;
      if (message.error || message.result.exceptionDetails)
        throw new Error(
          message.error?.message ??
            message.result.exceptionDetails.exception?.description ??
            message.result.exceptionDetails.text,
        );
      return message.result.result.value;
    } finally {
      clearTimeout(timer);
      pending.delete(id);
    }
  }
  return { browser, evaluate, close: () => socket.close() };
}

try {
  const { browser, evaluate, close } = await connect();
  try {
    for (let attempt = 0; !(await evaluate("Boolean(window.measureObservers)")); attempt += 1) {
      if (attempt > 150) throw new Error("Production probe did not load its workspace module.");
      await delay(100);
    }
    await evaluate('window.measureObservers(0,"async",2,2)');
    const scenarios = [
      { label: "zero", count: 0, type: "async", runs: [] },
      { label: "one-slow-rejecting", count: 1, type: "async", runs: [] },
      { label: "eight-slow-rejecting", count: 8, type: "async", runs: [] },
      { label: "one-sync-cpu", count: 1, type: "sync", runs: [] },
    ];
    for (let round = 0; round < rounds; round += 1) {
      for (let index = 0; index < scenarios.length; index += 1) {
        const scenario = scenarios[(index + round) % scenarios.length];
        scenario.runs.push(
          await evaluate(
            `window.measureObservers(${scenario.count},${JSON.stringify(scenario.type)},${batches},${batchSize})`,
          ),
        );
      }
    }
    const release = await evaluate("window.checkObserverRelease()");
    const report = {
      revision: execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim(),
      browser,
      cpu: cpus()[0]?.model,
      fixture: fixture.description,
      rounds,
      batches,
      batchSize,
      release,
      scenarios: scenarios.map(({ runs, ...scenario }) => ({
        ...scenario,
        command: summarize(runs.flatMap(({ commands }) => commands)),
        burstToSecondFrame: summarize(runs.flatMap(({ frameLatencies }) => frameLatencies)),
        runs: runs.map(({ commands: editTimes, frameLatencies, ...run }) => ({
          ...run,
          command: summarize(editTimes),
          burstToSecondFrame: summarize(frameLatencies),
        })),
      })),
    };
    const json = JSON.stringify(report, null, 2) + "\n";
    if (options.report) writeFileSync(options.report, json);
    console.log(json);
  } finally {
    close();
  }
} finally {
  const exited =
    chrome.exitCode === null && chrome.signalCode === null
      ? once(chrome, "exit")
      : Promise.resolve();
  chrome.kill();
  await exited;
  await new Promise((close) => server.close(close));
  // Both directories are disposable roots created by this invocation.
  for (const [folder, parent, prefix] of [
    [profile, realpathSync(tmpdir()), "sheetcraft-office-observers-"],
    [runRoot, realpathSync(base), "office-observers-run-"],
  ]) {
    const target = realpathSync(folder);
    assert.equal(dirname(target), parent);
    assert.ok(basename(target).startsWith(prefix));
    await rm(target, { recursive: true, maxRetries: 5, retryDelay: 100 });
  }
}
