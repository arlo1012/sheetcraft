import { deserializeWorkbook } from "@sheetcraft/core/serialization";
import type { Workbook } from "@sheetcraft/core/workbook";
import type { ImageAsset, ImageAssetStore } from "../image-assets/imageAssetStore";
import { readEncodedImageSource } from "../image-assets/readEncodedImageSource";
import { ImageAssetError } from "../image-assets/imageAssetValidation";
import { collectWorkbookImageAssetIds } from "../image-assets/useImageAssetUrls";
import type { LocalWorkbookDirectory } from "./localWorkbookDirectory";
import type { WorkbookStore } from "./workbookStore";

const MAX_MARKERS = 1000;
const MAX_DIRECTORY_VERSIONS = 32;
const GENERATED_IMAGE_ID =
  /^image-(?:[\da-f]{64}|unhashed-(?:[\da-f]{32}|[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}))$/;

type Source =
  | "open-workbook"
  | "saved-current"
  | "saved-history"
  | "directory-document"
  | "directory-template"
  | "directory";
type Location = { source: Source; position?: number; revision?: number; previous?: true };
type Marker = {
  id: string;
  bytes: "present" | "missing" | "invalid" | "unavailable";
  references: Location[];
};

export async function inspectPendingWorkbookImages(options: {
  getWorkbook: () => Workbook;
  store: Pick<WorkbookStore, "load" | "history">;
  directory: Pick<LocalWorkbookDirectory, "inspectEntries" | "read">;
  assets?: ImageAssetStore;
  signal?: AbortSignal;
}) {
  const report = {
    version: 1,
    observedAt: new Date().toISOString(),
    coverage: "observed-references-only" as const,
    unobserved: ["other-tabs", "uncommitted-edits-and-imports", "undo-and-redo"],
    markers: "unavailable" as "read" | "unavailable",
    omittedMarkers: 0,
    omittedDirectoryVersions: 0,
    invalidDirectoryEntries: 0,
    unreadable: [] as (Location & { reason: "unavailable" | "invalid-snapshot" })[],
    images: [] as Marker[],
  };
  const pendingIds = await options.assets?.imports?.listPending().catch(() => undefined);
  options.signal?.throwIfAborted();
  if (!pendingIds) return report;

  report.markers = "read";
  const markers = new Map<string, Marker>();
  for (const id of pendingIds) {
    // Malformed storage keys can contain arbitrary text. The report only includes generated IDs.
    if (!GENERATED_IMAGE_ID.test(id) || markers.size === MAX_MARKERS) continue;
    markers.set(id, { id, bytes: "unavailable", references: [] });
  }
  report.omittedMarkers = pendingIds.length - markers.size;
  report.images = [...markers.values()];
  if (!markers.size) return report;

  function scan(workbook: Workbook, location: Location): void {
    for (const id of collectWorkbookImageAssetIds(workbook))
      markers.get(id)?.references.push(location);
  }

  async function readSnapshot(
    location: Location,
    load: () => Promise<{ snapshot: unknown; revision?: number } | undefined>,
    optional = false,
  ): Promise<void> {
    options.signal?.throwIfAborted();
    let record: Awaited<ReturnType<typeof load>>;
    try {
      record = await load();
    } catch {
      options.signal?.throwIfAborted();
      report.unreadable.push({ ...location, reason: "unavailable" });
      return;
    }
    options.signal?.throwIfAborted();
    if (!record) {
      if (!optional) report.unreadable.push({ ...location, reason: "unavailable" });
      return;
    }
    if (record.revision !== undefined) location.revision = record.revision;
    try {
      scan(deserializeWorkbook(record.snapshot), location);
    } catch {
      report.unreadable.push({ ...location, reason: "invalid-snapshot" });
    }
  }

  try {
    scan(options.getWorkbook(), { source: "open-workbook" });
  } catch {
    report.unreadable.push({ source: "open-workbook", reason: "invalid-snapshot" });
  }
  await readSnapshot({ source: "saved-current" }, options.store.load, true);

  const history = options.store.history;
  const entries = await history?.list().catch(() => undefined);
  if (entries === undefined)
    report.unreadable.push({ source: "saved-history", reason: "unavailable" });
  if (history && entries) {
    for (const [index, entry] of entries.entries()) {
      await readSnapshot(
        { source: "saved-history", position: index + 1, revision: entry.revision },
        () => history.read(entry.id),
      );
    }
  }

  const directory = await options.directory.inspectEntries().catch(() => undefined);
  if (!directory) report.unreadable.push({ source: "directory", reason: "unavailable" });
  else report.invalidDirectoryEntries = directory.invalidCount;
  let inspectedDirectoryVersions = 0;
  const positions = { document: 0, template: 0 };
  for (const entry of directory?.entries ?? []) {
    const source = entry.kind === "template" ? "directory-template" : "directory-document";
    const position = ++positions[entry.kind];
    for (const version of [entry, ...entry.history]) {
      if (inspectedDirectoryVersions === MAX_DIRECTORY_VERSIONS) {
        report.omittedDirectoryVersions += 1;
        continue;
      }
      inspectedDirectoryVersions += 1;
      await readSnapshot(
        {
          source,
          position,
          revision: version.revision,
          ...(version.revision !== entry.revision && { previous: true }),
        },
        () => options.directory.read(entry.id, version.revision),
      );
    }
  }

  for (const marker of markers.values()) {
    options.signal?.throwIfAborted();
    let asset: ImageAsset | undefined;
    try {
      asset = await options.assets?.get(marker.id);
    } catch {
      continue;
    }
    options.signal?.throwIfAborted();
    if (asset === undefined) {
      marker.bytes = "missing";
      continue;
    }
    if (asset?.id !== marker.id || !(asset.blob instanceof Blob)) {
      marker.bytes = "invalid";
      continue;
    }
    try {
      // Use the same bounded encoded-source check as local document opening.
      await readEncodedImageSource(asset.blob);
      marker.bytes = "present";
    } catch (cause) {
      if (cause instanceof ImageAssetError) marker.bytes = "invalid";
    }
  }
  options.signal?.throwIfAborted();
  return report;
}
