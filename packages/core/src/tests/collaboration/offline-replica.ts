import { isDeepStrictEqual } from "node:util";
import { applyWorkbookCommand, createInsertSheetAxisCommand } from "../../commands/index.js";
import {
  formatFormulaReference,
  parseFormulaReference,
  type FormulaSheetReference,
} from "../../formula/reference-model.js";
import type { CellContent } from "../../formula/types.js";
import { deserializeWorkbook, type WorkbookSnapshot } from "../../serialization.js";
import { MAX_SHEET_ROWS, type CellAddress, type Workbook } from "../../workbook.js";

type RowIdentity = Readonly<{ insertionId: string | null; offset: number }>;
type RowSegment = RowIdentity & { length: number };

class RowIntervals {
  private readonly segments: RowSegment[] = [
    { insertionId: null, offset: 0, length: MAX_SHEET_ROWS },
  ];

  get size(): number {
    return this.segments.length;
  }

  identityAt(index: number): RowIdentity {
    if (Number.isInteger(index) && index >= 0) {
      for (const segment of this.segments) {
        if (index < segment.length) {
          return { insertionId: segment.insertionId, offset: segment.offset + index };
        }
        index -= segment.length;
      }
    }
    throw new RangeError("Row index is outside the experiment's worksheet.");
  }

  indexOf(identity: RowIdentity): number {
    let start = 0;
    for (const segment of this.segments) {
      const indexWithinSegment = identity.offset - segment.offset;
      if (
        identity.insertionId === segment.insertionId &&
        indexWithinSegment >= 0 &&
        indexWithinSegment < segment.length
      ) {
        return start + indexWithinSegment;
      }
      start += segment.length;
    }
    throw new RangeError("Row identity cannot be projected within the worksheet limit.");
  }

  insert(index: number, count: number, insertionId: string): void {
    this.segments.splice(this.splitAt(index), 0, { insertionId, offset: 0, length: count });
    this.segments.splice(this.splitAt(MAX_SHEET_ROWS));
  }

  private splitAt(index: number): number {
    for (const [position, segment] of this.segments.entries()) {
      if (index === 0) return position;
      if (index < segment.length) {
        this.segments.splice(
          position,
          1,
          { ...segment, length: index },
          { ...segment, offset: segment.offset + index, length: segment.length - index },
        );
        return position + 1;
      }
      index -= segment.length;
    }
    return this.segments.length;
  }
}

type WriteValue =
  | { kind: "literal"; value: number | string }
  | { kind: "reference"; reference: FormulaSheetReference; row: RowIdentity };

type OperationIntent =
  | { kind: "insert-rows"; sheetId: string; before: RowIdentity; count: number }
  | { kind: "write"; sheetId: string; row: RowIdentity; column: number; value: WriteValue };

type Operation = OperationIntent & {
  id: string;
  author: string;
  sequence: number;
  dependencies: string[];
};

type Projection = {
  workbook: Workbook;
  rowsBySheet: Map<string, RowIntervals>;
  frontier: Set<string>;
  applied: Set<string>;
};

function rowsFor(projection: Projection, sheetId: string): RowIntervals {
  const rows = projection.rowsBySheet.get(sheetId);
  if (!rows) throw new Error(`Unknown sheet ${sheetId} in operation.`);
  return rows;
}

function projectCellContent(projection: Projection, value: WriteValue): CellContent {
  if (value.kind === "literal") return value;
  const { reference } = value;
  const { sheetId, range } = reference.target;
  const address = { ...range.start, row: rowsFor(projection, sheetId).indexOf(value.row) };
  const formatted = formatFormulaReference(
    { ...reference, target: { sheetId, range: { start: address, end: address } } },
    (id) => projection.workbook.sheets.get(id)?.name,
  );
  if (!formatted) throw new Error("Unable to format the projected formula target.");
  const source =
    reference.source.sheetName === null
      ? formatted.slice(formatted.lastIndexOf("!") + 1)
      : formatted;
  return { kind: "formula", formula: { source: `=${source}` } };
}

function applyOperation(projection: Projection, operation: Operation): void {
  const rows = rowsFor(projection, operation.sheetId);
  if (operation.kind === "insert-rows") {
    const index = rows.indexOf(operation.before);
    applyWorkbookCommand(
      projection.workbook,
      createInsertSheetAxisCommand(operation.sheetId, "row", index, operation.count),
    );
    // Even when Core's sparse document has no changed cells, the insertion changed row identity.
    rows.insert(index, operation.count, operation.id);
  } else {
    applyWorkbookCommand(projection.workbook, {
      type: "setCellContents",
      changes: [
        {
          sheetId: operation.sheetId,
          address: { row: rows.indexOf(operation.row), column: operation.column },
          content: projectCellContent(projection, operation.value),
        },
      ],
    });
  }
  projection.applied.add(operation.id);
  for (const dependency of operation.dependencies) projection.frontier.delete(dependency);
  projection.frontier.add(operation.id);
}

function replay(baseline: WorkbookSnapshot, operations: Iterable<Operation>): Projection {
  const workbook = deserializeWorkbook(baseline);
  const projection: Projection = {
    workbook,
    rowsBySheet: new Map([...workbook.sheets.keys()].map((id) => [id, new RowIntervals()])),
    frontier: new Set(),
    applied: new Set(),
  };
  const pending = [...operations].sort((left, right) => {
    if (left.author === right.author) return left.sequence - right.sequence;
    return left.author < right.author ? -1 : 1;
  });
  while (true) {
    const readyIndex = pending.findIndex((operation) =>
      operation.dependencies.every((id) => projection.applied.has(id)),
    );
    if (readyIndex === -1) return projection;
    const [operation] = pending.splice(readyIndex, 1);
    applyOperation(projection, operation!);
  }
}

/** In-memory experiment over a common snapshot, with transport controlled by the tests. */
export class OfflineReplica {
  private operations = new Map<string, Operation>();
  private projection: Projection;
  private sequence = 0;

  constructor(
    private readonly baseline: WorkbookSnapshot,
    private readonly author: string,
  ) {
    this.projection = replay(baseline, []);
  }

  get workbook(): Workbook {
    return this.projection.workbook;
  }

  get pendingCount(): number {
    return this.operations.size - this.projection.applied.size;
  }

  identityAt(sheetId: string, index: number): RowIdentity {
    return rowsFor(this.projection, sheetId).identityAt(index);
  }

  segmentCount(sheetId: string): number {
    return rowsFor(this.projection, sheetId).size;
  }

  insertRows(sheetId: string, index: number, count: number): Operation {
    return this.record({
      kind: "insert-rows",
      sheetId,
      before: this.identityAt(sheetId, index),
      count,
    });
  }

  writeLiteral(sheetId: string, address: CellAddress, value: string | number): Operation {
    return this.write(sheetId, address, { kind: "literal", value });
  }

  writeReference(sheetId: string, address: CellAddress, source: string): Operation {
    const reference = source.startsWith("=")
      ? parseFormulaReference(source.slice(1), {
          currentSheetId: sheetId,
          resolveSheetId: (name) =>
            [...this.workbook.sheets.values()].find(
              (sheet) => sheet.name.toLowerCase() === name.toLowerCase(),
            )?.id,
        })
      : null;
    if (!reference || reference.source.endReference) {
      throw new Error("New formulas in this experiment must consist of a single A1 reference.");
    }
    const row = this.identityAt(reference.target.sheetId, reference.target.range.start.row);
    return this.write(sheetId, address, { kind: "reference", reference, row });
  }

  receive(operation: Operation): void {
    const previous = this.operations.get(operation.id);
    if (previous) {
      if (!isDeepStrictEqual(previous, operation))
        throw new Error("Conflicting operation identities.");
      return;
    }
    const next = new Map(this.operations).set(operation.id, structuredClone(operation));
    const projection = replay(this.baseline, next.values());
    this.operations = next;
    this.projection = projection;
  }

  private write(sheetId: string, address: CellAddress, value: WriteValue): Operation {
    return this.record({
      kind: "write",
      sheetId,
      row: this.identityAt(sheetId, address.row),
      column: address.column,
      value,
    });
  }

  private record(intent: OperationIntent): Operation {
    const sequence = this.sequence + 1;
    const operation: Operation = {
      ...intent,
      id: `${this.author}:${sequence}`,
      author: this.author,
      sequence,
      dependencies: [...this.projection.frontier],
    };
    this.receive(operation);
    this.sequence = sequence;
    return operation;
  }
}
