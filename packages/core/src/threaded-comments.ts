import { isCellTextBoundary } from "./text-font-runs.js";

export type WorkbookPerson = {
  id: string;
  displayName: string;
  userId?: string;
  providerId?: string;
};

export type ThreadedCommentMention = {
  mentionpersonId: string;
  mentionId: string;
  startIndex: number;
  length: number;
};

export type CellThreadedComment = {
  id: string;
  parentId?: string;
  personId: string;
  text: string;
  createdAt: string;
  done?: boolean;
  mentions?: ThreadedCommentMention[];
};

const MAX_IDENTIFIER_LENGTH = 255;
const MAX_COMMENT_TEXT_LENGTH = 32_767;
const MAX_TIMESTAMP_LENGTH = 64;

const PERSON_KEYS = new Set(["id", "displayName", "userId", "providerId"]);
const MENTION_KEYS = new Set(["mentionpersonId", "mentionId", "startIndex", "length"]);
const COMMENT_KEYS = new Set([
  "id",
  "parentId",
  "personId",
  "text",
  "createdAt",
  "done",
  "mentions",
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function assertAllowedKeys(
  record: Record<string, unknown>,
  allowed: ReadonlySet<string>,
  label: string,
): void {
  for (const key of Object.keys(record)) {
    if (!allowed.has(key)) {
      throw new TypeError(`${label} contains unsupported property "${key}".`);
    }
  }
}

function normalizeRequiredString(
  value: unknown,
  label: string,
  maxLength = MAX_IDENTIFIER_LENGTH,
): string {
  if (typeof value !== "string") {
    throw new TypeError(`${label} must be a string.`);
  }
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLength) {
    throw new TypeError(`${label} must be between 1 and ${maxLength} characters.`);
  }
  return trimmed;
}

function normalizeOptionalString(
  value: unknown,
  label: string,
  maxLength = MAX_IDENTIFIER_LENGTH,
): string | undefined {
  if (value === undefined) return undefined;
  return normalizeRequiredString(value, label, maxLength);
}

export function normalizeWorkbookPerson(value: unknown): WorkbookPerson {
  if (!isPlainObject(value)) {
    throw new TypeError("Workbook person must be a plain object.");
  }
  assertAllowedKeys(value, PERSON_KEYS, "Workbook person");
  const id = normalizeRequiredString(value.id, "Workbook person id");
  const displayName = normalizeRequiredString(value.displayName, "Workbook person displayName");
  const userId = normalizeOptionalString(value.userId, "Workbook person userId");
  const providerId = normalizeOptionalString(value.providerId, "Workbook person providerId");
  return {
    id,
    displayName,
    ...(userId !== undefined ? { userId } : {}),
    ...(providerId !== undefined ? { providerId } : {}),
  };
}

export function cloneWorkbookPerson(person: WorkbookPerson): WorkbookPerson {
  return normalizeWorkbookPerson(person);
}

export function normalizeWorkbookPersons(value: unknown): WorkbookPerson[] | undefined {
  if (value === null || value === undefined) return undefined;
  if (!Array.isArray(value)) {
    throw new TypeError("Workbook persons must be an array.");
  }
  if (value.length === 0) return undefined;
  const seenIds = new Set<string>();
  const normalized: WorkbookPerson[] = [];
  for (const entry of value) {
    const person = normalizeWorkbookPerson(entry);
    if (seenIds.has(person.id)) {
      throw new TypeError(`Duplicate workbook person id "${person.id}".`);
    }
    seenIds.add(person.id);
    normalized.push(person);
  }
  return normalized;
}

export function cloneWorkbookPersons(
  persons: readonly WorkbookPerson[] | null | undefined,
): WorkbookPerson[] | undefined {
  const normalized = normalizeWorkbookPersons(persons);
  return normalized?.map((person) => ({ ...person }));
}

export function areWorkbookPersonsEqual(
  left: readonly WorkbookPerson[] | null | undefined,
  right: readonly WorkbookPerson[] | null | undefined,
): boolean {
  const leftList = normalizeWorkbookPersons(left) ?? [];
  const rightList = normalizeWorkbookPersons(right) ?? [];
  if (leftList.length !== rightList.length) return false;
  return leftList.every((person, index) => {
    const other = rightList[index]!;
    return (
      person.id === other.id &&
      person.displayName === other.displayName &&
      person.userId === other.userId &&
      person.providerId === other.providerId
    );
  });
}

function normalizeThreadedCommentMention(value: unknown, text: string): ThreadedCommentMention {
  if (!isPlainObject(value)) {
    throw new TypeError("Threaded comment mention must be a plain object.");
  }
  assertAllowedKeys(value, MENTION_KEYS, "Threaded comment mention");
  const mentionpersonId = normalizeRequiredString(
    value.mentionpersonId,
    "Threaded comment mention mentionpersonId",
  );
  const mentionId = normalizeRequiredString(value.mentionId, "Threaded comment mention mentionId");
  const startIndex = value.startIndex;
  const length = value.length;
  if (
    typeof startIndex !== "number" ||
    typeof length !== "number" ||
    !Number.isInteger(startIndex) ||
    !Number.isInteger(length) ||
    startIndex < 0 ||
    length <= 0 ||
    startIndex + length > text.length ||
    !isCellTextBoundary(text, startIndex) ||
    !isCellTextBoundary(text, startIndex + length)
  ) {
    throw new RangeError(
      "Threaded comment mention range must stay within UTF-16 scalar boundaries of comment text.",
    );
  }
  return {
    mentionpersonId,
    mentionId,
    startIndex,
    length,
  };
}

function normalizeMentionsList(value: unknown, text: string): ThreadedCommentMention[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) {
    throw new TypeError("Threaded comment mentions must be an array.");
  }
  if (value.length === 0) return undefined;
  return value.map((entry) => normalizeThreadedCommentMention(entry, text));
}

function normalizeCellThreadedComment(value: unknown): CellThreadedComment {
  if (!isPlainObject(value)) {
    throw new TypeError("Cell threaded comment must be a plain object.");
  }
  assertAllowedKeys(value, COMMENT_KEYS, "Cell threaded comment");
  const id = normalizeRequiredString(value.id, "Threaded comment id");
  const parentId = normalizeOptionalString(value.parentId, "Threaded comment parentId");
  if (parentId !== undefined && parentId === id) {
    throw new TypeError(`Threaded comment "${id}" cannot reference itself as parentId.`);
  }
  const personId = normalizeRequiredString(value.personId, "Threaded comment personId");
  if (typeof value.text !== "string") {
    throw new TypeError("Threaded comment text must be a string.");
  }
  const text = value.text;
  if (!text.trim() || text.length > MAX_COMMENT_TEXT_LENGTH) {
    throw new TypeError(
      `Threaded comment text must be between 1 and ${MAX_COMMENT_TEXT_LENGTH} characters.`,
    );
  }
  const createdAt = normalizeRequiredString(
    value.createdAt,
    "Threaded comment createdAt",
    MAX_TIMESTAMP_LENGTH,
  );
  if (Number.isNaN(Date.parse(createdAt))) {
    throw new TypeError("Threaded comment createdAt must be a valid timestamp.");
  }
  if (value.done !== undefined && typeof value.done !== "boolean") {
    throw new TypeError("Threaded comment done flag must be a boolean.");
  }
  const mentions = normalizeMentionsList(value.mentions, text);
  return {
    id,
    ...(parentId !== undefined ? { parentId } : {}),
    personId,
    text,
    createdAt,
    ...(value.done !== undefined ? { done: value.done } : {}),
    ...(mentions ? { mentions } : {}),
  };
}

export function normalizeCellThreadedComments(value: unknown): CellThreadedComment[] | undefined {
  if (value === null || value === undefined) return undefined;
  if (!Array.isArray(value)) {
    throw new TypeError("Cell threaded comments must be an array.");
  }
  if (value.length === 0) return undefined;
  const normalized: CellThreadedComment[] = [];
  const byId = new Map<string, CellThreadedComment>();
  for (const entry of value) {
    const comment = normalizeCellThreadedComment(entry);
    if (byId.has(comment.id)) {
      throw new TypeError(`Duplicate threaded comment id "${comment.id}".`);
    }
    byId.set(comment.id, comment);
    normalized.push(comment);
  }
  for (const comment of normalized) {
    if (comment.parentId === undefined) continue;
    if (!byId.has(comment.parentId)) {
      throw new TypeError(
        `Threaded comment "${comment.id}" references missing parentId "${comment.parentId}".`,
      );
    }
    const seen = new Set<string>([comment.id]);
    let cursor: string | undefined = comment.parentId;
    while (cursor !== undefined) {
      if (seen.has(cursor)) {
        throw new TypeError(`Threaded comment "${comment.id}" contains a parentId cycle.`);
      }
      seen.add(cursor);
      cursor = byId.get(cursor)?.parentId;
    }
  }
  return normalized;
}

export function cloneCellThreadedComments(
  value: readonly CellThreadedComment[] | null | undefined,
): CellThreadedComment[] | undefined {
  const normalized = normalizeCellThreadedComments(value);
  return normalized?.map((comment) => ({
    ...comment,
    ...(comment.mentions ? { mentions: comment.mentions.map((mention) => ({ ...mention })) } : {}),
  }));
}

function areMentionsEqual(
  left: readonly ThreadedCommentMention[] | undefined,
  right: readonly ThreadedCommentMention[] | undefined,
): boolean {
  const leftList = left ?? [];
  const rightList = right ?? [];
  if (leftList.length !== rightList.length) return false;
  return leftList.every((mention, index) => {
    const other = rightList[index]!;
    return (
      mention.mentionpersonId === other.mentionpersonId &&
      mention.mentionId === other.mentionId &&
      mention.startIndex === other.startIndex &&
      mention.length === other.length
    );
  });
}

export function areCellThreadedCommentsEqual(
  left: readonly CellThreadedComment[] | null | undefined,
  right: readonly CellThreadedComment[] | null | undefined,
): boolean {
  const leftList = normalizeCellThreadedComments(left) ?? [];
  const rightList = normalizeCellThreadedComments(right) ?? [];
  if (leftList.length !== rightList.length) return false;
  return leftList.every((comment, index) => {
    const other = rightList[index]!;
    return (
      comment.id === other.id &&
      comment.parentId === other.parentId &&
      comment.personId === other.personId &&
      comment.text === other.text &&
      comment.createdAt === other.createdAt &&
      comment.done === other.done &&
      areMentionsEqual(comment.mentions, other.mentions)
    );
  });
}
