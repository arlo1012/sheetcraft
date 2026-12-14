import { describe, expect, test, vi } from "vitest";
import { encodeXlsx, XlsxCompatibilityError } from "../../index.js";
import { nativeColumnFixture } from "./native-column-fixture.js";

describe("ordinary series identity native export safety", () => {
  test("exports valid rectangleSeries metadata cleanly", async () => {
    const f = nativeColumnFixture();
    f.drawing.chart.rectangleSeries = { rows: [], columns: [{ index: 1, id: "range-series-1" }] };
    const encoded = await encodeXlsx(f.workbook);
    expect(encoded.bytes.length).toBeGreaterThan(0);
  });
  test("throwing rectangleSeries getter is rejected before resources", async () => {
    const f = nativeColumnFixture(),
      images = vi.fn(() => []);
    Object.defineProperty(f.drawing.chart, "rectangleSeries", {
      get: () => {
        throw new Error("unexpected access");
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
