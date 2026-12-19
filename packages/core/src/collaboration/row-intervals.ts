import { MAX_SHEET_ROWS } from "../workbook.js";

export type CollaborationRowIdentity = Readonly<{ operationId: string | null; offset: number }>;
export type CollaborationRowSpan = CollaborationRowIdentity & { readonly count: number };
type RowSegment = CollaborationRowSpan & { readonly deletedBy?: string };

export function assertRowRange(index: number, count: number): void {
  if (
    !Number.isInteger(index) ||
    !Number.isInteger(count) ||
    index < 0 ||
    count < 1 ||
    index + count > MAX_SHEET_ROWS
  ) {
    throw new RangeError("Collaboration row range is outside the worksheet.");
  }
}

export function rowInSpan(row: CollaborationRowIdentity, span: CollaborationRowSpan): boolean {
  return (
    row.operationId === span.operationId &&
    row.offset >= span.offset &&
    row.offset < span.offset + span.count
  );
}

export class RowIntervals {
  private readonly spans: RowSegment[] = [{ operationId: null, offset: 0, count: MAX_SHEET_ROWS }];

  identityAt(index: number): CollaborationRowIdentity {
    const { operationId, offset } = this.identitiesInRange(index, 1)[0]!;
    return { operationId, offset };
  }

  indexOf(row: CollaborationRowIdentity): number | undefined {
    let position = 0;
    for (const span of this.spans) {
      if (span.deletedBy !== undefined) continue;
      if (rowInSpan(row, span)) return position + row.offset - span.offset;
      position += span.count;
    }
  }

  deletedGapOf(row: CollaborationRowIdentity): number | undefined {
    let position = 0;
    for (const span of this.spans) {
      if (span.deletedBy === undefined) position += span.count;
      else if (rowInSpan(row, span) && position < MAX_SHEET_ROWS) return position;
    }
  }

  identitiesInRange(index: number, count: number): CollaborationRowSpan[] {
    assertRowRange(index, count);
    let position = 0;
    const end = index + count;
    const result: CollaborationRowSpan[] = [];
    for (const span of this.spans) {
      if (span.deletedBy !== undefined) continue;
      const start = Math.max(index, position);
      const stop = Math.min(end, position + span.count);
      if (start < stop)
        result.push({
          operationId: span.operationId,
          offset: span.offset + start - position,
          count: stop - start,
        });
      position += span.count;
      if (position >= end) break;
    }
    return result;
  }

  insert(index: number, count: number, operationId: string): void {
    assertRowRange(index, count);
    this.insertBefore(this.identityAt(index), count, operationId);
  }

  /** Deleted identities retain a zero-width gap in the original order. Only a
   * concurrent insertion can use that gap, and writes/references still see no row. */
  insertBefore(
    row: CollaborationRowIdentity,
    count: number,
    operationId: string,
    acceptsDeletedAnchor: (deletionId: string) => boolean = () => false,
  ): number | undefined {
    let index = 0;
    for (const [position, span] of this.spans.entries()) {
      if (rowInSpan(row, span)) {
        const offset = row.offset - span.offset;
        if (span.deletedBy === undefined) index += offset;
        else if (!acceptsDeletedAnchor(span.deletedBy)) return undefined;
        assertRowRange(index, count);
        this.spans.splice(this.splitSegment(position, offset, span), 0, {
          operationId,
          offset: 0,
          count,
        });
        const overflow = this.spans.splice(this.splitVisibleAt(MAX_SHEET_ROWS));
        this.spans.push(...overflow.filter((entry) => entry.deletedBy !== undefined));
        return index;
      }
      if (span.deletedBy === undefined) index += span.count;
    }
  }

  projectRanges(identities: readonly CollaborationRowSpan[]): { index: number; count: number }[] {
    let position = 0;
    const ranges: { index: number; count: number }[] = [];
    for (const span of this.spans) {
      if (span.deletedBy !== undefined) continue;
      for (const target of identities) {
        if (span.operationId !== target.operationId) continue;
        const start = Math.max(span.offset, target.offset);
        const end = Math.min(span.offset + span.count, target.offset + target.count);
        if (start < end) ranges.push({ index: position + start - span.offset, count: end - start });
      }
      position += span.count;
    }
    const combined: { index: number; count: number }[] = [];
    for (const range of ranges.sort((left, right) => left.index - right.index)) {
      const previous = combined.at(-1);
      if (previous && previous.index + previous.count >= range.index) {
        previous.count =
          Math.max(previous.index + previous.count, range.index + range.count) - previous.index;
      } else {
        combined.push(range);
      }
    }
    return combined;
  }

  delete(index: number, count: number, operationId: string, tailOffset: number): void {
    assertRowRange(index, count);
    const start = this.splitVisibleAt(index);
    const end = this.splitVisibleAt(index + count);
    for (let position = start; position < end; position += 1) {
      const span = this.spans[position]!;
      if (span.deletedBy === undefined) this.spans[position] = { ...span, deletedBy: operationId };
    }
    this.spans.push({ operationId, offset: tailOffset, count });
  }

  private splitVisibleAt(index: number): number {
    for (const [position, span] of this.spans.entries()) {
      if (span.deletedBy !== undefined) continue;
      if (index < span.count) return this.splitSegment(position, index, span);
      index -= span.count;
    }
    return this.spans.length;
  }

  private splitSegment(position: number, offset: number, span: RowSegment): number {
    if (offset === 0) return position;
    this.spans.splice(
      position,
      1,
      { ...span, count: offset },
      { ...span, offset: span.offset + offset, count: span.count - offset },
    );
    return position + 1;
  }
}
