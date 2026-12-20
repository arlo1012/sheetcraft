import { describe, expect, test } from "vitest";
import {
  createFilterDatePeriodCondition,
  FILTER_DATE_PERIODS,
  getFilterDatePeriodBounds,
  normalizeSheetFilterCondition,
  type FilterDatePeriod,
} from "../workbook.js";

// WPS dynamicFilter val/maxVal written on Sunday 2026-12-20. Bounds are half open.
const saved: Record<FilterDatePeriod, [number, number]> = {
  today: [46376, 46377],
  yesterday: [46375, 46376],
  tomorrow: [46377, 46378],
  thisWeek: [46376, 46383],
  lastWeek: [46369, 46376],
  nextWeek: [46383, 46390],
  thisMonth: [46357, 46388],
  lastMonth: [46327, 46357],
  nextMonth: [46388, 46419],
  thisQuarter: [46296, 46388],
  lastQuarter: [46204, 46296],
  nextQuarter: [46388, 46478],
  thisYear: [46023, 46388],
  lastYear: [45658, 46023],
  nextYear: [46388, 46753],
  yearToDate: [46023, 46377],
};

describe("relative filter dates", () => {
  test.each(FILTER_DATE_PERIODS)(
    "resolves %s from the local calendar in both date systems",
    (period) => {
      const now = new Date(2026, 11, 20, 23, 59, 59);
      const [start, end] = saved[period];
      for (const system of ["1900", "1904"] as const) {
        const shift = system === "1900" ? 0 : 1462;
        const condition = createFilterDatePeriodCondition(period, now, system);
        expect(normalizeSheetFilterCondition(condition)).toEqual({
          kind: "compound",
          operator: "and",
          datePeriod: period,
          conditions: [
            { kind: "date", operator: "greaterThanOrEqual", value: start - shift },
            { kind: "date", operator: "lessThan", value: end - shift },
          ],
        });
      }
    },
  );

  test("crosses leap February and the Sunday boundary without moving a local midnight", () => {
    const now = new Date(2024, 2, 1, 0, 0, 1);
    const month = getFilterDatePeriodBounds("lastMonth", now, "1900");
    expect(month.end - month.start).toBe(29);
    const week = getFilterDatePeriodBounds("thisWeek", now, "1900");
    expect(week.start).toBe(month.end - 5);
    expect(week.end).toBe(month.end + 2);
    const jan = getFilterDatePeriodBounds("yearToDate", new Date(2024, 0, 1), "1904");
    expect(jan.end - jan.start).toBe(1);
  });

  test("rejects unrecognized periods or incompatible saved conditions", () => {
    const base = createFilterDatePeriodCondition("today", new Date(2026, 11, 20), "1900");
    for (const invalid of [
      { ...base, datePeriod: "custom" },
      { ...base, operator: "or" },
      { ...base, datePeriod: "nextWeek" },
      {
        ...base,
        conditions: [base.conditions[0], { ...base.conditions[1], operator: "lessThanOrEqual" }],
      },
      { ...base, conditions: [{ ...base.conditions[0], kind: "number" }, base.conditions[1]] },
    ])
      expect(() => normalizeSheetFilterCondition(invalid as typeof base)).toThrow(TypeError);
  });
});
