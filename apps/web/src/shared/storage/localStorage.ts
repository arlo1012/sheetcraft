// Browsers can deny access to the storage property itself.
export function getLocalStorage(): Storage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

// Distinguish a fresh installation from an identical package removed in another
// tab, even if both storage events are still queued. Persist it with the data.
export function createStorageRevision(): string {
  return crypto.getRandomValues(new Uint32Array(4)).join("-");
}

// Each participating tab must compare its expected record and write inside
// this short callback. Never hold the lock during a download or worker startup.
export async function withLocalStorageLock(
  key: string,
  signal: AbortSignal | undefined,
  commit: () => void,
) {
  const locks = globalThis.navigator?.locks;
  const apply = () => {
    signal?.throwIfAborted();
    commit();
  };
  // An older browser can still recheck the record. A rejected lock is a failure.
  if (!locks) return apply();
  await locks.request(key, signal ? { signal } : {}, apply);
}
