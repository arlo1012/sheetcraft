import { watch } from "vue";
import {
  isOfficeMacroNumberFormat,
  type OfficeMacroCell,
  type OfficeMacroChange,
  type OfficeMacroInput,
} from "@sheetcraft/core/automation/office-macro";
import {
  areCellStylesEqual,
  cloneCellStyle,
  mergeCellStyle,
  type CellStyle,
} from "@sheetcraft/core/style";
import { toCellNumberFormatCode } from "@sheetcraft/core/number-format";
import { formatCellAddress, parseCellAddress } from "@sheetcraft/core/coordinates";
import {
  createBatchSetCellContentsCommand,
  type CellContentChange,
  type SetCellContentsCommand,
} from "@sheetcraft/core/commands";
import {
  getCell,
  getRowHeight,
  getColumnWidth,
  type Sheet,
  type CellAddress,
} from "@sheetcraft/core/workbook";
import type { WorkspaceRuntime } from "../shared/runtime/workspace-runtime";
import type { MacroScope, MacroSelection } from "../modules/automation/macro-scope";
import type { ScriptChange } from "../modules/automation/script-selection";
import {
  requireCondition,
  requirePlainSheet,
  requireReady,
  SELECTION_GRANT_DURATION_MS,
  type HostActions,
} from "./selection-grant";

type MacroCell = {
  sheet: Sheet;
  address: CellAddress;
  writable: boolean;
  value: OfficeMacroCell;
  style?: CellStyle;
};
type Region = OfficeMacroInput["sheets"][number]["regions"][number];

function key(sheet: string, { row, column }: CellAddress) {
  return JSON.stringify([sheet, row, column]);
}
function plainValue(value: unknown): asserts value is OfficeMacroCell {
  requireCondition(
    value === null ||
      (typeof value === "string" && value.length <= 32767) ||
      (typeof value === "number" && Number.isFinite(value)),
    "unsupported-cell",
  );
}

function capture(runtime: WorkspaceRuntime, scope: MacroScope) {
  const sheets = new Map<string, Sheet>();
  for (const sheet of runtime.getWorkbook().sheets.values()) sheets.set(sheet.name, sheet);
  const cells = new Map<string, MacroCell>();
  const regions = new Map<string, Region[]>();
  let count = 0;
  let text = 0;
  let total = 0;
  for (const writable of [false, true]) {
    const source = writable ? scope.write : scope.read;
    requireCondition(source.length <= 16384, "limit");
    for (const raw of source.split(/\r\n?|\n/u)) {
      const line = raw.trim();
      if (!line) continue;
      requireCondition(++count <= 128, "limit");
      const split = line.lastIndexOf("!");
      const name = line.slice(0, split);
      const sheet = sheets.get(name);
      requireCondition(split > 0 && sheet, "invalid-sheet");
      requirePlainSheet(sheet);
      const [from, to = from, ...rest] = line.slice(split + 1).split(":");
      const start = parseCellAddress(from!);
      const end = parseCellAddress(to!);
      requireCondition(
        !rest.length && start && end && start.row <= end.row && start.column <= end.column,
        "invalid-range",
      );
      total += (end.column - start.column + 1) * (end.row - start.row + 1);
      requireCondition(total <= 1000, "limit");

      const evaluator = runtime.getEvaluator();
      const view = sheet === runtime.getActiveSheet() ? evaluator : evaluator.forSheet?.(sheet.id);
      requireCondition(view?.getSpillRegion, "unsupported-sheet");
      const values: OfficeMacroCell[][] = [];
      for (let row = start.row; row <= end.row; row++) {
        requireCondition(getRowHeight(sheet, row) > 0, "hidden-row");
        const data: OfficeMacroCell[] = [];
        for (let column = start.column; column <= end.column; column++) {
          requireCondition(getColumnWidth(sheet, column) > 0, "hidden-column");
          const address = { row, column };
          const id = key(name, address);
          requireCondition(!cells.has(id), "overlap");
          const cell = getCell(sheet, address);
          const content = cell?.content;
          requireCondition(
            !content || (content.kind === "literal" && !content.fontRuns?.length),
            "unsupported-cell",
          );
          requireCondition(
            !cell?.namedStyle &&
              !cell?.hyperlink &&
              !cell?.note &&
              !cell?.threadedComments?.length &&
              !cell?.sparkline &&
              !view.getSpillRegion(address),
            "unsupported-cell",
          );
          const format = cell?.style?.numberFormat;
          requireCondition(
            !format ||
              format.kind === "number" ||
              format.kind === "currency" ||
              format.kind === "accounting" ||
              (format.kind === "custom" && isOfficeMacroNumberFormat(format.code)),
            "unsupported-format",
          );
          const value = content?.kind === "literal" ? content.value : null;
          plainValue(value);
          if (typeof value === "string") text += value.length;
          requireCondition(text <= 131072, "limit");
          data.push(value);
          cells.set(id, {
            sheet,
            address,
            writable,
            value,
            style: cloneCellStyle(cell?.style),
          });
        }
        values.push(data);
      }
      const list = regions.get(name) ?? [];
      list.push({ ...start, values, writable });
      regions.set(name, list);
      requireCondition(regions.size <= 32, "limit");
    }
  }
  requireCondition(total > 0, "empty");
  return {
    cells,
    input: { sheets: Array.from(regions, ([name, regions]) => ({ name, regions })) },
  };
}

function review(cells: Map<string, MacroCell>, changes: readonly OfficeMacroChange[]) {
  requireCondition(Array.isArray(changes) && changes.length <= 2 * cells.size, "invalid-result");
  const edits = new Map<string, CellContentChange>();
  const diff: ScriptChange[] = [];
  const seen = new Set<string>();
  let text = 0;
  for (const change of changes) {
    const id = key(change.sheet, change);
    const previous = cells.get(id);
    requireCondition(previous?.writable, "out-of-scope");
    const field = id + change.kind;
    requireCondition(!seen.has(field), "invalid-result");
    seen.add(field);
    const { sheet, address, value, style } = previous;
    const label = sheet.name + "!" + formatCellAddress(address);
    const edit: CellContentChange = edits.get(id) ?? {
      sheetId: sheet.id,
      address,
      content: value === null ? null : { kind: "literal", value },
    };
    if (change.kind === "value") {
      const after = change.value;
      plainValue(after);
      if (value === after) continue;
      if (typeof after === "string") text += after.length;
      edit.content = after === null ? null : { kind: "literal", value: after };
      diff.push({ address: label, before: JSON.stringify(value), after: JSON.stringify(after) });
    } else {
      requireCondition(
        change.kind === "number-format" && isOfficeMacroNumberFormat(change.format),
        "invalid-result",
      );
      const format = toCellNumberFormatCode(style?.numberFormat);
      const next = /^General$/iu.test(change.format) ? "General" : change.format;
      if (format === next) continue;
      text += change.format.length;
      edit.style =
        mergeCellStyle(style, {
          numberFormat: next === "General" ? null : { kind: "custom", code: next },
        }) ?? null;
      diff.push({
        address: label,
        before: format,
        after: next,
        format: true,
      });
    }
    requireCondition(text <= 131072, "limit");
    edits.set(id, edit);
  }
  return {
    diff,
    command: edits.size ? createBatchSetCellContentsCommand([...edits.values()]) : undefined,
  };
}

/** Areas are granted explicitly by the host. Worker output alone never authorizes a write. */
export function openOfficeMacroGrant(
  runtime: WorkspaceRuntime,
  actions: HostActions,
  scope: MacroScope,
): MacroSelection {
  requireReady(runtime, actions);
  const generation = runtime.workbookGeneration.value;
  const revision = runtime.workbookRevision.value;
  const origin = runtime.getActiveSheet();
  const areas = { ...scope };
  const { cells, input } = capture(runtime, areas);
  const expiresAt = Date.now() + SELECTION_GRANT_DURATION_MS;
  let command: SetCellContentsCommand | undefined;
  const revocation = new AbortController();
  const timer = setTimeout(dispose, Math.max(0, expiresAt - Date.now()));
  const stopWatching = watch(
    [runtime.workbookGeneration, runtime.workbookRevision, runtime.getActiveSheet],
    dispose,
    { flush: "sync" },
  );
  function dispose() {
    if (revocation.signal.aborted) return;
    clearTimeout(timer);
    stopWatching();
    command = undefined;
    cells.clear();
    revocation.abort();
  }
  function verify() {
    if (Date.now() >= expiresAt) dispose();
    requireCondition(
      !revocation.signal.aborted &&
        runtime.workbookGeneration.value === generation &&
        runtime.workbookRevision.value === revision &&
        runtime.getActiveSheet() === origin,
      "stale",
    );
    requireReady(runtime, actions);
    const live = capture(runtime, areas).cells;
    for (const [id, cell] of cells) {
      const next = live.get(id);
      requireCondition(
        next?.sheet === cell.sheet &&
          next.value === cell.value &&
          areCellStylesEqual(next.style, cell.style),
        "stale",
      );
    }
  }
  return {
    input,
    signal: revocation.signal,
    preview(changes) {
      command = undefined;
      verify();
      const plan = review(cells, changes);
      command = plan.command;
      return plan.diff;
    },
    approve() {
      const pending = command;
      try {
        verify();
        requireCondition(pending, "missing-plan");
      } finally {
        dispose();
      }
      return actions.apply(pending);
    },
    dispose,
  };
}
