import {
  fetchReleaseAsset,
  isReleaseDigest,
  isReleaseVersion,
  verifyReleaseDigest,
} from "../../shared/extensions/release-assets";

export type OfficePaletteRelease = Readonly<{
  id: "sheetcraft.office-palette";
  version: string;
  apiVersion: 1;
  paletteVersion: 1 | 2;
  dependencies: readonly string[];
  permissions: readonly string[];
  entry: string;
  sha256: string;
}>;

export type OfficePaletteScheme = Readonly<{
  id: string;
  name: Readonly<{ "zh-CN": string; "en-US": string }>;
  colors: readonly string[];
}>;

export type CachedOfficePalette = Readonly<{
  release: OfficePaletteRelease;
  source: string;
}>;

const permission = "palette.standard-colors";
export const MAX_PALETTE_BYTES = 4096;

export function validateOfficePaletteRelease(value: unknown): OfficePaletteRelease {
  const manifest = value as Partial<OfficePaletteRelease> | null;
  if (
    !manifest ||
    manifest.id !== "sheetcraft.office-palette" ||
    manifest.apiVersion !== 1 ||
    (manifest.paletteVersion !== 1 && manifest.paletteVersion !== 2) ||
    !isReleaseVersion(manifest.version) ||
    !isReleaseDigest(manifest.sha256) ||
    manifest.entry !== `office-palette-${manifest.version}-${manifest.sha256.slice(0, 12)}.json` ||
    !Array.isArray(manifest.dependencies) ||
    manifest.dependencies.length !== 0
  )
    throw new Error("incompatible-release");
  if (
    !Array.isArray(manifest.permissions) ||
    manifest.permissions.length !== 1 ||
    manifest.permissions[0] !== permission
  )
    throw new Error("permission-change");

  return Object.freeze({
    id: manifest.id,
    version: manifest.version,
    apiVersion: manifest.apiVersion,
    paletteVersion: manifest.paletteVersion,
    entry: manifest.entry,
    sha256: manifest.sha256,
    dependencies: Object.freeze([]),
    permissions: Object.freeze([permission]),
  });
}

export function isSchemeId(value: unknown): value is string {
  return typeof value === "string" && /^[a-z][a-z0-9-]{0,31}$/.test(value);
}

function isSchemeName(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 64 &&
    value === value.trim() &&
    !/[<>\p{Cc}]/u.test(value)
  );
}

function readPaletteSchemes(palette: CachedOfficePalette): readonly OfficePaletteScheme[] {
  const data = JSON.parse(palette.source) as { version?: unknown; schemes?: unknown } | null;
  if (
    data?.version !== palette.release.paletteVersion ||
    !Array.isArray(data.schemes) ||
    data.schemes.length < 2 ||
    data.schemes.length > 3
  )
    throw new Error("invalid-palette");

  const ids = new Set<string>();
  const schemes = data.schemes.map((value: Partial<OfficePaletteScheme> | null) => {
    const name = value?.name;
    if (
      !isSchemeId(value?.id) ||
      ids.has(value.id) ||
      !isSchemeName(name?.["zh-CN"]) ||
      !isSchemeName(name?.["en-US"]) ||
      !Array.isArray(value.colors) ||
      value.colors.length !== 10 ||
      value.colors.some((color) => typeof color !== "string" || !/^#[0-9a-f]{6}$/.test(color)) ||
      new Set(value.colors).size !== 10
    )
      throw new Error("invalid-palette");
    ids.add(value.id);
    return Object.freeze({
      id: value.id,
      name: Object.freeze({ "zh-CN": name["zh-CN"], "en-US": name["en-US"] }),
      colors: Object.freeze([...value.colors] as string[]),
    });
  });
  return Object.freeze(schemes);
}

export async function checkOfficePaletteRelease(signal: AbortSignal) {
  const raw = await fetchReleaseAsset("office-palette", "release.json", signal, 2048);
  return validateOfficePaletteRelease(JSON.parse(new TextDecoder().decode(raw)));
}

export async function downloadOfficePalette(release: OfficePaletteRelease, signal: AbortSignal) {
  const checked = validateOfficePaletteRelease(release);
  const raw = await fetchReleaseAsset("office-palette", checked.entry, signal, MAX_PALETTE_BYTES);
  await verifyReleaseDigest(raw, checked.sha256, signal);
  const source = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(raw);
  const palette = { release: checked, source };
  return { palette, schemes: readPaletteSchemes(palette) };
}

export async function openOfficePalette(palette: CachedOfficePalette, signal: AbortSignal) {
  const bytes = new TextEncoder().encode(palette.source);
  if (bytes.byteLength > MAX_PALETTE_BYTES) throw new Error("invalid-size");
  await verifyReleaseDigest(bytes.buffer, palette.release.sha256, signal);
  return readPaletteSchemes(palette);
}
