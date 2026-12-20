export function isReleaseVersion(value: unknown): value is string {
  return typeof value === "string" && /^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(value);
}

export function isReleaseDigest(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
}

// Only the site operator's fixed release directories and single-file assets are accepted.
export async function fetchReleaseAsset(
  directory: "proofreading" | "office-palette",
  entry: string,
  signal: AbortSignal,
  limit: number,
): Promise<ArrayBuffer> {
  if (!/^[a-z0-9][a-z0-9.-]*$/.test(entry)) throw new Error("incompatible-release");
  const base = new URL(import.meta.env.BASE_URL, location.href);
  const url = new URL(`extensions/${directory}/${entry}`, base);
  if (url.origin !== location.origin) throw new Error("unexpected-origin");
  signal.throwIfAborted();
  const response = await fetch(url, {
    redirect: "error",
    credentials: "omit",
    cache: "no-store",
    signal,
  });
  if (
    !response.ok ||
    response.redirected ||
    (response.url && response.url !== url.href) ||
    Number(response.headers.get("Content-Length")) > limit
  ) {
    void response.body?.cancel().catch(() => {});
    throw new Error("release-unavailable");
  }

  const reader = response.body?.getReader();
  if (!reader) throw new Error("invalid-size");
  const bytes = new Uint8Array(limit);
  let length = 0;
  try {
    while (true) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      if (length + value.byteLength > limit) throw new Error("invalid-size");
      bytes.set(value, length);
      length += value.byteLength;
    }
  } catch (error) {
    void reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
  if (!length) throw new Error("invalid-size");
  return bytes.slice(0, length).buffer;
}

export async function verifyReleaseDigest(
  bytes: ArrayBuffer,
  expected: string,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  signal.throwIfAborted();
  const sha256 = Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
  if (sha256 !== expected) throw new Error("integrity-mismatch");
}
