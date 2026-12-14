import { describe, expect, test, vi } from "vitest";
import { serializeWorkbook } from "@sheetcraft/core/serialization";
import { encodeXlsx } from "../../index.js";
import { nativeColumnFixture } from "./native-column-fixture.js";

describe("combo native export safety gate", () => {
  test("exports supported combo column+line charts without throwing", async () => {
    const f = nativeColumnFixture();
    f.drawing.chart.type = "combo";
    f.drawing.chart.rectangleSeries = { rows: [], columns: [{ index: 1, id: "series-1" }] };
    f.drawing.chart.format = { series: [{ id: "series-1", drawType: "line" }] };
    const encoded = await encodeXlsx(f.workbook);
    expect(encoded.bytes.length).toBeGreaterThan(0);
  });
  test("blocks unsupported combo presentation before image resources", async () => {
    const f = nativeColumnFixture(),
      images = vi.fn(() => []);
    f.drawing.chart.type = "combo";
    f.drawing.chart.presentation = { background: "#202020" };
    const before = serializeWorkbook(f.workbook);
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
            locations: ['Data.drawings["column-chart"].chart.presentation.background'],
          },
        ],
      },
    });
    expect(images).not.toHaveBeenCalled();
    expect(serializeWorkbook(f.workbook)).toEqual(before);
  });
});
