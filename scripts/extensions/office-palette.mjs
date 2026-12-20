import { createHash } from "node:crypto";

const boardroom = {
  id: "boardroom",
  name: { "zh-CN": "商务简报", "en-US": "Boardroom" },
  colors: [
    "#14213d",
    "#283b58",
    "#325d88",
    "#4a79a5",
    "#147d78",
    "#468962",
    "#c18e2c",
    "#c2623b",
    "#a14556",
    "#65758b",
  ],
};
const reviewSignals = {
  id: "review-signals",
  name: { "zh-CN": "审阅标记", "en-US": "Review Signals" },
  colors: [
    "#a61b29",
    "#d14d41",
    "#e47c24",
    "#e6b124",
    "#f5df85",
    "#91bb55",
    "#24744f",
    "#1c7c96",
    "#3f5a94",
    "#785299",
  ],
};
const dataSeries = {
  id: "data-series",
  name: { "zh-CN": "数据序列", "en-US": "Data Series" },
  colors: [
    "#4e79a7",
    "#f28e2b",
    "#e15759",
    "#76b7b2",
    "#59a14f",
    "#edc949",
    "#af7aa1",
    "#ff9da7",
    "#9c755f",
    "#79706e",
  ],
};

export function createOfficePaletteRelease(paletteVersion, version = `${paletteVersion}.0.0`) {
  if (paletteVersion !== 1 && paletteVersion !== 2) throw new Error("Invalid palette version");
  if (!/^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(version)) throw new Error("Invalid version");
  const schemes =
    paletteVersion === 1 ? [boardroom, reviewSignals] : [reviewSignals, boardroom, dataSeries];
  const data = JSON.stringify({ version: paletteVersion, schemes }, null, 2) + "\n";
  const sha256 = createHash("sha256").update(data).digest("hex");
  const entry = `office-palette-${version}-${sha256.slice(0, 12)}.json`;
  const release = {
    id: "sheetcraft.office-palette",
    version,
    apiVersion: 1,
    paletteVersion,
    permissions: ["palette.standard-colors"],
    dependencies: [],
    entry,
    sha256,
  };
  return { release, data };
}
