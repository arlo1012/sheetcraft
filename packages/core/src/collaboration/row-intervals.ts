import { MAX_SHEET_ROWS } from "../workbook.js";

export type CollaborationRowIdentity = Readonly<{ operationId: string | null; offset: number }>;
export type CollaborationRowSpan = CollaborationRowIdentity & { readonly count: number };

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
  private readonly spans: CollaborationRowSpan[] = [
    { operationId: null, offset: 0, count: MAX_SHEET_ROWS },
  ];

  identityAt(index: number): CollaborationRowIdentity {
    const { operationId, offset } = this.identitiesInRange(index, 1)[0]!;
    return { operationId, offset };
  }

  indexOf(row: CollaborationRowIdentity): number | undefined {
    let position = 0;
    for (const span of this.spans) {
      if (rowInSpan(row, span)) return position + row.offset - span.offset;
      position += span.count;
    }
  }

  identitiesInRange(index: number, count: number): CollaborationRowSpan[] {
    assertRowRange(index, count);
    let position = 0;
    const end = index + count;
    const result: CollaborationRowSpan[] = [];
    for (const span of this.spans) {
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
    this.spans.splice(this.splitAt(index), 0, { operationId, offset: 0, count });
    this.spans.splice(this.splitAt(MAX_SHEET_ROWS));
  }

  projectRanges(identities: readonly CollaborationRowSpan[]): { index: number; count: number }[] {
    let position = 0;
    const ranges: { index: number; count: number }[] = [];
    for (const span of this.spans) {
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
    const start = this.splitAt(index);
    const end = this.splitAt(index + count);
    this.spans.splice(start, end - start);
    this.spans.push({ operationId, offset: tailOffset, count });
  }

  private splitAt(index: number): number {
    for (const [position, span] of this.spans.entries()) {
      if (index === 0) return position;
      if (index < span.count) {
        this.spans.splice(
          position,
          1,
          { ...span, count: index },
          { ...span, offset: span.offset + index, count: span.count - index },
        );
        return position + 1;
      }
      index -= span.count;
    }
    return this.spans.length;
  }
}
