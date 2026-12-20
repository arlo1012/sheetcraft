import { transformFormulaForAxis, transformFormulaReferences } from "../formula/references.js";
import type { FormulaAxisTransform } from "../formula/types.js";
import {
  CollaborationProtocolError,
  type CollaborationIntent,
  type CollaborationOperation,
} from "./protocol.js";
import { RowIntervals } from "./row-intervals.js";

type RowIntent = Extract<CollaborationIntent, { kind: "insert-rows" | "delete-rows" }>;
export type RowEdit = { id: string; intent: RowIntent };
export type RowEvent = RowEdit & { changes: FormulaAxisTransform[] };

/** Apply the same identity edits to the merged sheet and to an author's causal view. */
export function changeRows(
  rows: RowIntervals,
  { id, intent }: RowEdit,
  acceptsDeletedAnchor: (deletionId: string) => boolean,
): FormulaAxisTransform[] {
  if (intent.kind === "insert-rows") {
    const index = rows.insertBefore(intent.before, intent.count, id, acceptsDeletedAnchor);
    if (index === undefined)
      throw new CollaborationProtocolError(
        "unavailable-row",
        "The insertion anchor is no longer available.",
      );
    return [{ axis: "row", operation: "insert", index, count: intent.count }];
  }
  let tailOffset = 0;
  return rows
    .projectRanges(intent.spans)
    .reverse()
    .map(({ index, count }) => {
      rows.delete(index, count, id, tailOffset);
      tailOffset += count;
      return { axis: "row", operation: "delete", index, count };
    });
}

/**
 * The wire source is relative to the writer's dependencies. Structural edits
 * may be ordered before the write even though the writer never observed them.
 * Bind the rectangle to the author's row spans where the two histories diverge.
 * Later edits use the same range transformations as live workbook formulas.
 */
export function projectAggregate(
  source: string,
  operation: CollaborationOperation,
  events: readonly RowEvent[],
  byId: ReadonlyMap<string, CollaborationOperation>,
): string {
  if (!events.length) return source;
  // Walk the ancestry once even when the sheet has many structural edits.
  const ancestors = new Set(operation.dependencies);
  for (const id of ancestors)
    for (const parent of byId.get(id)!.dependencies) ancestors.add(parent);
  const observed = events.map(({ id }) => ancestors.has(id));
  const last = observed.lastIndexOf(true);
  const firstConcurrent = observed.indexOf(false);
  if (firstConcurrent === -1) return source;
  if (firstConcurrent < last) {
    const authored = new RowIntervals();
    for (let i = 0; i <= last; i++) {
      // Already validated in the merged replay. Removing concurrent events
      // cannot turn a live anchor into a causally deleted one.
      if (observed[i]) changeRows(authored, events[i]!, () => true);
    }
    source = transformFormulaReferences(
      source,
      (address) => address,
      ({ start, end }) => {
        const top = Math.min(start.row, end.row);
        const spans = authored.identitiesInRange(top, Math.abs(end.row - start.row) + 1);
        const merged = new RowIntervals();
        for (let i = 0; i <= last; i++) {
          const event = events[i]!;
          if (!observed[i] && event.intent.kind === "insert-rows") {
            // Interior insertions become part of the range, even when a
            // subsequent concurrent deletion removes both original ends.
            const live = merged.projectRanges(spans);
            const bottom = live.at(-1);
            const { index, count } = event.changes[0]!;
            if (bottom && live[0]!.index < index && index < bottom.index + bottom.count)
              spans.push({ operationId: event.id, offset: 0, count });
          }
          changeRows(merged, event, () => true);
        }
        const live = merged.projectRanges(spans);
        if (!live.length) return null;
        const first = live[0]!.index;
        const bottom = live.at(-1)!;
        const final = bottom.index + bottom.count - 1;
        return {
          start: { ...start, row: start.row === top ? first : final },
          end: { ...end, row: end.row === top ? first : final },
        };
      },
    );
  }
  for (let i = last + 1; i < events.length; i++)
    for (const change of events[i]!.changes) source = transformFormulaForAxis(source, change);
  return source;
}
