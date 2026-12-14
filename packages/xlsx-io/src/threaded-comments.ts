import { strFromU8, strToU8 } from "fflate/browser";
import { isCellTextBoundary } from "@sheetcraft/core/text-font-runs";
import {
  MAX_SHEET_COLUMNS,
  MAX_SHEET_ROWS,
  normalizeCellThreadedComments,
  normalizeWorkbookPerson,
  type CellNote,
  type CellThreadedComment,
  type Sheet,
  type ThreadedCommentMention,
  type Workbook,
  type WorkbookPerson,
} from "@sheetcraft/core/workbook";
import { cellAddressLabel } from "./codec-shared.js";
import { decodeSpreadsheetText, textValue } from "./native/reader-xml.js";
import { xlsxText } from "./native/writer-text.js";
import { OoxmlPackage, type ArchiveEntries } from "./ooxml-package.js";
import {
  MAIN_NS,
  PACKAGE_NS,
  attr,
  child,
  flag,
  nodes,
  relationshipPath,
  xml,
  type XmlNode,
} from "./pivot-xml.js";
import { readXlsxWorksheetPartTargets } from "./raw-cell-values.js";

const HEADER = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
export const THREADED_COMMENTS_NS =
  "http://schemas.microsoft.com/office/spreadsheetml/2018/threadedcomments";
export const PERSON_REL_TYPE =
  "http://schemas.microsoft.com/office/spreadsheetml/2017/10/relationships/person";
export const THREADED_COMMENT_REL_TYPE =
  "http://schemas.microsoft.com/office/spreadsheetml/2017/10/relationships/threadedComment";
export const PERSON_CONTENT_TYPE = "application/vnd.ms-excel.person+xml";
export const THREADED_COMMENT_CONTENT_TYPE = "application/vnd.ms-excel.threadedcomments+xml";

const MAX_COMMENT_TEXT_LENGTH = 32_767;
const FALLBACK_COMMENT_PREFIX =
  "[Threaded comment]\n\nYour spreadsheet software allows you to read comments, but doesn't allow you to edit them. Because of this, you cannot edit this comment. Contact the spreadsheet software's owner for assistance.\n\nComment:\n    ";

function isValidCellReference(ref: string): boolean {
  const match = /^([A-Z]{1,3})([1-9]\d*)$/i.exec(ref);
  if (!match) return false;
  const column = [...match[1]!.toUpperCase()].reduce(
    (total, char) => total * 26 + char.charCodeAt(0) - 64,
    0,
  );
  const row = Number(match[2]);
  return (
    Number.isSafeInteger(row) &&
    row >= 1 &&
    row <= MAX_SHEET_ROWS &&
    column >= 1 &&
    column <= MAX_SHEET_COLUMNS
  );
}

function addTypedRelationship(
  entries: ArchiveEntries,
  part: string,
  type: string,
  target: string,
): string {
  const path = relationshipPath(part);
  const source = entries[path]
    ? strFromU8(entries[path])
    : `${HEADER}<Relationships xmlns="${PACKAGE_NS}"></Relationships>`;
  const ids = new Set([...source.matchAll(/\bId=["']([^"']+)["']/g)].map((match) => match[1]));
  let number = 1;
  while (ids.has(`rId${number}`)) number++;
  const id = `rId${number}`;
  const relationship = `<Relationship Id="${id}" Type="${xml(type)}" Target="${xml(target)}"/>`;
  entries[path] = strToU8(
    source
      .replace(/<Relationships\b([^>]*)\/>/, "<Relationships$1></Relationships>")
      .replace(/<\/Relationships>/i, () => `${relationship}</Relationships>`),
  );
  return id;
}

function addContentTypeOverride(entries: ArchiveEntries, part: string, contentType: string): void {
  const path = "[Content_Types].xml";
  const bytes = entries[path];
  if (!bytes) return;
  const source = strFromU8(bytes);
  const partName = `/${part}`;
  if (source.includes(`PartName="${xml(partName)}"`)) return;
  entries[path] = strToU8(
    source.replace(
      /<\/Types>/i,
      () => `<Override PartName="${xml(partName)}" ContentType="${xml(contentType)}"/></Types>`,
    ),
  );
}

/** Reads workbook persons from `xl/persons/person.xml` via workbook `person` relationship or fallback path. */
export function readXlsxPersons(
  source: OoxmlPackage | ArchiveEntries | Uint8Array,
): WorkbookPerson[] {
  const pkg = OoxmlPackage.resolve(source);
  const workbookPart =
    [...pkg.relationships("").values()].find((rel) => rel.type.endsWith("/officeDocument"))
      ?.target ?? "xl/workbook.xml";
  const personRel = [...pkg.relationships(workbookPart).values()].find((rel) =>
    /\/person$/i.test(rel.type),
  );
  const personPart =
    personRel?.target ?? (pkg.has("xl/persons/person.xml") ? "xl/persons/person.xml" : undefined);
  if (!personPart || !pkg.has(personPart)) return [];
  const parsed = pkg.getValidatedXml(personPart);
  const listNode = child(parsed, "personList");
  const persons: WorkbookPerson[] = [];
  const seenIds = new Set<string>();
  for (const node of nodes(listNode.person)) {
    const id = attr(node, "id").trim();
    if (!id || seenIds.has(id)) continue;
    const rawDisplayName = attr(node, "displayName").trim();
    const userId = attr(node, "userId").trim() || undefined;
    const providerId = attr(node, "providerId").trim() || undefined;
    const displayName = rawDisplayName || userId || id;
    try {
      const person = normalizeWorkbookPerson({
        id,
        displayName,
        ...(userId !== undefined ? { userId } : {}),
        ...(providerId !== undefined ? { providerId } : {}),
      });
      seenIds.add(person.id);
      persons.push(person);
    } catch {
      // Skip malformed person records rather than failing workbook import.
    }
  }
  return persons;
}

function parseMentions(node: XmlNode, text: string): ThreadedCommentMention[] | undefined {
  if (node.mentions === undefined) return undefined;
  const mentions: ThreadedCommentMention[] = [];
  for (const mentionNode of nodes(child(node, "mentions").mention)) {
    const mentionpersonId =
      attr(mentionNode, "mentionpersonId").trim() || attr(mentionNode, "mentionPersonId").trim();
    const mentionId = attr(mentionNode, "mentionId").trim();
    const startIndex = Number(attr(mentionNode, "startIndex"));
    const length = Number(attr(mentionNode, "length"));
    if (
      !mentionpersonId ||
      !mentionId ||
      !Number.isInteger(startIndex) ||
      !Number.isInteger(length) ||
      startIndex < 0 ||
      length <= 0 ||
      startIndex + length > text.length ||
      !isCellTextBoundary(text, startIndex) ||
      !isCellTextBoundary(text, startIndex + length)
    ) {
      continue;
    }
    mentions.push({ mentionpersonId, mentionId, startIndex, length });
  }
  return mentions.length ? mentions : undefined;
}

/** Reads per-sheet cell threaded comments via each worksheet's `threadedComment` relationship. */
export function readXlsxThreadedComments(
  source: OoxmlPackage | ArchiveEntries | Uint8Array,
  onMalformedComment?: (sheetIndex: number, reference: string) => void,
): Array<Map<string, CellThreadedComment[]>> {
  const pkg = OoxmlPackage.resolve(source);
  return pkg.worksheetTargets.map((worksheetPart, sheetIndex) => {
    const rels = [...pkg.relationships(worksheetPart).values()].filter((rel) =>
      /\/threadedComment$/i.test(rel.type),
    );
    const byCellRaw = new Map<string, CellThreadedComment[]>();
    for (const rel of rels) {
      if (!pkg.has(rel.target)) continue;
      const rootXml = pkg.getValidatedXml(rel.target);
      const container =
        rootXml.ThreadedComments !== undefined
          ? child(rootXml, "ThreadedComments")
          : child(rootXml, "threadedComments");
      for (const node of nodes(container.threadedComment)) {
        const ref = attr(node, "ref").trim().toUpperCase();
        if (!ref || !isValidCellReference(ref)) {
          onMalformedComment?.(sheetIndex, ref || "unknown");
          continue;
        }
        const id = attr(node, "id").trim();
        const personId = attr(node, "personId").trim();
        const parentId = attr(node, "parentId").trim() || undefined;
        const rawDt = attr(node, "dT").trim();
        const createdAt =
          rawDt && !Number.isNaN(Date.parse(rawDt)) ? rawDt : "1970-01-01T00:00:00.000Z";
        const done = node["@_done"] !== undefined ? flag(node, "done") : undefined;
        const text = decodeSpreadsheetText(textValue(node.text));
        if (!id || !personId || !text.trim() || text.length > MAX_COMMENT_TEXT_LENGTH) {
          onMalformedComment?.(sheetIndex, ref);
          continue;
        }
        const mentions = parseMentions(node, text);
        const list = byCellRaw.get(ref) ?? [];
        list.push({
          id,
          ...(parentId !== undefined ? { parentId } : {}),
          personId,
          text,
          createdAt,
          ...(done !== undefined ? { done } : {}),
          ...(mentions ? { mentions } : {}),
        });
        byCellRaw.set(ref, list);
      }
    }
    const result = new Map<string, CellThreadedComment[]>();
    for (const [ref, comments] of byCellRaw) {
      try {
        const normalized = normalizeCellThreadedComments(comments);
        if (normalized?.length) result.set(ref, normalized);
      } catch {
        onMalformedComment?.(sheetIndex, ref);
      }
    }
    return result;
  });
}

/** Emits `xl/persons/person.xml`, workbook relationship, and ContentType override when needed. */
export function writeXlsxPersons(entries: ArchiveEntries, workbook: Workbook): void {
  const personsById = new Map<string, WorkbookPerson>();
  for (const person of workbook.persons ?? []) {
    personsById.set(person.id, person);
  }
  for (const sheet of workbook.sheets.values()) {
    for (const cell of sheet.cells.values()) {
      for (const comment of cell.threadedComments ?? []) {
        if (!personsById.has(comment.personId)) {
          personsById.set(comment.personId, {
            id: comment.personId,
            displayName: comment.personId,
          });
        }
        for (const mention of comment.mentions ?? []) {
          if (!personsById.has(mention.mentionpersonId)) {
            personsById.set(mention.mentionpersonId, {
              id: mention.mentionpersonId,
              displayName: mention.mentionpersonId,
            });
          }
        }
      }
    }
  }
  if (!personsById.size) return;

  const personXml = [...personsById.values()]
    .map((person) => {
      const userIdAttr = person.userId !== undefined ? ` userId="${xml(person.userId)}"` : "";
      const providerIdAttr =
        person.providerId !== undefined ? ` providerId="${xml(person.providerId)}"` : "";
      return `<person displayName="${xml(person.displayName)}" id="${xml(person.id)}"${userIdAttr}${providerIdAttr}/>`;
    })
    .join("");
  const part = "xl/persons/person.xml";
  entries[part] = strToU8(
    `${HEADER}<personList xmlns="${THREADED_COMMENTS_NS}" xmlns:x="${MAIN_NS}">${personXml}</personList>`,
  );
  addTypedRelationship(entries, "xl/workbook.xml", PERSON_REL_TYPE, "persons/person.xml");
  addContentTypeOverride(entries, part, PERSON_CONTENT_TYPE);
}

/** Emits `xl/threadedComments/threadedComment{n}.xml` parts, sheet relationships, and ContentType overrides. */
export function writeXlsxThreadedComments(entries: ArchiveEntries, sheets: readonly Sheet[]): void {
  const worksheetParts = readXlsxWorksheetPartTargets(entries);
  for (const [sheetIndex, sheet] of sheets.entries()) {
    const worksheetPart = worksheetParts[sheetIndex];
    if (!worksheetPart) continue;
    const cellEntries: Array<{
      row: number;
      column: number;
      ref: string;
      comments: readonly CellThreadedComment[];
    }> = [];
    for (const [key, cell] of sheet.cells) {
      if (!cell.threadedComments?.length) continue;
      const [row, column] = key.split(":").map(Number);
      if (
        row === undefined ||
        column === undefined ||
        !Number.isInteger(row) ||
        !Number.isInteger(column) ||
        row < 0 ||
        column < 0
      ) {
        continue;
      }
      cellEntries.push({
        row,
        column,
        ref: cellAddressLabel(row, column),
        comments: cell.threadedComments,
      });
    }
    if (!cellEntries.length) continue;
    cellEntries.sort((left, right) => left.row - right.row || left.column - right.column);

    const body = cellEntries
      .flatMap(({ ref, comments }) =>
        comments.map((comment) => {
          const parentAttr =
            comment.parentId !== undefined ? ` parentId="${xml(comment.parentId)}"` : "";
          const doneAttr = comment.done !== undefined ? ` done="${comment.done ? 1 : 0}"` : "";
          const mentionsXml = comment.mentions?.length
            ? `<mentions>${comment.mentions
                .map(
                  (mention) =>
                    `<mention mentionpersonId="${xml(mention.mentionpersonId)}" mentionId="${xml(mention.mentionId)}" startIndex="${mention.startIndex}" length="${mention.length}"/>`,
                )
                .join("")}</mentions>`
            : "";
          return `<threadedComment ref="${xml(ref)}" dT="${xml(comment.createdAt)}" personId="${xml(comment.personId)}" id="${xml(comment.id)}"${parentAttr}${doneAttr}><text>${xlsxText(comment.text)}</text>${mentionsXml}</threadedComment>`;
        }),
      )
      .join("");

    const sheetNumber = sheetIndex + 1;
    const part = `xl/threadedComments/threadedComment${sheetNumber}.xml`;
    entries[part] = strToU8(
      `${HEADER}<ThreadedComments xmlns="${THREADED_COMMENTS_NS}" xmlns:x="${MAIN_NS}">${body}</ThreadedComments>`,
    );
    addTypedRelationship(
      entries,
      worksheetPart,
      THREADED_COMMENT_REL_TYPE,
      `../threadedComments/threadedComment${sheetNumber}.xml`,
    );
    addContentTypeOverride(entries, part, THREADED_COMMENT_CONTENT_TYPE);
  }
}

export function fallbackThreadedCommentAuthor(comments: readonly CellThreadedComment[]): string {
  const root = comments.find((comment) => comment.parentId === undefined) ?? comments[0]!;
  return root.id.startsWith("{") && root.id.endsWith("}") ? `tc=${root.id}` : `tc={${root.id}}`;
}

export function buildThreadedCommentFallbackText(comments: readonly CellThreadedComment[]): string {
  const root = comments.find((comment) => comment.parentId === undefined) ?? comments[0]!;
  const maxBodyLength = MAX_COMMENT_TEXT_LENGTH - FALLBACK_COMMENT_PREFIX.length;
  return `${FALLBACK_COMMENT_PREFIX}${root.text.slice(0, Math.max(0, maxBodyLength))}`;
}

export function isThreadedCommentFallbackNote(note: Pick<CellNote, "author" | "text">): boolean {
  return Boolean(
    (note.author && /^tc=\{/i.test(note.author.trim())) ||
    /^\[Threaded comment\]/i.test(note.text.trimStart()),
  );
}
