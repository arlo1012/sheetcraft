// One temporary profile per run. Only the loopback fixtures supplied by the caller bypass the proxy.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const host = "127.0.0.1";

export function browserPath() {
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

function protocol(socket, report, timeoutMs) {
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
    const timeout = setTimeout(() => call.reject(new Error(`Timed out: ${method}`)), timeoutMs);
    try {
      socket.send(JSON.stringify({ id, method, params, sessionId }));
      return await call.promise;
    } finally {
      clearTimeout(timeout);
      pending.delete(id);
    }
  };
}

export async function launchBrowser({
  binary = browserPath(),
  ports,
  report = {},
  timeoutMs = 15_000,
  preciseHeapProbe = false,
}) {
  if (!ports.length || ports.some((p) => !Number.isInteger(p) || p < 1 || p > 65535)) {
    throw new Error("Provide the listening ports of the local browser fixtures.");
  }
  if (typeof preciseHeapProbe !== "boolean") {
    throw new TypeError("preciseHeapProbe must be a boolean.");
  }
  const profile = mkdtempSync(join(realpathSync(tmpdir()), "sheetcraft-regression-"));
  let child, socket, send;
  const interrupt = () => child?.kill();
  process.once("SIGINT", interrupt);
  process.once("SIGTERM", interrupt);

  async function close() {
    try {
      if (send) await send("Browser.close").catch(() => {});
      socket?.close();
      if (child?.pid && child.exitCode === null && child.signalCode === null) {
        const exited = once(child, "exit");
        const timeout = setTimeout(() => child.kill("SIGKILL"), 3000);
        await exited;
        clearTimeout(timeout);
      }
    } finally {
      process.off("SIGINT", interrupt);
      process.off("SIGTERM", interrupt);
      assert.equal(realpathSync(profile), profile, "Unexpected test profile path");
      rmSync(profile, { recursive: true, force: true, maxRetries: 8 });
    }
  }

  try {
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
        `--proxy-bypass-list=<-loopback>;${ports.map((port) => `${host}:${port}`).join(";")}`,
        "--remote-debugging-port=0",
        `--remote-debugging-address=${host}`,
        ...(preciseHeapProbe
          ? ["--enable-precise-memory-info", "--js-flags=--expose-gc --max-old-space-size=1280"]
          : []),
        "about:blank",
      ],
      { stdio: "ignore", windowsHide: true },
    );
    await once(child, "spawn");
    socket = new WebSocket(await endpoint(profile, child));
    await once(socket, "open", { signal: AbortSignal.timeout(10_000) });
    send = protocol(socket, report, timeoutMs);
    report.browser = (await send("Browser.getVersion")).product;
  } catch (error) {
    await close();
    throw error;
  }

  async function targets() {
    return (await send("Target.getTargets")).targetInfos;
  }

  async function newPage() {
    const { targetId } = await send("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
    const page = (method, params) => send(method, params, sessionId);
    await page("Runtime.enable");
    async function evaluate(expression) {
      const { result, exceptionDetails } = await page("Runtime.evaluate", {
        expression,
        awaitPromise: true,
        returnByValue: true,
      });
      if (exceptionDetails)
        throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
      return result.value;
    }
    async function closePage() {
      await send("Target.closeTarget", { targetId });
      // Continue offline emulation until Chrome has actually discarded the target.
      for (let attempt = 0; attempt < 50; attempt++) {
        if (!(await targets()).some((target) => target.targetId === targetId)) return;
        await delay(50);
      }
      throw new Error("Chrome did not close the test page.");
    }
    return { send: page, evaluate, close: closePage };
  }
  async function processIds() {
    const { processInfo } = await send("SystemInfo.getProcessInfo");
    const ids = [...new Set(processInfo.map(({ id }) => id))];
    assert.ok(
      ids.includes(child.pid) && ids.every((id) => Number.isSafeInteger(id) && id > 0),
      "Unexpected Chromium process list",
    );
    return ids;
  }
  return { version: report.browser, newPage, targets, processIds, close };
}
