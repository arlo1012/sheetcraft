import { randomUUID } from "node:crypto";
import { mkdir, open, readFile, rename, unlink } from "node:fs/promises";
import { resolve } from "node:path";

const encode = (id) => Buffer.from(id, "utf8").toString("base64url");

/** One process owns the directory. A document update is serialized through its atomic file write. */
export function createFileStorage(root) {
  const directory = resolve(root);
  const pending = new Map();

  function paths(tenantId, documentId) {
    const tenant = resolve(directory, encode(tenantId));
    return { tenant, document: resolve(tenant, `${encode(documentId)}.json`) };
  }

  async function read(tenantId, documentId) {
    const { document } = paths(tenantId, documentId);
    try {
      return JSON.parse(await readFile(document, "utf8"));
    } catch (error) {
      if (error.code === "ENOENT") return undefined;
      throw error;
    }
  }

  async function write(tenantId, documentId, state) {
    const { tenant, document } = paths(tenantId, documentId);
    await mkdir(tenant, { recursive: true, mode: 0o700 });
    const temporary = `${document}.${randomUUID()}.tmp`;
    const file = await open(temporary, "wx", 0o600);
    try {
      try {
        await file.writeFile(JSON.stringify(state));
        await file.sync();
      } finally {
        await file.close();
      }
      await rename(temporary, document);
    } catch (error) {
      await unlink(temporary).catch(() => {});
      throw error;
    }
  }

  return {
    read,
    update(tenantId, documentId, change) {
      const key = paths(tenantId, documentId).document;
      const previous = pending.get(key) ?? Promise.resolve();
      const result = previous.then(async () => {
        const current = await read(tenantId, documentId);
        const { state, response } = await change(current);
        if (state && state !== current) await write(tenantId, documentId, state);
        return response;
      });
      const settled = result.then(
        () => undefined,
        () => undefined,
      );
      pending.set(key, settled);
      void settled.then(() => {
        if (pending.get(key) === settled) pending.delete(key);
      });
      return result;
    },
  };
}
