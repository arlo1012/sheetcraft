import { normalizeCellRange } from "../coordinates.js";
import type { CellAddress } from "../workbook.js";
import type { FormulaDependencyRange } from "./evaluator.js";

type Entry = { formula: string; range: FormulaDependencyRange };
type Bucket = Set<Entry>;
type Level = {
  rows: number;
  columns: number;
  count: number;
  buckets: Map<number, Bucket>;
};

// Sheet rows use at most 20 bits. The combined key is an exact integer.
const bucketKey = (row: number, column: number) => row * 2 ** 32 + column;
const averageLoad = ({ count, buckets }: Level) => count && Math.ceil(count / buckets.size);

/** Each rectangle lives once, in its smallest aligned power-of-two block on each axis. */
export class RangeDependencyIndex {
  private readonly sheets = new Map<string, Map<number, Level>>();
  private readonly formulas = new Map<string, Entry[]>();
  private load = 0;

  get estimatedChecksPerCell(): number {
    return this.load;
  }

  add(formula: string, ranges: readonly FormulaDependencyRange[]): void {
    if (!ranges.length) return;
    const entries = ranges.map((range) => {
      const { sheetId, start, end } = range;
      if (start.row > end.row || start.column > end.column)
        range = { sheetId, ...normalizeCellRange(range) };
      const entry = { formula, range };
      this.change(entry, true);
      return entry;
    });
    this.formulas.set(formula, entries);
  }

  remove(formula: string): void {
    const entries = this.formulas.get(formula);
    if (!entries) return;
    for (const entry of entries) this.change(entry, false);
    this.formulas.delete(formula);
  }

  private change(entry: Entry, insert: boolean): void {
    const { sheetId, start, end } = entry.range;
    // Shift away the bits that differ between endpoints. Both then have the same key.
    const rows = 32 - Math.clz32(start.row ^ end.row);
    const columns = 32 - Math.clz32(start.column ^ end.column);
    const id = rows * 32 + columns;
    const levels = this.sheets.get(sheetId) ?? new Map<number, Level>();
    const level = levels.get(id) ?? { rows, columns, count: 0, buckets: new Map<number, Bucket>() };
    const key = bucketKey(start.row >>> rows, start.column >>> columns);
    const bucket = level.buckets.get(key) ?? new Set<Entry>();
    this.load -= averageLoad(level);
    if (insert) {
      bucket.add(entry);
      level.count++;
      level.buckets.set(key, bucket);
      levels.set(id, level);
      this.sheets.set(sheetId, levels);
    } else {
      bucket.delete(entry);
      level.count--;
      if (!bucket.size) level.buckets.delete(key);
      if (!level.count) levels.delete(id);
      if (!levels.size) this.sheets.delete(sheetId);
    }
    this.load += averageLoad(level);
  }

  /** One traversal can reach the same block via many changed cells and dependents. */
  createQuery(dirty: Set<string>) {
    if (!this.sheets.size) return undefined;
    const exhausted = new Set<Bucket>();
    const visit = (bucket: Bucket | undefined, start: CellAddress, end: CellAddress) => {
      if (!bucket || exhausted.has(bucket)) return;
      let complete = true;
      for (const { formula, range } of bucket) {
        if (dirty.has(formula)) continue;
        if (
          range.start.row <= end.row &&
          range.end.row >= start.row &&
          range.start.column <= end.column &&
          range.end.column >= start.column
        )
          dirty.add(formula);
        else complete = false;
      }
      if (complete) exhausted.add(bucket);
    };
    return (sheetId: string, start: CellAddress, end = start) => {
      const levels = this.sheets.get(sheetId);
      if (!levels) return;
      for (const { rows, columns, buckets } of levels.values()) {
        const top = start.row >>> rows,
          left = start.column >>> columns;
        const bottom = end.row >>> rows,
          right = end.column >>> columns;
        // Whole-sheet edits visit populated blocks only.
        if ((bottom - top + 1) * (right - left + 1) > buckets.size) {
          for (const bucket of buckets.values()) visit(bucket, start, end);
        } else {
          for (let row = top; row <= bottom; row++)
            for (let column = left; column <= right; column++)
              visit(buckets.get(bucketKey(row, column)), start, end);
        }
      }
    };
  }

  clear(): void {
    this.sheets.clear();
    this.formulas.clear();
    this.load = 0;
  }
}
