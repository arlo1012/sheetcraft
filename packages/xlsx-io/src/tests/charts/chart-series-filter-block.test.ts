import { describe, expect, test, vi } from "vitest";
import { encodeXlsx, XlsxCompatibilityError } from "../../index.js";
import { nativeColumnFixture } from "./native-column-fixture.js";

describe("series visibility native export safety", () => {
  test("blocks malformed seriesFilter shape before resources", async () => {
    const f = nativeColumnFixture();
    f.drawing.chart.seriesFilter = { hiddenSeriesIds: [123 as unknown as string] };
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
            locations: ['Data.drawings["column-chart"].chart.seriesFilter'],
          },
        ],
      },
    });
    expect(images).not.toHaveBeenCalled();
  });
  test("throwing seriesFilter getter is rejected safely", async () => {
    const f = nativeColumnFixture();
    Object.defineProperty(f.drawing.chart, "seriesFilter", {
      get: () => {
        throw new Error("unexpected access");
      },
    });
    await expect(encodeXlsx(f.workbook)).rejects.toBeInstanceOf(XlsxCompatibilityError);
  });
});
