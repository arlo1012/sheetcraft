import { setTimeout as delay } from "node:timers/promises";

// Runs in the isolated regression browser. Seed before loading the application so
// startup includes IndexedDB read, snapshot validation and the initial render.
async function seed() {
  const snapshot = await (await fetch("/office.json")).json();
  const request = indexedDB.open("sheetcraft-workbook", 1);
  request.onupgradeneeded = () => request.result.createObjectStore("workbooks");
  await new Promise((resolve, reject) => {
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve();
  });
  const db = request.result;
  const tx = db.transaction("workbooks", "readwrite");
  const meta = { revision: 1, savedAt: Date.now() };
  const store = tx.objectStore("workbooks");
  store.add({ ...meta, snapshot }, "current");
  store.add({ ...meta, historyCheckedAt: meta.savedAt }, "current:meta");
  await new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
  });
  db.close();
}

export function serveFixture(json) {
  return {
    name: "local-workbook-fixture",
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.url === "/seed.html") {
          res.setHeader("Content-Type", "text/html");
          res.end("<title>Fixture</title>");
        } else if (req.url === "/office.json") {
          res.setHeader("Content-Type", "application/json");
          res.end(json);
        } else next();
      });
    },
  };
}

export async function seedFixture(send, url, evaluate) {
  await send("Page.navigate", { url: url + "seed.html" });
  const deadline = Date.now() + 10000;
  while (!(await evaluate("document.title === 'Fixture'").catch(() => false))) {
    if (Date.now() > deadline) throw new Error("Seed page did not load");
    await delay(50);
  }
  await evaluate(`(${seed})()`);
}
