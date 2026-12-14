import { describe, expect, test, vi } from "vitest";
import { serializeWorkbook } from "@sheetcraft/core/serialization";
import { encodeXlsx, XlsxCompatibilityError } from "../../index.js";
import { nativeColumnFixture } from "./native-column-fixture.js";

describe("independent chart source export safety", () => {
  test("exports non-empty literal chart source cleanly", async () => {
    const f = nativeColumnFixture();
    f.drawing.chart.range = null;
    f.drawing.chart.source = {
      kind: "series",
      categories: { kind: "generated" },
      series: [
        {
          id: "bonus",
          colorIndex: 2,
          name: { kind: "literal", text: "Bonus" },
          values: { kind: "literal", values: [10, 20, 30] },
        },
      ],
    };
    const encoded = await encodeXlsx(f.workbook);
    expect(encoded.bytes.length).toBeGreaterThan(0);
  });
  test("blocks empty series source before resources", async () => {
    const f = nativeColumnFixture();
    f.drawing.chart.range = null;
    f.drawing.chart.source = {
      kind: "series",
      categories: { kind: "generated" },
      series: [],
    };
    const before = serializeWorkbook(f.workbook);
    const images = vi.fn(() => []);
    await expect(
      encodeXlsx(f.workbook, {
        get images() {
          return images();
        },
      }),
    ).rejects.toMatchObject({
      name: "XlsxCompatibilityError",
      report: {
        issues: [
          {
            code: "feature-omitted",
            severity: "block",
            count: 1,
            locations: ['Data.drawings["column-chart"].chart.source'],
          },
        ],
      },
    });
    expect(images).not.toHaveBeenCalled();
    expect(serializeWorkbook(f.workbook)).toEqual(before);
  });
  test("throwing source accessor is rejected before resources", async () => {
    const f = nativeColumnFixture();
    const images = vi.fn(() => []);
    Object.defineProperty(f.drawing.chart, "source", {
      get: () => {
        throw new Error("Unexpected source read");
      },
    });
    await expect(
      encodeXlsx(f.workbook, {
        get images() {
          return images();
        },
      }),
    ).rejects.toBeInstanceOf(XlsxCompatibilityError);
    expect(images).not.toHaveBeenCalled();
  });
});
