import { XMLValidator } from "fast-xml-parser";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate/browser";
import { describe, expect, test } from "vitest";
import {
  createWorkbook,
  getActiveSheet,
  getCellContent,
  getCellNote,
  getCellThreadedComments,
  insertSheet,
  createSheet,
  setCellContent,
  setCellNote,
  setCellThreadedComments,
  upsertWorkbookPerson,
  type CellThreadedComment,
  type WorkbookPerson,
} from "@sheetcraft/core/workbook";
import { decodeXlsx, encodeXlsx } from "../index.js";
import { readXlsxCellNotes } from "../cell-notes.js";
import {
  PERSON_CONTENT_TYPE,
  PERSON_REL_TYPE,
  THREADED_COMMENT_CONTENT_TYPE,
  THREADED_COMMENT_REL_TYPE,
  readXlsxPersons,
  readXlsxThreadedComments,
} from "../threaded-comments.js";

const MAIN_NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const REL_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PKG_NS = "http://schemas.openxmlformats.org/package/2006/relationships";
const TC_NS = "http://schemas.microsoft.com/office/spreadsheetml/2018/threadedcomments";

const alice: WorkbookPerson = {
  id: "{11111111-1111-1111-1111-111111111111}",
  displayName: "Alice & Co",
  userId: "alice@example.com",
  providerId: "aad",
};

const bob: WorkbookPerson = {
  id: "person-bob",
  displayName: "Bob",
};

describe("XLSX threaded comments and persons", () => {
  test("round-trips workbook persons, multi-reply threads, mentions, done flags, and legacy fallback parity", async () => {
    const workbook = createWorkbook({ id: "tc-book", sheetId: "s1", sheetName: "Sheet1" });
    const sheet1 = getActiveSheet(workbook);
    const sheet2 = createSheet("Sheet2", "s2");
    insertSheet(workbook, sheet2);

    upsertWorkbookPerson(workbook, alice);
    upsertWorkbookPerson(workbook, bob);

    const thread1: CellThreadedComment[] = [
      {
        id: "c-root-1",
        personId: alice.id,
        text: "Please check @Bob & _x0041_\nThanks! $$ $&",
        createdAt: "2026-03-01T09:00:00.000Z",
        done: false,
        mentions: [
          {
            mentionpersonId: bob.id,
            mentionId: "m-1",
            startIndex: 13,
            length: 4,
          },
        ],
      },
      {
        id: "c-reply-1",
        parentId: "c-root-1",
        personId: bob.id,
        text: "Resolved now 👍",
        createdAt: "2026-03-01T09:05:00.000Z",
        done: true,
      },
    ];
    const commentOnlyCellThread: CellThreadedComment[] = [
      {
        id: "{22222222-2222-2222-2222-222222222222}",
        personId: bob.id,
        text: "Standalone threaded comment without value",
        createdAt: "2026-03-02T12:00:00.000Z",
      },
    ];
    const sheet2Thread: CellThreadedComment[] = [
      {
        id: "c-s2",
        personId: alice.id,
        text: "Sheet 2 thread alongside standalone classic note",
        createdAt: "2026-03-03T15:30:00.000Z",
        done: true,
      },
    ];

    setCellContent(sheet1, { row: 0, column: 0 }, { kind: "literal", value: "Reviewed" });
    setCellThreadedComments(sheet1, { row: 0, column: 0 }, thread1);
    setCellThreadedComments(sheet1, { row: 2, column: 1 }, commentOnlyCellThread);
    setCellNote(sheet1, { row: 3, column: 3 }, { text: "Classic note on D4", author: "Eve" });

    setCellContent(sheet2, { row: 1, column: 1 }, { kind: "literal", value: 42 });
    setCellThreadedComments(sheet2, { row: 1, column: 1 }, sheet2Thread);
    setCellNote(sheet2, { row: 1, column: 1 }, { text: "Genuine note on B2", author: "Zoe" });

    const encoded = await encodeXlsx(workbook);
    expect(encoded.report.issues).toEqual([]);
    const entries = unzipSync(encoded.bytes);

    for (const [path, bytes] of Object.entries(entries)) {
      if (path.endsWith(".xml") || path.endsWith(".rels")) {
        expect(XMLValidator.validate(strFromU8(bytes)), path).toBe(true);
      }
    }

    const contentTypes = strFromU8(entries["[Content_Types].xml"]!);
    expect(contentTypes).toContain(
      `<Override PartName="/xl/persons/person.xml" ContentType="${PERSON_CONTENT_TYPE}"/>`,
    );
    expect(contentTypes).toContain(
      `<Override PartName="/xl/threadedComments/threadedComment1.xml" ContentType="${THREADED_COMMENT_CONTENT_TYPE}"/>`,
    );
    expect(contentTypes).toContain(
      `<Override PartName="/xl/threadedComments/threadedComment2.xml" ContentType="${THREADED_COMMENT_CONTENT_TYPE}"/>`,
    );

    const wbRels = strFromU8(entries["xl/_rels/workbook.xml.rels"]!);
    expect(wbRels).toContain(`Type="${PERSON_REL_TYPE}" Target="persons/person.xml"`);

    const sheet1Rels = strFromU8(entries["xl/worksheets/_rels/sheet1.xml.rels"]!);
    expect(sheet1Rels).toContain(
      `Type="${THREADED_COMMENT_REL_TYPE}" Target="../threadedComments/threadedComment1.xml"`,
    );

    const personXml = strFromU8(entries["xl/persons/person.xml"]!);
    expect(personXml).toContain('displayName="Alice &amp; Co"');
    expect(personXml).toContain('userId="alice@example.com"');
    expect(personXml).toContain('providerId="aad"');

    // Legacy fallback comments1.xml must contain tc={rootId} and [Threaded comment] for A1 and B3,
    // while keeping Eve's classic note on D4 intact.
    const comments1Xml = strFromU8(entries["xl/comments1.xml"]!);
    expect(comments1Xml).toContain("<author>tc={c-root-1}</author>");
    expect(comments1Xml).toContain("<author>tc={22222222-2222-2222-2222-222222222222}</author>");
    expect(comments1Xml).toContain("<author>Eve</author>");
    expect(comments1Xml).toContain("[Threaded comment]");
    expect(entries["xl/drawings/vmlDrawing1.vml"]).toBeDefined();

    // Standalone note on sheet2 B2 takes precedence in comments2.xml when cell.note is explicitly set
    const comments2Xml = strFromU8(entries["xl/comments2.xml"]!);
    expect(comments2Xml).toContain("<author>Zoe</author>");
    expect(comments2Xml).toContain("Genuine note on B2");

    const decoded = await decodeXlsx(encoded.bytes);
    expect(decoded.report.issues).toEqual([]);
    expect(decoded.workbook.persons).toEqual([alice, bob]);

    const restored1 = [...decoded.workbook.sheets.values()][0]!;
    const restored2 = [...decoded.workbook.sheets.values()][1]!;

    expect(getCellContent(restored1, { row: 0, column: 0 })).toEqual({
      kind: "literal",
      value: "Reviewed",
    });
    expect(getCellThreadedComments(restored1, { row: 0, column: 0 })).toEqual(thread1);
    expect(getCellNote(restored1, { row: 0, column: 0 })).toBeUndefined();

    expect(getCellContent(restored1, { row: 2, column: 1 })).toBeNull();
    expect(getCellThreadedComments(restored1, { row: 2, column: 1 })).toEqual(
      commentOnlyCellThread,
    );
    expect(getCellNote(restored1, { row: 2, column: 1 })).toBeUndefined();

    expect(getCellNote(restored1, { row: 3, column: 3 })).toEqual({
      text: "Classic note on D4",
      author: "Eve",
    });

    expect(getCellThreadedComments(restored2, { row: 1, column: 1 })).toEqual(sheet2Thread);
    expect(getCellNote(restored2, { row: 1, column: 1 })).toEqual({
      text: "Genuine note on B2",
      author: "Zoe",
    });
  });

  test("synthesizes placeholder WorkbookPerson on decode & encode when missing, and follows custom relationship targets", async () => {
    const standardArchive = zipSync({
      "[Content_Types].xml": strToU8(
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/></Types>',
      ),
      "_rels/.rels": strToU8(
        `<Relationships xmlns="${PKG_NS}"><Relationship Id="r1" Type="${REL_NS}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
      ),
      "xl/workbook.xml": strToU8(
        `<workbook xmlns="${MAIN_NS}" xmlns:r="${REL_NS}"><sheets><sheet name="Data" sheetId="1" r:id="rSheet"/></sheets></workbook>`,
      ),
      "xl/_rels/workbook.xml.rels": strToU8(
        `<Relationships xmlns="${PKG_NS}"><Relationship Id="rSheet" Type="${REL_NS}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rPerson" Type="${PERSON_REL_TYPE}" Target="persons/person.xml"/></Relationships>`,
      ),
      "xl/persons/person.xml": strToU8(
        `<personList xmlns="${TC_NS}"><person id="p-known" displayName="Known User"/></personList>`,
      ),
      "xl/worksheets/sheet1.xml": strToU8(
        `<worksheet xmlns="${MAIN_NS}" xmlns:r="${REL_NS}"><sheetData/><legacyDrawing r:id="rVml"/></worksheet>`,
      ),
      "xl/worksheets/_rels/sheet1.xml.rels": strToU8(
        `<Relationships xmlns="${PKG_NS}"><Relationship Id="rTc" Type="${THREADED_COMMENT_REL_TYPE}" Target="../threadedComments/threadedComment1.xml"/><Relationship Id="rCom" Type="${REL_NS}/comments" Target="../comments1.xml"/><Relationship Id="rVml" Type="${REL_NS}/vmlDrawing" Target="../drawings/vmlDrawing1.vml"/></Relationships>`,
      ),
      "xl/threadedComments/threadedComment1.xml": strToU8(
        `<ThreadedComments xmlns="${TC_NS}"><threadedComment ref="C5" dT="2026-04-01T08:00:00.00" personId="p-missing" id="tc-1"><text>Hello @Unknown</text><mentions><mention mentionpersonId="p-known" mentionId="m1" startIndex="6" length="8"/></mentions></threadedComment></ThreadedComments>`,
      ),
      "xl/comments1.xml": strToU8(
        `<comments xmlns="${MAIN_NS}"><authors><author>OtherAuthor</author></authors><commentList><comment ref="C5" authorId="0"><text><t>[Threaded comment] boilerplate</t></text></comment></commentList></comments>`,
      ),
      "xl/drawings/vmlDrawing1.vml": strToU8(
        `<xml xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel"></xml>`,
      ),
    });

    const decoded = await decodeXlsx(standardArchive);
    expect(decoded.report.issues).toEqual([]);
    expect(decoded.workbook.persons).toEqual([
      { id: "p-known", displayName: "Known User" },
      { id: "p-missing", displayName: "p-missing" },
    ]);
    const sheet = getActiveSheet(decoded.workbook);
    // [Threaded comment] boilerplate text in comments1.xml must be suppressed even without tc={ author
    expect(getCellNote(sheet, { row: 4, column: 2 })).toBeUndefined();
    expect(getCellThreadedComments(sheet, { row: 4, column: 2 })).toHaveLength(1);

    // Also verify readXlsxPersons / readXlsxThreadedComments follow non-standard relationship paths
    const customArchive = zipSync({
      "[Content_Types].xml": strToU8(
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/></Types>',
      ),
      "_rels/.rels": strToU8(
        `<Relationships xmlns="${PKG_NS}"><Relationship Id="r1" Type="${REL_NS}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
      ),
      "xl/workbook.xml": strToU8(
        `<workbook xmlns="${MAIN_NS}" xmlns:r="${REL_NS}"><sheets><sheet name="Data" sheetId="1" r:id="rSheet"/></sheets></workbook>`,
      ),
      "xl/_rels/workbook.xml.rels": strToU8(
        `<Relationships xmlns="${PKG_NS}"><Relationship Id="rSheet" Type="${REL_NS}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rPerson" Type="${PERSON_REL_TYPE}" Target="custom/authors.xml"/></Relationships>`,
      ),
      "xl/custom/authors.xml": strToU8(
        `<personList xmlns="${TC_NS}"><person id="p-known" displayName="Known User"/></personList>`,
      ),
      "xl/worksheets/sheet1.xml": strToU8(
        `<worksheet xmlns="${MAIN_NS}" xmlns:r="${REL_NS}"><sheetData/></worksheet>`,
      ),
      "xl/worksheets/_rels/sheet1.xml.rels": strToU8(
        `<Relationships xmlns="${PKG_NS}"><Relationship Id="rTc" Type="${THREADED_COMMENT_REL_TYPE}" Target="../custom/tc1.xml"/></Relationships>`,
      ),
      "xl/custom/tc1.xml": strToU8(
        `<ThreadedComments xmlns="${TC_NS}"><threadedComment ref="C5" dT="2026-04-01T08:00:00.00" personId="p-missing" id="tc-1"><text>Hello @Unknown</text><mentions><mention mentionpersonId="p-known" mentionId="m1" startIndex="6" length="8"/></mentions></threadedComment></ThreadedComments>`,
      ),
    });

    expect(readXlsxPersons(customArchive)).toEqual([{ id: "p-known", displayName: "Known User" }]);
    expect(readXlsxThreadedComments(customArchive)[0]?.get("C5")).toEqual([
      {
        id: "tc-1",
        personId: "p-missing",
        text: "Hello @Unknown",
        createdAt: "2026-04-01T08:00:00.00",
        mentions: [{ mentionpersonId: "p-known", mentionId: "m1", startIndex: 6, length: 8 }],
      },
    ]);
    expect(readXlsxCellNotes(unzipSync(standardArchive))[0]?.get("C5")).toBeDefined();

    // Also verify writeXlsxPersons synthesizes missing personId if caller didn't add to workbook.persons
    const wb2 = createWorkbook({ id: "missing-person-encode", sheetId: "s" });
    setCellThreadedComments(getActiveSheet(wb2), { row: 0, column: 0 }, [
      {
        id: "t-1",
        personId: "unlisted-author",
        text: "Note",
        createdAt: "2026-05-01T00:00:00.000Z",
      },
    ]);
    const encoded2 = await encodeXlsx(wb2);
    expect(readXlsxPersons(unzipSync(encoded2.bytes))).toEqual([
      { id: "unlisted-author", displayName: "unlisted-author" },
    ]);
  });

  test("handles malformed threaded comments gracefully with warnings without aborting import", async () => {
    const malformedArchive = zipSync({
      "[Content_Types].xml": strToU8(
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/></Types>',
      ),
      "_rels/.rels": strToU8(
        `<Relationships xmlns="${PKG_NS}"><Relationship Id="r1" Type="${REL_NS}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
      ),
      "xl/workbook.xml": strToU8(
        `<workbook xmlns="${MAIN_NS}" xmlns:r="${REL_NS}"><sheets><sheet name="Data" sheetId="1" r:id="rSheet"/></sheets></workbook>`,
      ),
      "xl/_rels/workbook.xml.rels": strToU8(
        `<Relationships xmlns="${PKG_NS}"><Relationship Id="rSheet" Type="${REL_NS}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
      ),
      "xl/worksheets/sheet1.xml": strToU8(
        `<worksheet xmlns="${MAIN_NS}"><sheetData><row r="1"><c r="A1"><v>1</v></c></row></sheetData></worksheet>`,
      ),
      "xl/worksheets/_rels/sheet1.xml.rels": strToU8(
        `<Relationships xmlns="${PKG_NS}"><Relationship Id="rTc" Type="${THREADED_COMMENT_REL_TYPE}" Target="../threadedComments/threadedComment1.xml"/></Relationships>`,
      ),
      "xl/threadedComments/threadedComment1.xml": strToU8(
        `<ThreadedComments xmlns="${TC_NS}"><threadedComment ref="A1" dT="2026-04-01T08:00:00Z" personId="p1" id="ok" parentId="missing-parent"><text>Orphan</text></threadedComment><threadedComment ref="B1" dT="2026-04-01T08:00:00Z" personId="p1" id="valid"><text>Valid</text></threadedComment></ThreadedComments>`,
      ),
    });

    const decoded = await decodeXlsx(malformedArchive);
    const sheet = getActiveSheet(decoded.workbook);
    expect(getCellThreadedComments(sheet, { row: 0, column: 0 })).toBeUndefined();
    expect(getCellThreadedComments(sheet, { row: 0, column: 1 })).toEqual([
      {
        id: "valid",
        personId: "p1",
        text: "Valid",
        createdAt: "2026-04-01T08:00:00Z",
      },
    ]);
    expect(decoded.report.issues).toEqual([
      {
        code: "feature-omitted",
        severity: "warning",
        count: 1,
        locations: ["worksheet1.threadedComment:A1"],
      },
    ]);
  });
});
