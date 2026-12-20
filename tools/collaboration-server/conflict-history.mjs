export const ARCHIVED_STORAGE_VERSION = 2;
export const AGGREGATE_STORAGE_VERSION = 3;
const HISTORY_VERSION = 1;
export const HISTORY_LIMITS = Object.freeze({
  groups: 1024,
  candidates: 4096,
  bytes: 2 * 1024 * 1024,
});
export const MAX_ARCHIVED_DOCUMENT_BYTES = 16 * 1024 * 1024;

export class ConflictHistoryError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

const text = (value) => typeof value === "string" && value.length > 0;

function validValue(value) {
  return (
    value?.kind === "blank" ||
    (value?.kind === "formula" && text(value.source)) ||
    (value?.kind === "literal" &&
      (typeof value.value === "string" ||
        typeof value.value === "boolean" ||
        Number.isFinite(value.value)))
  );
}

function validPosition(value) {
  return (
    value === null ||
    (Number.isSafeInteger(value?.row) &&
      value.row >= 0 &&
      value.row < 1048576 &&
      Number.isSafeInteger(value.column) &&
      value.column >= 0 &&
      value.column < 16384)
  );
}

export function readConflictHistory(state) {
  const history = state.conflictHistory;
  if (state.version === AGGREGATE_STORAGE_VERSION && history === undefined) return undefined;
  if (state.version !== ARCHIVED_STORAGE_VERSION && state.version !== AGGREGATE_STORAGE_VERSION) {
    if (history !== undefined) throw new ConflictHistoryError("invalid-conflict-history");
    return undefined;
  }
  if (!history || history.version !== HISTORY_VERSION)
    throw new ConflictHistoryError("unsupported-version");
  if (
    !Array.isArray(history.records) ||
    !history.records.length ||
    history.records.length > HISTORY_LIMITS.groups ||
    Buffer.byteLength(JSON.stringify(history), "utf8") > HISTORY_LIMITS.bytes ||
    new Set(history.records.map((record) => record?.id)).size !== history.records.length
  )
    throw new ConflictHistoryError("invalid-conflict-history");
  let candidates = 0;
  for (const record of history.records) {
    if (
      !record ||
      ![record.id, record.baselineId, record.sheetId, record.sheetName].every(text) ||
      !Number.isSafeInteger(record.checkpointCursor) ||
      record.checkpointCursor < 0 ||
      !Number.isSafeInteger(record.archivedRevision) ||
      record.archivedRevision < 2 ||
      !validPosition(record.address) ||
      typeof record.sourceDeleted !== "boolean" ||
      !Array.isArray(record.candidates) ||
      !record.candidates.length
    )
      throw new ConflictHistoryError("invalid-conflict-history");
    candidates += record.candidates.length;
    if (
      candidates > HISTORY_LIMITS.candidates ||
      new Set(record.candidates.map((candidate) => candidate?.id)).size !==
        record.candidates.length ||
      record.candidates.some(
        (candidate) =>
          !candidate ||
          ![candidate.id, candidate.actorId, candidate.replicaId].every(text) ||
          !validValue(candidate.value),
      )
    )
      throw new ConflictHistoryError("invalid-conflict-history");
  }
  return history;
}

function archivedValue(content) {
  if (content === null) return { kind: "blank" };
  if (content?.kind === "literal") return { kind: "literal", value: content.value };
  if (content?.kind === "formula") return { kind: "formula", source: content.formula.source };
  throw new ConflictHistoryError("invalid-conflict-history");
}

export function extendConflictHistory(state, projection, limits) {
  const existing = readConflictHistory(state);
  if (!projection.resolvedConflicts.length) return existing;
  const groups = new Map(existing?.records.map((record) => [record.id, record]));
  for (const { target, location, candidates } of projection.resolvedConflicts) {
    const id = JSON.stringify([
      state.baseline.id,
      state.checkpointCursor,
      target.sheetId,
      target.row.operationId,
      target.row.offset,
      target.column,
    ]);
    if (groups.has(id)) continue;
    groups.set(id, {
      id,
      baselineId: state.baseline.id,
      checkpointCursor: state.checkpointCursor,
      archivedRevision: state.revision + 1,
      sheetId: target.sheetId,
      sheetName: projection.workbook.sheets.get(target.sheetId).name,
      address: location?.address ?? null,
      sourceDeleted: location?.deleted !== false,
      candidates: candidates.map(({ id, actorId, replicaId, content }) => ({
        id,
        actorId,
        replicaId,
        value: archivedValue(content),
      })),
    });
  }
  const history = { version: HISTORY_VERSION, records: [...groups.values()] };
  const totalCandidates = history.records.reduce(
    (count, record) => count + record.candidates.length,
    0,
  );
  if (
    history.records.length > limits.groups ||
    totalCandidates > limits.candidates ||
    Buffer.byteLength(JSON.stringify(history), "utf8") > limits.bytes
  )
    throw new ConflictHistoryError("conflict-history-limit");
  return history;
}

export function assertArchivedDocumentSize(state) {
  if (
    (state.version === ARCHIVED_STORAGE_VERSION ||
      (state.version === AGGREGATE_STORAGE_VERSION && state.conflictHistory !== undefined)) &&
    Buffer.byteLength(JSON.stringify(state), "utf8") > MAX_ARCHIVED_DOCUMENT_BYTES
  )
    throw new ConflictHistoryError("archived-document-limit");
}
