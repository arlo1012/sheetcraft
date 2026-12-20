import {
  fetchReleaseAsset,
  isReleaseDigest,
  isReleaseVersion,
  verifyReleaseDigest,
} from "../../shared/extensions/release-assets";
import { emptyDictionary, type WordDictionary, type WordIssue } from "./proofreading";

export type ProofreadingRelease = Readonly<{
  id: "sheetcraft.proofreading";
  version: string;
  apiVersion: 1;
  dictionaryVersion: 3;
  dependencies: string[];
  permissions: string[];
  entry: string;
  sha256: string;
}>;

export type ScanResult = { issues: WordIssue[]; truncated: boolean };
type Text = { text: string };

const permissions = ["review.text", "review.dictionary"];

export function validateRelease(value: unknown): ProofreadingRelease {
  const manifest = value as Partial<ProofreadingRelease> | null;
  if (
    !manifest ||
    manifest.id !== "sheetcraft.proofreading" ||
    manifest.apiVersion !== 1 ||
    manifest.dictionaryVersion !== 3 ||
    !isReleaseVersion(manifest.version) ||
    !isReleaseDigest(manifest.sha256) ||
    manifest.entry !== `proofreading-${manifest.version}-${manifest.sha256.slice(0, 12)}.js`
  )
    throw new Error("incompatible-release");
  if (
    !Array.isArray(manifest.permissions) ||
    manifest.permissions.length !== permissions.length ||
    !permissions.every((key) => manifest.permissions!.includes(key))
  )
    throw new Error("permission-change");
  // The only supported standalone algorithm has no runtime dependencies.
  if (!Array.isArray(manifest.dependencies)) throw new Error("incompatible-release");
  if (manifest.dependencies.includes(manifest.id)) throw new Error("dependency-cycle");
  if (manifest.dependencies.length) throw new Error("missing-dependency");
  return Object.freeze({
    ...manifest,
    permissions: [...permissions],
    dependencies: [],
  }) as ProofreadingRelease;
}

export async function checkProofreadingRelease(signal: AbortSignal) {
  const raw = await fetchReleaseAsset("proofreading", "release.json", signal, 8192);
  return validateRelease(JSON.parse(new TextDecoder().decode(raw)));
}

function checkedIssues(result: ScanResult, cells: readonly Text[]): ScanResult {
  if (
    !result ||
    typeof result.truncated !== "boolean" ||
    !Array.isArray(result.issues) ||
    result.issues.length > 2000
  )
    throw new Error("invalid-result");
  const ids = new Set<string>();
  const ends = new Map<number, number>();
  for (const issue of result.issues) {
    const text = cells[issue.cell]?.text;
    if (
      !Number.isInteger(issue.cell) ||
      text === undefined ||
      !Number.isInteger(issue.start) ||
      !Number.isInteger(issue.end) ||
      issue.start < (ends.get(issue.cell) ?? 0) ||
      issue.end > text.length ||
      issue.end <= issue.start ||
      text.slice(issue.start, issue.end) !== issue.word ||
      typeof issue.replacement !== "string" ||
      issue.replacement.length > 32767 ||
      typeof issue.id !== "string" ||
      ids.has(issue.id) ||
      !["mistakes", "sensitive", "terms", "people"].includes(issue.kind)
    )
      throw new Error("invalid-result");
    ids.add(issue.id);
    ends.set(issue.cell, issue.end);
  }
  return result;
}

function scanner(worker: Worker) {
  let requestId = 0;
  let cancel: (() => void) | undefined;
  let closed = false;
  function stop() {
    if (closed) return;
    closed = true;
    cancel?.();
    worker.terminate();
  }
  async function scan(cells: readonly Text[], dictionary: WordDictionary) {
    if (closed) throw new Error("inactive");
    cancel?.();
    const id = ++requestId;
    return new Promise<ScanResult>((resolve, reject) => {
      const fail = () => finish();
      const timeout = setTimeout(() => {
        if (cancel === fail) stop();
      }, 15_000);
      function finish(result?: ScanResult) {
        if (cancel !== fail) return;
        clearTimeout(timeout);
        cancel = undefined;
        worker.onerror = worker.onmessageerror = worker.onmessage = null;
        if (!result) reject(new Error("scan-failed"));
        else resolve(result);
      }
      cancel = fail;
      worker.onerror = worker.onmessageerror = fail;
      worker.onmessage = ({ data }) => {
        if (id !== requestId || data?.id !== id) return;
        try {
          finish(checkedIssues(data.result, cells));
        } catch {
          fail();
        }
      };
      try {
        worker.postMessage({ id, cells: cells.map(({ text }) => ({ text })), dictionary });
      } catch {
        fail();
      }
    });
  }
  return { scan, stop };
}

export type ProofreadingScanner = ReturnType<typeof scanner>;

export async function startProofreadingRelease(release: ProofreadingRelease, signal: AbortSignal) {
  const checked = validateRelease(release);
  const bytes = await fetchReleaseAsset("proofreading", checked.entry, signal, 256 * 1024);
  await verifyReleaseDigest(bytes, checked.sha256, signal);
  const source = URL.createObjectURL(new Blob([bytes], { type: "text/javascript" }));
  try {
    const staged = scanner(new Worker(source, { name: "sheetcraft.proofreading" }));
    signal.addEventListener("abort", staged.stop, { once: true });
    try {
      const probe = await staged.scan([{ text: "再接再励" }], emptyDictionary());
      if (probe.issues[0]?.replacement !== "再接再厉") throw new Error("probe-failed");
      signal.throwIfAborted();
      return staged;
    } catch (error) {
      staged.stop();
      throw error;
    } finally {
      signal.removeEventListener("abort", staged.stop);
    }
  } finally {
    URL.revokeObjectURL(source);
  }
}
