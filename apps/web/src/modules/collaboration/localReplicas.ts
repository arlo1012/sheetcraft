const REPLICA_PREFIX = "sheetcraft.collaboration.replica:";
const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

export type LocalReplicaIdentity = Readonly<{ tenantId: string; actorId: string }>;

export function normalizedService(baseUrl: string): string {
  const url = new URL(baseUrl.trim());
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw new TypeError("Invalid collaboration service URL.");
  return url.href.replace(/\/$/, "");
}

function replicaKey(baseUrl: string, tenantId: string, actorId: string): string {
  return REPLICA_PREFIX + JSON.stringify([normalizedService(baseUrl), tenantId, actorId]);
}

export function findLocalReplica(
  baseUrl: string,
  tenantId: string,
  actorId: string,
): string | undefined {
  if (!ID.test(tenantId) || !ID.test(actorId)) return undefined;
  const id = localStorage.getItem(replicaKey(baseUrl, tenantId, actorId));
  return id && ID.test(id) ? id : undefined;
}

export function identifyReplica(baseUrl: string, tenantId: string, actorId: string): string {
  const existing = findLocalReplica(baseUrl, tenantId, actorId);
  if (existing) return existing;
  const id = crypto.randomUUID();
  localStorage.setItem(replicaKey(baseUrl, tenantId, actorId), id);
  return id;
}

/** List only identity metadata. The journal is read after explicit local selection. */
export function listLocalReplicaIdentities(baseUrl: string): LocalReplicaIdentity[] {
  const service = normalizedService(baseUrl);
  const matches: LocalReplicaIdentity[] = [];
  for (let index = 0; index < localStorage.length; index += 1) {
    const stored = localStorage.key(index);
    if (!stored?.startsWith(REPLICA_PREFIX)) continue;
    let fields: unknown;
    try {
      fields = JSON.parse(stored.slice(REPLICA_PREFIX.length));
    } catch {
      continue;
    }
    if (!Array.isArray(fields) || fields.length !== 3) continue;
    const [url, tenantId, actorId] = fields;
    if (
      url !== service ||
      typeof tenantId !== "string" ||
      typeof actorId !== "string" ||
      !findLocalReplica(service, tenantId, actorId)
    )
      continue;
    matches.push({ tenantId, actorId });
  }
  return matches.sort(
    (left, right) =>
      left.tenantId.localeCompare(right.tenantId) || left.actorId.localeCompare(right.actorId),
  );
}
