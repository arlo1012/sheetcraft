import { isReleaseDigest } from "../../shared/extensions/release-assets";
import {
  isSchemeId,
  MAX_PALETTE_BYTES,
  openOfficePalette,
  validateOfficePaletteRelease,
  type CachedOfficePalette,
  type OfficePaletteScheme,
} from "./palette-release";

export const OFFICE_PALETTE_STORAGE_KEY = "sheetcraft.office-palette.v1";

type IndexPreference = Readonly<{ sha256: string; selectedIndex: number }>;
type IdPreference = Readonly<{ selectedId: string }>;

export type PalettePreferences = Readonly<{ v1?: IndexPreference; v2?: IdPreference }>;

export type PaletteSnapshot = Readonly<{
  storageVersion: 1;
  installed: CachedOfficePalette;
  previous?: CachedOfficePalette;
  preferences: PalettePreferences;
}>;

export type PaletteStorageState = Readonly<{
  snapshot?: PaletteSnapshot;
  issue?: "corrupt-storage" | "incompatible-storage" | "corrupt-previous";
}>;

function readCachedPalette(value: unknown): CachedOfficePalette {
  const cached = value as Partial<CachedOfficePalette> | null;
  if (typeof cached?.source !== "string" || cached.source.length > MAX_PALETTE_BYTES)
    throw new Error("invalid-palette");
  return { release: validateOfficePaletteRelease(cached.release), source: cached.source };
}

function readIndexPreference(value: unknown): IndexPreference {
  const entry = value as Partial<IndexPreference> | null;
  const index = entry?.selectedIndex;
  if (
    !isReleaseDigest(entry?.sha256) ||
    index === undefined ||
    !Number.isInteger(index) ||
    index < 0 ||
    index > 2
  )
    throw new Error("invalid-preference");
  return { sha256: entry.sha256, selectedIndex: index };
}

function hasUnknownPreferenceFields(preferences: unknown) {
  const value = preferences as PalettePreferences | undefined;
  return (
    hasUnknownFields(value, ["v1", "v2"]) ||
    hasUnknownFields(value?.v1, ["sha256", "selectedIndex"]) ||
    hasUnknownFields(value?.v2, ["selectedId"])
  );
}

function hasUnknownFields(value: unknown, supported: readonly string[]) {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.keys(value).some((key) => !supported.includes(key))
  );
}

function hasUnknownReleaseVersion(value: unknown) {
  const release = (value as Partial<CachedOfficePalette> | null)?.release;
  return (
    release?.id === "sheetcraft.office-palette" &&
    ((typeof release.apiVersion === "number" && release.apiVersion !== 1) ||
      (typeof release.paletteVersion === "number" &&
        release.paletteVersion !== 1 &&
        release.paletteVersion !== 2))
  );
}

function readPreferences(preferences: unknown): PalettePreferences {
  if (!preferences || typeof preferences !== "object" || Array.isArray(preferences))
    throw new Error("invalid-preference");
  const { v1, v2 } = preferences as PalettePreferences;
  if (v2 !== undefined && !isSchemeId(v2?.selectedId)) throw new Error("invalid-preference");
  return {
    v1: v1 === undefined ? undefined : readIndexPreference(v1),
    v2: v2 === undefined ? undefined : { selectedId: v2.selectedId },
  };
}

export function readPaletteStorage(raw: string): PaletteStorageState {
  // JSON serialization can escape each cached payload. Bound the snapshot before parsing.
  if (raw.length > 32_768) return { issue: "incompatible-storage" };
  try {
    const value = JSON.parse(raw) as Partial<PaletteSnapshot> | null;
    if (
      (value?.storageVersion !== undefined && value.storageVersion !== 1) ||
      hasUnknownPreferenceFields(value?.preferences) ||
      hasUnknownReleaseVersion(value?.installed) ||
      hasUnknownReleaseVersion(value?.previous)
    )
      return { issue: "incompatible-storage" };
    if (value?.storageVersion !== 1) return { issue: "corrupt-storage" };

    const installed = readCachedPalette(value.installed);
    const preferences = readPreferences(value.preferences);
    const snapshot = { storageVersion: 1 as const, installed, preferences };
    if (value.previous === undefined) return { snapshot };
    try {
      return { snapshot: { ...snapshot, previous: readCachedPalette(value.previous) } };
    } catch {
      return { snapshot, issue: "corrupt-previous" };
    }
  } catch {
    return { issue: "corrupt-storage" };
  }
}

export function selectedPaletteScheme(
  palette: CachedOfficePalette,
  schemes: readonly OfficePaletteScheme[],
  preferences: PalettePreferences,
) {
  if (palette.release.paletteVersion === 1) {
    const index = readV1PaletteIndex(preferences, palette.release.sha256);
    return schemes[index] ?? schemes[0];
  }
  return schemes.find(({ id }) => id === preferences.v2?.selectedId) ?? schemes[0];
}

// V1 readers consume their original field even when a V2 preference is present.
export function readV1PaletteIndex(preferences: Pick<PalettePreferences, "v1">, sha256: string) {
  return preferences.v1?.sha256 === sha256 ? preferences.v1.selectedIndex : 0;
}

export function selectPaletteScheme(
  palette: CachedOfficePalette,
  schemes: readonly OfficePaletteScheme[],
  preferences: PalettePreferences,
  id: string,
): PalettePreferences {
  const index = schemes.findIndex((scheme) => scheme.id === id);
  if (index < 0) throw new Error("invalid-preference");
  return palette.release.paletteVersion === 1
    ? { ...preferences, v1: { sha256: palette.release.sha256, selectedIndex: index } }
    : { ...preferences, v2: { selectedId: id } };
}

export async function migratePalettePreferences(
  current: PaletteSnapshot | undefined,
  palette: CachedOfficePalette,
  schemes: readonly OfficePaletteScheme[],
  signal: AbortSignal,
): Promise<PalettePreferences> {
  const preferences = current?.preferences ?? {};
  if (palette.release.paletteVersion === 1 || preferences.v2) return preferences;

  // Use the old release's order to resolve the V1 index before reading the new catalog.
  const legacy = current?.installed;
  if (!legacy || legacy.release.paletteVersion !== 1) return preferences;
  const legacySchemes = await openOfficePalette(legacy, signal);
  const selectedId = selectedPaletteScheme(legacy, legacySchemes, preferences)?.id;
  if (!selectedId || !schemes.some(({ id }) => id === selectedId)) return preferences;
  return { ...preferences, v2: { selectedId } };
}
