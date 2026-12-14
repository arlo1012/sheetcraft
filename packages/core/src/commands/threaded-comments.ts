import {
  cloneCellThreadedComments,
  cloneWorkbookPerson,
  getCellThreadedComments,
  getWorkbookPerson,
  normalizeCellThreadedComments,
  normalizeWorkbookPersons,
  setCellThreadedComments,
  upsertWorkbookPerson,
  type CellAddress,
  type CellRange,
  type CellThreadedComment,
  type Workbook,
  type WorkbookPerson,
} from "../workbook.js";
import type { SetCellThreadedCommentsCommand } from "./contracts.js";
import {
  assertCellAddress,
  assertCellRange,
  getSheetOrThrow,
  invalidCommandPayload,
  normalizeRange,
  validateCommandPayload,
} from "./helpers.js";

function validateRemovedPersonIds(
  removedPersonIds: readonly string[] | undefined,
  upsertedPersons: readonly WorkbookPerson[] | undefined,
): string[] {
  if (removedPersonIds === undefined) return [];
  if (!Array.isArray(removedPersonIds)) {
    throw invalidCommandPayload(
      "removedPersonIds",
      removedPersonIds,
      "Removed person IDs must be an array.",
    );
  }
  const upsertedIds = new Set((upsertedPersons ?? []).map((person) => person.id));
  const seen = new Set<string>();
  return removedPersonIds.map((personId, index) => {
    if (typeof personId !== "string" || !personId.trim()) {
      throw invalidCommandPayload(
        `removedPersonIds.${index}`,
        personId,
        "Removed person ID must be a non-empty string.",
      );
    }
    const normalized = personId.trim();
    if (seen.has(normalized)) {
      throw invalidCommandPayload(
        `removedPersonIds.${index}`,
        personId,
        "Removed person IDs must be unique.",
      );
    }
    if (upsertedIds.has(normalized)) {
      throw invalidCommandPayload(
        `removedPersonIds.${index}`,
        personId,
        `Person "${normalized}" cannot be both upserted and removed.`,
      );
    }
    seen.add(normalized);
    return normalized;
  });
}

export function createSetCellThreadedCommentCommand(
  workbook: Workbook,
  sheetId: string,
  address: CellAddress,
  threadedComments: readonly CellThreadedComment[] | null,
  persons?: readonly WorkbookPerson[],
): SetCellThreadedCommentsCommand {
  getSheetOrThrow(workbook, sheetId);
  return createSetCellThreadedCommentsCommand(sheetId, [{ address, threadedComments }], persons);
}

export function createSetCellThreadedCommentsCommand(
  sheetId: string,
  changes: readonly {
    address: CellAddress;
    threadedComments: readonly CellThreadedComment[] | null;
  }[],
  persons?: readonly WorkbookPerson[],
): SetCellThreadedCommentsCommand {
  const normalizedPersons =
    persons !== undefined
      ? validateCommandPayload("persons", persons, () => normalizeWorkbookPersons(persons))
      : undefined;
  if (!Array.isArray(changes) || (changes.length === 0 && !normalizedPersons?.length)) {
    throw new TypeError("Cell threaded comment changes must not be empty.");
  }
  const addresses = new Set<string>();
  return {
    type: "setCellThreadedComments",
    sheetId,
    changes: changes.map((change, index) => {
      assertCellAddress(change.address);
      const key = `${change.address.row}:${change.address.column}`;
      if (addresses.has(key)) {
        throw new TypeError("Cell threaded comment changes must not repeat an address.");
      }
      addresses.add(key);
      return {
        address: { ...change.address },
        threadedComments:
          validateCommandPayload(`changes.${index}.threadedComments`, change.threadedComments, () =>
            normalizeCellThreadedComments(change.threadedComments),
          ) ?? null,
      };
    }),
    ...(normalizedPersons ? { persons: normalizedPersons } : {}),
  };
}

/** Clears existing threaded comments in a range with one history entry. */
export function createClearCellThreadedCommentsCommand(
  workbook: Workbook,
  sheetId: string,
  range: CellRange,
): SetCellThreadedCommentsCommand | null {
  const normalizedRange = normalizeRange(range);
  assertCellRange(normalizedRange);
  const sheet = getSheetOrThrow(workbook, sheetId);
  const changes = [...sheet.cells].flatMap(([key, cell]) => {
    if (!cell.threadedComments?.length) return [];
    const separator = key.indexOf(":");
    const address = {
      row: Number(key.slice(0, separator)),
      column: Number(key.slice(separator + 1)),
    };
    return address.row >= normalizedRange.start.row &&
      address.row <= normalizedRange.end.row &&
      address.column >= normalizedRange.start.column &&
      address.column <= normalizedRange.end.column
      ? [{ address, threadedComments: null }]
      : [];
  });
  return changes.length ? createSetCellThreadedCommentsCommand(sheetId, changes) : null;
}

export function applySetCellThreadedCommentsCommand(
  workbook: Workbook,
  command: SetCellThreadedCommentsCommand,
): SetCellThreadedCommentsCommand | null {
  const sheet = getSheetOrThrow(workbook, command.sheetId);
  const persons =
    command.persons !== undefined
      ? validateCommandPayload("persons", command.persons, () =>
          normalizeWorkbookPersons(command.persons),
        )
      : undefined;
  const removedPersonIds = validateRemovedPersonIds(command.removedPersonIds, persons);
  if (
    !Array.isArray(command.changes) ||
    (command.changes.length === 0 && !persons?.length && removedPersonIds.length === 0)
  ) {
    throw new TypeError("Cell threaded comment changes must not be empty.");
  }
  const addresses = new Set<string>();
  const changes = command.changes.map((change) => {
    assertCellAddress(change.address);
    const key = `${change.address.row}:${change.address.column}`;
    if (addresses.has(key)) {
      throw new TypeError("Cell threaded comment changes must not repeat an address.");
    }
    addresses.add(key);
    return {
      address: { ...change.address },
      threadedComments: validateCommandPayload("threadedComments", change.threadedComments, () =>
        normalizeCellThreadedComments(change.threadedComments),
      ),
    };
  });

  const inverseChanges: SetCellThreadedCommentsCommand["changes"] = [];
  for (const change of changes) {
    const previous =
      cloneCellThreadedComments(getCellThreadedComments(sheet, change.address)) ?? null;
    if (setCellThreadedComments(sheet, change.address, change.threadedComments)) {
      inverseChanges.unshift({ address: { ...change.address }, threadedComments: previous });
    }
  }

  const previousPersons: WorkbookPerson[] = [];
  const addedPersonIds: string[] = [];
  for (const person of persons ?? []) {
    const previous = getWorkbookPerson(workbook, person.id);
    const previousClone = previous ? cloneWorkbookPerson(previous) : undefined;
    if (upsertWorkbookPerson(workbook, person)) {
      if (previousClone) previousPersons.push(previousClone);
      else addedPersonIds.push(person.id);
    }
  }

  if (removedPersonIds.length > 0 && workbook.persons?.length) {
    const removeSet = new Set(removedPersonIds);
    const remaining: WorkbookPerson[] = [];
    for (const existing of workbook.persons) {
      if (removeSet.has(existing.id)) {
        previousPersons.push(cloneWorkbookPerson(existing));
      } else {
        remaining.push(existing);
      }
    }
    if (remaining.length > 0) workbook.persons = remaining;
    else delete workbook.persons;
  }

  if (inverseChanges.length === 0 && previousPersons.length === 0 && addedPersonIds.length === 0) {
    return null;
  }
  return {
    type: "setCellThreadedComments",
    sheetId: command.sheetId,
    changes: inverseChanges,
    ...(previousPersons.length > 0 ? { persons: previousPersons } : {}),
    ...(addedPersonIds.length > 0 ? { removedPersonIds: addedPersonIds } : {}),
  };
}
