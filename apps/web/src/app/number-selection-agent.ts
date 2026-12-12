import type { createWorkspaceExtensions } from "./workspace-extensions";

type Extensions = ReturnType<typeof createWorkspaceExtensions>;
type Grant = ReturnType<Extensions["openNumberSelection"]>;

export type NumberSelectionRequest =
  | { version: 1; method: "readNumbers" }
  | { version: 1; method: "previewTruncate"; revision: number };

function parseRequest(input: string): NumberSelectionRequest | undefined {
  if (typeof input !== "string" || input.length > 1024) return;
  let request: unknown;
  try {
    request = JSON.parse(input);
  } catch {
    return;
  }
  if (!request || typeof request !== "object" || Array.isArray(request)) return;
  const { version, method, revision } = request as Record<string, unknown>;
  const keys = Object.keys(request);
  if (version !== 1 || !keys.includes("version") || !keys.includes("method")) return;
  if (method === "readNumbers" && keys.length === 2) return { version, method };
  if (
    method === "previewTruncate" &&
    keys.length === 3 &&
    keys.includes("revision") &&
    typeof revision === "number" &&
    Number.isSafeInteger(revision) &&
    revision >= 0
  )
    return { version, method, revision };
}

/** Bind once per explicit host grant. Never look up a newer selection on behalf of an old caller. */
export function createNumberSelectionHandler({ readNumbers, previewTruncate }: Grant["tools"]) {
  return (input: string): string => {
    const request = parseRequest(input);
    if (!request) return JSON.stringify({ version: 1, ok: false, error: "invalid-request" });
    try {
      if (request.method === "readNumbers") {
        const { revision, cells } = readNumbers();
        return JSON.stringify({ version: 1, ok: true, revision, cells });
      }
      const plan = previewTruncate(request.revision);
      return JSON.stringify({
        version: 1,
        ok: true,
        revision: request.revision,
        changes: plan?.changes ?? [],
      });
    } catch (error) {
      // Neither host exceptions nor approval identifiers belong on the agent channel.
      const reason = error instanceof Error ? error.message : "";
      return JSON.stringify({
        version: 1,
        ok: false,
        error: reason === "expired" || reason === "stale" ? reason : "unavailable",
      });
    }
  };
}
