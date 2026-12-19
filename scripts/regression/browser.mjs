// Optional local production smoke test. See browser.md for prerequisites.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { exerciseGrid } from "./browser-grid.mjs";

const { values } = parseArgs({
  options: {
    "out-dir": { type: "string" },
    "build-dir": { type: "string" },
    benchmark: { type: "string" },
    plugin: { type: "string" },
    clipboard: { type: "boolean" },
    extensions: { type: "boolean" },
    assistant: { type: "boolean" },
    layout: { type: "boolean" },
    automation: { type: "boolean" },
  },
});
if (values.benchmark !== undefined && !/^(ledger|formula|sparse)$/.test(values.benchmark))
  throw new Error("Expected --benchmark ledger, formula or sparse");
const selected = [
  "benchmark",
  "clipboard",
  "extensions",
  "assistant",
  "layout",
  "automation",
].filter((key) => values[key]);
if (selected.length > 1) throw new Error("Run browser scenarios separately");
if (
  values.plugin !== undefined &&
  (!values.benchmark || !/^(off|active|stopped)$/.test(values.plugin))
)
  throw new Error("Expected --plugin off, active or stopped together with --benchmark");
const output = resolve(
  values["out-dir"] ??
    (values.benchmark
      ? "test-results/performance/" + (values.plugin ? values.plugin + "/" : "") + values.benchmark
      : "test-results/regression/" + (selected[0] ?? "browser")),
);
const root = fileURLToPath(new URL("../../apps/web/", import.meta.url));
const host = "127.0.0.1";
const started = Date.now();
const report = {
  startedAt: new Date(started),
  node: process.version,
  platform: process.platform,
  steps: [],
};

function browserPath() {
  const { SHEETCRAFT_BROWSER_PATH, ProgramFiles, LOCALAPPDATA } = process.env;
  const candidates = SHEETCRAFT_BROWSER_PATH
    ? [SHEETCRAFT_BROWSER_PATH]
    : [
        ...[ProgramFiles, process.env["ProgramFiles(x86)"], LOCALAPPDATA]
          .filter(Boolean)
          .flatMap((base) => [
            join(base, "Google/Chrome/Application/chrome.exe"),
            join(base, "Microsoft/Edge/Application/msedge.exe"),
          ]),
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
        "/usr/bin/google-chrome",
        "/usr/bin/microsoft-edge",
        "/usr/bin/chromium",
      ];
  const path = candidates.find((candidate) => existsSync(candidate));
  if (!path)
    throw new Error("Chrome/Edge not found. Set SHEETCRAFT_BROWSER_PATH to its executable.");
  return resolve(path);
}

// Only use the endpoint from this run's fresh profile. No discovery on existing ports.
async function endpoint(profile, child) {
  const file = join(profile, "DevToolsActivePort");
  const deadline = Date.now() + 20_000;
  do {
    if (!child.pid || child.exitCode !== null || child.signalCode !== null)
      throw new Error(`Browser exited during startup (${child.exitCode})`);
    if (existsSync(file)) {
      const match = /^(\d+)\r?\n(\/devtools\/browser\/[\da-f-]+)$/i.exec(
        readFileSync(file, "utf8").trim(),
      );
      if (match) return `ws://${host}:${match[1]}${match[2]}`;
    }
    await delay(50);
  } while (Date.now() < deadline);
  throw new Error("Timed out waiting for the isolated Chrome/Edge profile");
}

function protocol(socket) {
  let sequence = 0;
  const pending = new Map();
  socket.onmessage = ({ data }) => {
    const { id, result, error, method, params } = JSON.parse(data);
    if (method === "Runtime.exceptionThrown") {
      const { exception, text } = params.exceptionDetails;
      report.pageError ??= exception?.description ?? text;
    }
    const call = pending.get(id);
    if (error) call?.reject(new Error(error.message));
    else call?.resolve(result);
  };
  socket.onclose = () => {
    for (const call of pending.values()) call.reject(new Error("Browser connection closed"));
  };
  return async (method, params = {}, sessionId) => {
    if (socket.readyState !== WebSocket.OPEN) throw new Error("Browser connection unavailable");
    const id = ++sequence;
    const call = Promise.withResolvers();
    pending.set(id, call);
    const timeout = setTimeout(
      () => call.reject(new Error(`Timed out: ${method}`)),
      values.benchmark ? 120_000 : 15_000,
    );
    try {
      socket.send(JSON.stringify({ id, method, params, sessionId }));
      return await call.promise;
    } finally {
      clearTimeout(timeout);
      pending.delete(id);
    }
  };
}

async function run() {
  if (typeof WebSocket !== "function" || !Promise.withResolvers)
    throw new Error("The optional browser regression requires Node.js 22.12+.");
  const binary = browserPath();
  const outDir = values["build-dir"] ? resolve(values["build-dir"]) : join(root, "dist");
  if (!existsSync(join(outDir, "index.html"))) throw new Error("Run bun run build first.");
  const { preview } = await import("vite");
  let scenario;
  if (values.benchmark)
    scenario = (await import("../performance/office-browser.mjs")).prepareBenchmark(
      values.benchmark,
      report,
      values.plugin,
      outDir,
    );
  if (values.extensions)
    scenario = (await import("./browser-extensions.mjs")).prepareExtensionTest(outDir);
  if (values.assistant) scenario = (await import("./browser-assistant.mjs")).prepareAssistantTest();
  if (values.automation)
    scenario = (await import("./browser-automation.mjs")).prepareAutomationTest();
  if (values.layout) scenario = (await import("./browser-layout.mjs")).prepareLayoutTest();
  let server, child, socket, send, page;
  const profile = mkdtempSync(join(tmpdir(), "sheetcraft-regression-"));
  function interrupt() {
    void server?.close();
    child?.kill();
  }
  process.once("SIGINT", interrupt);
  process.once("SIGTERM", interrupt);
  try {
    server = await preview({
      root,
      configFile: false,
      envDir: false,
      build: { outDir },
      plugins: scenario ? [scenario.plugin] : [],
      preview: {
        host,
        port: 0,
        open: false,
        cors: false,
        headers: {
          "Content-Security-Policy":
            "default-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; connect-src 'self' blob:" +
            (scenario?.scriptHash ? "; script-src 'self' blob: " + scenario.scriptHash : ""),
        },
      },
    });
    const { port } = server.httpServer.address();
    child = spawn(
      binary,
      [
        "--headless=new",
        `--user-data-dir=${profile}`,
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-sync",
        "--disable-extensions",
        "--disable-background-networking",
        "--disable-component-update",
        "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
        "--proxy-server=http://blocked.invalid:1",
        `--proxy-bypass-list=<-loopback>;${host}:${port}`,
        "--remote-debugging-port=0",
        `--remote-debugging-address=${host}`,
        "about:blank",
      ],
      { stdio: "ignore", windowsHide: true },
    );
    await once(child, "spawn");
    socket = new WebSocket(await endpoint(profile, child));
    await once(socket, "open", { signal: AbortSignal.timeout(10_000) });
    send = protocol(socket);
    report.browser = (await send("Browser.getVersion")).product;
    const { targetId } = await send("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
    page = (method, params) => send(method, params, sessionId);
    await page("Runtime.enable");
    const run = values.clipboard
      ? (await import("./browser-clipboard.mjs")).exerciseClipboard
      : (scenario?.run ?? exerciseGrid);
    await run(page, `http://${host}:${port}/`, report);
    if (report.pageError) throw new Error(report.pageError);
  } catch (error) {
    if (page) {
      try {
        const { data } = await page("Page.captureScreenshot", { format: "png" });
        writeFileSync(join(output, "failure.png"), data, "base64");
        report.screenshot = "failure.png";
      } catch (captureError) {
        report.screenshotError = captureError.message;
      }
    }
    throw error;
  } finally {
    if (send) await send("Browser.close").catch(() => {});
    socket?.close();
    if (child?.pid && child.exitCode === null && child.signalCode === null) {
      const exited = once(child, "exit");
      const timeout = setTimeout(() => child.kill("SIGKILL"), 3000);
      await exited;
      clearTimeout(timeout);
    }
    await server?.close();
    process.off("SIGINT", interrupt);
    process.off("SIGTERM", interrupt);
    rmSync(profile, { recursive: true, force: true, maxRetries: 8 });
  }
}

mkdirSync(output, { recursive: true });
try {
  await run();
  report.status = "passed";
} catch (error) {
  report.status = "failed";
  report.error = error.stack;
  process.exitCode = 1;
  console.error(error.message);
} finally {
  report.durationMs = Date.now() - started;
  const file = join(output, "report.json");
  writeFileSync(file, JSON.stringify(report, null, 2) + "\n");
  console.log(`Browser regression ${report.status}: ${file}`);
}
