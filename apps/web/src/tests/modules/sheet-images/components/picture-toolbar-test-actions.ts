import { vi } from "vitest";
import type { PictureToolbarActions } from "../../../../modules/sheet-images/components/PictureToolbar.vue";

export function pictureToolbarTestActions() {
  return {
    insertImage: vi.fn(),
    openFormat: vi.fn(),
    rotate: vi.fn(),
    flip: vi.fn(),
    group: vi.fn(),
    ungroup: vi.fn(),
    align: vi.fn(),
    setAlignmentReference: vi.fn(),
    layer: vi.fn(),
    toggleSelectionPane: vi.fn(),
    compress: vi.fn(),
    batchSize: vi.fn(),
    exportPictures: vi.fn(),
    setPreviewOnDoubleClick: vi.fn(),
    printPictures: vi.fn(),
  } satisfies PictureToolbarActions;
}
