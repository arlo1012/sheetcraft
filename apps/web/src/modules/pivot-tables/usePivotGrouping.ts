import { shallowRef } from "vue";
import {
  createGroupPivotFieldCommand,
  createSetPivotTableCommand,
  createUngroupPivotFieldCommand,
  type WorkbookCommand,
} from "@sheetcraft/core/commands";
import {
  getRawPivotTableSource,
  type PivotDateGroupUnit,
  type PivotFieldGroup,
  type SheetPivotTable,
} from "@sheetcraft/core/pivot-tables";
import { type Workbook, type Sheet } from "@sheetcraft/core/workbook";
import { canUseSheetPermission } from "@sheetcraft/core/protection";
import { resolvePivotDateFieldFormat } from "./pivot-field-edits";
const DATE_UNIT_ORDER: readonly PivotDateGroupUnit[] = [
  "years",
  "quarters",
  "months",
  "days",
  "hours",
  "minutes",
  "seconds",
];
export type PivotGroupingDraft = {
  tableId: string;
  field: number;
  name: string;
  initial: PivotFieldGroup;
  initialUnits?: PivotDateGroupUnit[];
  min?: number;
  max?: number;
};
export function usePivotGrouping(options: {
  getWorkbook: () => Workbook;
  getSheet: () => Sheet;
  selected: (id?: string) => SheetPivotTable | undefined;
  getField: () => number | undefined;
  isBusy: () => boolean;
  flush: () => boolean;
  execute: (command: WorkbookCommand) => boolean;
  onError: () => void;
}) {
  const draft = shallowRef<PivotGroupingDraft>();
  const allowed = () =>
    !options.isBusy() &&
    canUseSheetPermission(options.getSheet(), "pivotTables") &&
    options.flush();
  function open(id?: string) {
    if (!allowed()) return;
    const table = options.selected(id),
      activeField = options.getField();
    if (!table || activeField === undefined) return;
    const field =
      table.groups?.find((group) => group.field === activeField)?.baseField ?? activeField;
    try {
      const source = getRawPivotTableSource(options.getWorkbook(), table);
      const numbers: number[] = [];
      for (const record of source.records()) {
        if (record.every((value) => value === null || value === "")) continue;
        const value = record[field];
        if (typeof value !== "number") throw new RangeError("Not a numeric field.");
        numbers.push(value);
      }
      if (!numbers.length) throw new RangeError("Empty field.");
      const min = numbers.reduce((a, b) => Math.min(a, b)),
        max = numbers.reduce((a, b) => Math.max(a, b));
      const existing = (table.groups ?? []).filter(
        (group) => group.field === field || group.baseField === field,
      );
      const existingDateUnits = existing
        .filter(
          (group): group is Extract<PivotFieldGroup, { kind: "date" }> => group.kind === "date",
        )
        .sort((a, b) => DATE_UNIT_ORDER.indexOf(a.unit) - DATE_UNIT_ORDER.indexOf(b.unit));
      const date = !!resolvePivotDateFieldFormat(
        options.getWorkbook(),
        { ...table, groups: undefined },
        field,
      );
      const initial =
        existingDateUnits[0] ??
        existing[0] ??
        (date
          ? {
              field,
              kind: "date" as const,
              start: min,
              end: max,
              interval: 1,
              unit: "months" as const,
            }
          : {
              field,
              kind: "number" as const,
              start: min,
              end: max,
              interval: max > min ? Math.pow(10, Math.floor(Math.log10((max - min) / 10))) : 1,
            });
      draft.value = {
        tableId: table.id,
        field,
        name: source.headers[field]!,
        initial,
        ...(existingDateUnits.length
          ? { initialUnits: existingDateUnits.map((group) => group.unit) }
          : {}),
        min,
        max,
      };
    } catch {
      options.onError();
    }
  }
  function close() {
    draft.value = undefined;
  }
  function apply(groupOrGroups: PivotFieldGroup | PivotFieldGroup[]): boolean {
    if (!draft.value || !allowed()) return false;
    const table = options.selected(draft.value.tableId);
    const items = Array.isArray(groupOrGroups) ? groupOrGroups : [groupOrGroups];
    const baseField = draft.value.field;
    if (
      !table ||
      !items.length ||
      items.some((item) => (item.baseField ?? item.field) !== baseField)
    ) {
      close();
      return false;
    }
    try {
      const existingForBase = (table.groups ?? []).filter(
        (group) => group.field === baseField || group.baseField === baseField,
      );
      if (
        !Array.isArray(groupOrGroups) &&
        existingForBase.every((group) => group.field === baseField)
      ) {
        if (
          !options.execute(
            createGroupPivotFieldCommand(options.getSheet().id, table, groupOrGroups),
          )
        )
          return false;
        close();
        return true;
      }
      const rawSource = getRawPivotTableSource(options.getWorkbook(), table);
      const oldFields = new Set([baseField, ...existingForBase.map((group) => group.field)]);
      if (
        ![
          ...table.rowFields,
          ...table.columnFields,
          ...table.filters.map((filter) => filter.field),
        ].some((field) => oldFields.has(field))
      )
        throw new RangeError("Select a pivot dimension field to group.");
      const otherGroups = (table.groups ?? []).filter(
        (group) => group.field !== baseField && group.baseField !== baseField,
      );
      let nextVirtual = Math.max(
        rawSource.headers.length,
        ...otherGroups.map((group) => group.field + 1),
      );
      const resolvedGroups: PivotFieldGroup[] = items.map((item, index) => {
        const assignedField = index === 0 ? baseField : nextVirtual++;
        const previous = index > 0 ? items[index - 1] : undefined;
        if (item.kind === "date") {
          return {
            ...item,
            field: assignedField,
            ...(items.length > 1 ? { baseField } : {}),
            ...(index > 0 && previous?.kind === "date" ? { parentUnit: previous.unit } : {}),
          };
        }
        return { ...item, field: assignedField };
      });
      const assignedIds = resolvedGroups.map((group) => group.field);
      const replaceAxis = (fields: number[]): number[] => {
        const firstIdx = fields.findIndex((field) => oldFields.has(field));
        if (firstIdx < 0) return fields;
        const prefix = fields.slice(0, firstIdx).filter((field) => !oldFields.has(field));
        const suffix = fields.slice(firstIdx).filter((field) => !oldFields.has(field));
        return [...prefix, ...assignedIds, ...suffix];
      };
      const newSet = new Set(assignedIds);
      const removedVirtual = new Set(
        [...oldFields].filter((field) => field !== baseField && !newSet.has(field)),
      );
      const nextTable: SheetPivotTable = {
        ...table,
        groups: [...otherGroups, ...resolvedGroups],
        rowFields: replaceAxis(table.rowFields),
        columnFields: replaceAxis(table.columnFields),
        sortFields: table.sortFields?.filter((rule) => !removedVirtual.has(rule.field)),
        axisFilters: table.axisFilters?.filter((filter) => !oldFields.has(filter.field)),
        filters: table.filters
          .filter((filter) => !removedVirtual.has(filter.field))
          .map((filter) =>
            filter.field === baseField ? { ...filter, all: true, values: [] } : filter,
          ),
      };
      if (
        nextTable.dataOnRows &&
        nextTable.dataPosition !== undefined &&
        nextTable.dataPosition > nextTable.rowFields.length
      )
        nextTable.dataPosition = nextTable.rowFields.length;
      if (!options.execute(createSetPivotTableCommand(options.getSheet().id, nextTable)))
        return false;
      close();
      return true;
    } catch {
      options.onError();
      return false;
    }
  }
  function ungroup(id?: string): boolean {
    if (!allowed()) return false;
    const table = options.selected(id),
      field = options.getField();
    if (
      !table ||
      field === undefined ||
      !table.groups?.some((group) => group.field === field || group.baseField === field)
    )
      return false;
    const baseField = table.groups.find((group) => group.field === field)?.baseField ?? field;
    try {
      return options.execute(
        createUngroupPivotFieldCommand(options.getSheet().id, table, baseField),
      );
    } catch {
      options.onError();
      return false;
    }
  }
  return { draft, open, close, apply, ungroup };
}
