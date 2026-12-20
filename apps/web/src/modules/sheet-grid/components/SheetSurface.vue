<script setup lang="ts">
import type { CellTextFontRun } from "@sheetcraft/core/formula";
import { areCellTextFontRunsEqual } from "@sheetcraft/core/text-font-runs";
import type { WorkbookTheme } from "@sheetcraft/core/workbook-theme";
import { computed, onBeforeUnmount, onMounted, ref, useId, watch } from "vue";
import { Button } from "tdesign-vue-next/es/button";
import CellTextContent from "../../../shared/cell-text/CellTextContent.vue";
import { getAttributedDomCells } from "../canvas/attributed-dom-overlay";
import {
  ensureCellFontResource,
  getCellFontResourceFamilies,
  retryCellFontResource,
  useCellFontResources,
} from "../../../shared/cell-text/font-resources";
import { findLocalSymbolFont } from "../../../shared/cell-text/local-font-source";
import type { CellAddress } from "@sheetcraft/core/workbook";
import type { SheetPageDecoration } from "@sheetcraft/core/page-decoration";
import type { ExcelDateSystem } from "@sheetcraft/core/formula";
import type { Rect, SheetGeometry } from "@sheetcraft/sheet-engine/geometry";
import type { RowVisibilityIndex } from "@sheetcraft/sheet-engine/visibility";
import { useAppI18n } from "../../../shared/i18n";
import {
  browserCellTextMeasurer,
  cellTextFontRevision,
} from "../../../shared/cell-text/text-metrics";
import {
  createCellPresentationCache,
  createSheetCanvasScene,
  getCanvasViewportKey,
  type SheetCanvasScene,
} from "../../sheet-rendering/canvas/cell-scene";
import {
  createBorderPaintPlan,
  paintSheetBorders,
  type SheetBorderPaintPlan,
} from "../../sheet-rendering/canvas/border-painter";
import { createCanvasImageCache } from "../../../shared/images/canvas-image-cache";
import { paintCellFill } from "../../sheet-rendering/canvas/cell-fill-painter";
import { isCellCaretVisible } from "../cell-caret";
import {
  layoutCellText,
  isCellTextWrapped,
  type CellTextLayout,
} from "../../../shared/cell-text/text-presentation";
import {
  clearCanvasTextMetrics,
  paintCellText,
} from "../../sheet-rendering/canvas/cell-text-painter";
import {
  paintSheetCellIndicators,
  paintSheetScene,
} from "../../sheet-rendering/canvas/scene-painter";
import type { SheetDisplaySnapshot } from "../../sheet-rendering/canvas/sheet-display-snapshot";
import type { SheetRenderFrame } from "../../sheet-rendering/sheet-render-frame";
import type { SheetRenderEnvironment } from "../rendering/useSheetRenderEnvironment";
import { createSheetRenderScheduler } from "../rendering/render-scheduler";
import { paintSheetHeaders, type HeaderPaintState } from "../rendering/header-painter";
import type { SheetOverlayState } from "../rendering/overlay-types";
import {
  paintSheetUnderlay,
  paintSheetForeground,
  paintSheetChrome,
} from "../rendering/overlay-painter";
import type { PageViewPaintState } from "../../sheet-rendering/page-view-types";
import type { SheetPagination } from "@sheetcraft/sheet-engine/page-layout";
import {
  clipPageBreakPreviewOutside,
  clipPageBreakPreviewPrintArea,
  clipPageContents,
  paintPageBreakPreviewBackground,
  paintPageLayoutBackground,
  PAGE_LAYOUT_DESKTOP_COLOR,
  paintPageBreakPreview,
} from "../../page-layout/rendering/page-view-painter";
import {
  paintSheetBackground,
  paintSheetWatermark,
} from "../../page-decorations/page-decoration-painter";
import { paintPageBreakGuides } from "../../page-layout/rendering/page-break-guides";

const props = withDefaults(
  defineProps<{
    display: SheetDisplaySnapshot;
    geometry: SheetGeometry;
    rows: RowVisibilityIndex;
    frame: SheetRenderFrame;
    environment: SheetRenderEnvironment;
    pageView?: PageViewPaintState;
    pageBreakGuides?: Pick<SheetPagination, "rowBreaks" | "columnBreaks">;
    headers: Omit<HeaderPaintState, "frame" | "palette">;
    overlays: SheetOverlayState;
    activeCell: CellAddress;
    editing: boolean;
    draftText?: string;
    composing?: boolean;
    draftSelection?: { start: number; end: number };
    draftRuns?: readonly CellTextFontRun[];
    sourceRuns?: readonly CellTextFontRun[];
    displayText?: string;
    errorCells?: Pick<ReadonlySet<string>, "has">;
    errorIndicatorColor?: string | null;
    label: string;
    title?: string;
    cursor?: string;
    showGridLines?: boolean;
    locale?: string;
    dateSystem?: ExcelDateSystem;
    showFormulas?: boolean;
    imageAssetUrls?: ReadonlyMap<string, string>;
    imageTheme?: WorkbookTheme;
    loadingImageAssetIds?: ReadonlySet<string>;
    paintImages?: (context: CanvasRenderingContext2D) => void;
    pageDecoration?: SheetPageDecoration;
  }>(),
  { showGridLines: true, locale: "en-US", dateSystem: "1900" },
);
const emit = defineEmits<{
  pointerdown: [event: PointerEvent];
  pointermove: [event: PointerEvent];
  pointerleave: [event: PointerEvent];
  doubleClick: [event: MouseEvent];
  contextmenu: [event: MouseEvent];
  keydown: [event: KeyboardEvent];
  blur: [];
}>();
defineSlots<{
  "active-cell"?: (props: {
    cellRect: Rect;
    gridLineWidth: number;
    draftLayout?: CellTextLayout;
    nativeDraft?: boolean;
  }) => unknown;
}>();
const { t } = useAppI18n();
const surfaceCanvas = ref<HTMLCanvasElement>();
const foregroundCanvas = ref<HTMLCanvasElement>();
const foregroundAvailable = ref(false);
const activeEditorId = `sheet-cell-editor-${useId().replaceAll(":", "")}`;
const viewportKey = computed(() => getCanvasViewportKey(props.frame.layout));
const presentationCache = createCellPresentationCache(browserCellTextMeasurer);
let scene: SheetCanvasScene | undefined;
const sceneRevision = ref(0);
const fontResources = useCellFontResources();
const visibleFontFamilies = ref<readonly string[]>([]);
const hasFontProjectionWarning = ref(false);
const attributedDomCells = computed(() => {
  void sceneRevision.value;
  return getAttributedDomCells({
    scene,
    frame: props.frame,
    editingCell: props.editing && !keepCellText.value ? props.activeCell : undefined,
    pageView: props.pageView,
  });
});
const renderedAttributedDomCells = computed(() =>
  foregroundAvailable.value ? attributedDomCells.value : [],
);
const failedFontFamilies = computed(() =>
  visibleFontFamilies.value.filter(
    (family) => fontResources.resources.value.get(family)?.state === "error",
  ),
);
const failedFontLabels = computed(() =>
  failedFontFamilies.value
    .map((family) => findLocalSymbolFont(family)?.displayFamily ?? family)
    .join(", "),
);
function retryVisibleFonts(): void {
  for (const family of failedFontFamilies.value)
    void retryCellFontResource(family).catch(() => undefined);
}
let borderPlan: SheetBorderPaintPlan | undefined;
let context: CanvasRenderingContext2D | null = null;
let foregroundContext: CanvasRenderingContext2D | null = null;
let contentDirty = true;
let overlayDirty = true;
let scheduler: ReturnType<typeof createSheetRenderScheduler> | undefined;
const images = createCanvasImageCache(() => invalidate());
const backgroundImages = createCanvasImageCache(() => invalidate());
const watermarkImages = createCanvasImageCache(() => invalidate());
const headerPalette = computed(() => {
  const base = props.environment.headers;
  const pageMode = props.pageView?.mode === "page-layout";
  const uiScale = props.pageView?.uiScale ?? 1;
  if (!pageMode && uiScale === 1) return base;
  return {
    ...base,
    font: base.font.replace(
      /([\d.]+)px/,
      (_match, size) => `${(pageMode ? 10 : Number(size)) * uiScale}px`,
    ),
  };
});
const sizeStyle = computed(() => ({
  width: `${props.frame.size.width}px`,
  height: `${props.frame.size.height}px`,
}));

const activeEditor = computed(() => {
  const { layout, body } = props.frame;
  const address = layout.getAnchorForAddress(props.activeCell);
  const merged = layout.getMergedRangeAt(address);
  const fragments = merged ? layout.getRangePaneRects(merged) : undefined;
  const paneId = fragments?.[0]?.paneId ?? layout.getPaneForAddress(address);
  const rect = fragments?.[0]?.rect ?? layout.getCellViewportRect(address);
  if (!rect) return undefined;
  const clip = props.frame.panes[paneId].clip;
  // Match the canvas grid's whole backing pixels, including fractional DPR and sheet zoom.
  const density = props.environment.density;
  const gridLineWidth = Math.max(1, Math.round(density)) / (density * props.frame.scale);
  return {
    paneId,
    cellRect: rect,
    gridLineWidth,
    paneStyle: {
      left: `${body.x + clip.x}px`,
      top: `${body.y + clip.y}px`,
      width: `${clip.width}px`,
      height: `${clip.height}px`,
      clipPath: `inset(${props.editing && rect.y === clip.y ? -gridLineWidth : 0}px 0px 0px ${props.editing && rect.x === clip.x ? -gridLineWidth : 0}px)`,
    },
    anchorStyle: { left: `${rect.x - clip.x}px`, top: `${rect.y - clip.y}px` },
  };
});
// Reuse the display painter for inline drafts. Native editing still owns the
// caret, text selection, composition and any draft requiring scrolling.
const inlineDraft = computed(() => {
  const text = props.draftText;
  const editor = activeEditor.value;
  if (!editor || !text || text.length > 1024 || text.startsWith("=")) return;
  const style = props.display.getCellStyle(props.activeCell);
  if (
    style?.horizontalAlign === "justify" ||
    style?.horizontalAlign === "distributed" ||
    style?.textRotation ||
    style?.shrinkToFit ||
    ["fill", "centerContinuous"].includes(style?.horizontalAlign ?? "")
  )
    return;
  const rect = editor.cellRect;
  const width = rect.width - 1;
  const height = rect.height - 1;
  if (width <= 0 || height <= 0) return;
  void cellTextFontRevision.value;
  const layout = layoutCellText({
    text,
    style,
    width,
    height,
    fontRuns: props.draftRuns,
    theme: props.display.theme,
    value: props.display.getComputedValue(props.activeCell),
    measurer: browserCellTextMeasurer,
  });
  if (layout.canvasBidiRequired || layout.direction === "rtl" || !layout.lines.length) return;
  const clip = props.frame.panes[editor.paneId].clip;
  // Keep the original line breaks and baseline. Only grow the editing bounds,
  // never the underlying row or the column used for wrapping.
  const neededWidth = isCellTextWrapped(style)
    ? rect.width
    : Math.ceil(layout.x + layout.width + 6);
  const neededHeight = Math.ceil(layout.y + layout.height + 3);
  const expanded = neededHeight > rect.height;
  const maxWidth = clip.x + clip.width - rect.x;
  // Cover whole columns so an occupied neighbour cannot leave a partial
  // glyph at the trailing edge of the temporary editor.
  let visibleWidth = rect.width;
  if (neededWidth > rect.width) {
    const viewport = props.frame.layout;
    const pane = viewport.panes[editor.paneId];
    for (const column of pane.columns) {
      if (column.index <= props.activeCell.column) continue;
      const next = viewport.getCellViewportRect(
        { row: props.activeCell.row, column: column.index },
        editor.paneId,
      );
      if (!next) continue;
      visibleWidth = Math.max(visibleWidth, Math.min(maxWidth, next.x + next.width - rect.x));
      if (visibleWidth >= neededWidth || visibleWidth >= maxWidth) break;
    }
  }
  if (layout.x < 0 || (neededWidth > rect.width && layout.horizontal !== "left")) return;
  const bounds =
    expanded || visibleWidth > rect.width
      ? {
          ...rect,
          width: visibleWidth,
          height: Math.max(rect.height, neededHeight),
        }
      : rect;
  return {
    overflowRight: visibleWidth > rect.width,
    needsScroll: neededWidth > visibleWidth || bounds.y + bounds.height > clip.y + clip.height,
    layout,
    style,
    rect: bounds,
    original: rect,
    expanded,
    clip,
  };
});

// Keep unchanged glyphs on the original opaque canvas so their antialiasing
// and subpixel position survive the transition into edit mode.
const keepCellText = computed(() => {
  const draft = inlineDraft.value;
  if (
    !draft ||
    draft.overflowRight ||
    nativeDraft.value ||
    !props.draftText ||
    props.draftText !== props.displayText ||
    !areCellTextFontRunsEqual(props.draftRuns, props.sourceRuns)
  )
    return false;
  if (!draft.expanded) return true;
  // A double click in the visible portion should not uncover neighbouring cells.
  // Reveal the extra text when the caret moves past the clipped edge.
  return caretFits(draft.layout, draft.rect.width, draft.original.height);
});
function caretFits(layout: CellTextLayout, width: number, height: number) {
  const selection = props.draftSelection;
  return Boolean(
    props.draftText &&
    selection &&
    selection.start === selection.end &&
    isCellCaretVisible(
      props.draftText,
      layout,
      selection.end,
      width,
      height,
      browserCellTextMeasurer,
    ),
  );
}

const nativeDraft = computed(() => {
  const draft = inlineDraft.value;
  if (!draft) return false;
  const { clip, rect, layout } = draft;
  return (
    props.composing ||
    (draft.needsScroll &&
      !caretFits(layout, rect.width, Math.min(rect.height, clip.y + clip.height - rect.y)))
  );
});
const editorAnchorStyle = computed(() => {
  const editor = activeEditor.value;
  if (!editor || !inlineDraft.value?.expanded || !keepCellText.value) return editor?.anchorStyle;
  return {
    ...editor.anchorStyle,
    width: inlineDraft.value.rect.width + "px",
    height: editor.cellRect.height + "px",
    overflow: "hidden",
  };
});
const editingOverlays = computed(() => {
  const draft = inlineDraft.value;
  return draft?.overflowRight ? { ...props.overlays, editingOverflowRight: true } : props.overlays;
});

function invalidate(): void {
  contentDirty = true;
  overlayDirty = true;
  scheduler?.invalidate();
}
function invalidateOverlay(): void {
  if (!foregroundContext) {
    invalidate();
    return;
  }
  overlayDirty = true;
  scheduler?.invalidate();
}
function rebuildScene(): void {
  scene = createSheetCanvasScene({
    display: props.display,
    layout: props.frame.layout,
    columnCount: props.geometry.columnCount,
    locale: props.locale,
    dateSystem: props.dateSystem,
    fontRevision: cellTextFontRevision.value,
    showFormulas: props.showFormulas,
    cache: presentationCache,
  });
  sceneRevision.value++;
  const families = new Set<string>();
  hasFontProjectionWarning.value = false;
  for (const pane of scene.panes)
    for (const cell of pane.cells) {
      if (!cell.content.text) continue;
      hasFontProjectionWarning.value ||= Boolean(cell.content.fontProjectionUnavailable);
      for (const family of getCellFontResourceFamilies(cell.content.style?.fontFamily ?? ""))
        families.add(family);
      for (const run of cell.content.fontRuns ?? [])
        if (run.fontFamily)
          for (const family of getCellFontResourceFamilies(run.fontFamily)) families.add(family);
    }
  const nextFamilies = [...families];
  const prevFamilies = visibleFontFamilies.value;
  if (
    nextFamilies.length !== prevFamilies.length ||
    nextFamilies.some((family, index) => family !== prevFamilies[index])
  ) {
    visibleFontFamilies.value = nextFamilies;
  }
  for (const family of families) void ensureCellFontResource(family).catch(() => undefined);
  borderPlan = createBorderPaintPlan(
    props.display.sheet,
    props.geometry,
    props.frame.layout,
    props.rows,
    props.display.getCellStyle,
  );
  invalidate();
}
function resize(element: HTMLCanvasElement, context: CanvasRenderingContext2D): void {
  const density = props.environment.density * props.frame.scale;
  const width = Math.ceil(props.frame.size.width * density);
  const height = Math.ceil(props.frame.size.height * density);
  if (element.width !== width || element.height !== height) {
    element.width = width;
    element.height = height;
  }
  context.setTransform(density, 0, 0, density, 0, 0);
}
function paint(): void {
  if (!context || !scene || !borderPlan) return;
  const frame = props.frame;
  const splitTextLayer = renderedAttributedDomCells.value.length > 0;
  const hasOverlayLayer = Boolean(foregroundContext && foregroundCanvas.value);
  const paintContent = contentDirty || !hasOverlayLayer;
  const paintOverlay = overlayDirty || contentDirty || !hasOverlayLayer;
  const pageBreakPreview =
    props.pageView?.mode === "page-break-preview" ? props.pageView : undefined;
  let printed: Rect | undefined;

  if (paintContent) {
    resize(surfaceCanvas.value!, context);
    context.fillStyle = props.environment.cells.background;
    context.fillRect(0, 0, frame.size.width, frame.size.height);
    context.save();
    context.translate(frame.body.x, frame.body.y);
    const backgroundUrl = props.pageDecoration?.backgroundAssetId
      ? props.imageAssetUrls?.get(props.pageDecoration.backgroundAssetId)
      : undefined;
    const watermarkUrl = props.pageDecoration?.watermark?.image?.assetId
      ? props.imageAssetUrls?.get(props.pageDecoration.watermark.image.assetId)
      : undefined;
    const watermarkImage = watermarkUrl ? watermarkImages.get(watermarkUrl) : undefined;
    const paintBackground = () =>
      paintSheetBackground(
        context!,
        backgroundUrl,
        backgroundUrl ? backgroundImages.get(backgroundUrl) : undefined,
        frame,
      );
    const paintScene = (showGridLines: boolean) => {
      paintSheetScene(context!, scene!, frame.layout, {
        palette: {
          ...props.environment.cells,
          errorIndicator: props.errorIndicatorColor ?? props.environment.cells.errorIndicator,
        },
        showGridLines,
        screenScale: frame.scale,
        skipBackground: Boolean(props.pageView) || Boolean(backgroundUrl),
        editingCell: props.editing && !keepCellText.value ? props.activeCell : undefined,
        editingTextWidth: inlineDraft.value?.rect.width,
        errorCells: props.errorCells,
        imageUrls: props.imageAssetUrls,
        imageTheme: props.imageTheme,
        images,
        imagePlaceholder: (id) =>
          t(props.loadingImageAssetIds?.has(id) ? "image.loading" : "image.assetUnavailable"),
        attributedBidiMode: splitTextLayer ? "dom" : "plain",
        skipCellIndicators: splitTextLayer,
      });
      // Use the same opaque backing surface as committed text for identical font rasterization.
      const draft = inlineDraft.value;
      if (draft && !keepCellText.value) {
        const { rect, clip, layout, style } = draft;
        context!.save();

        context!.beginPath();
        context!.rect(clip.x, clip.y, clip.width, clip.height);
        context!.clip();
        context!.beginPath();
        context!.rect(rect.x, rect.y, rect.width - 1, rect.height - 1);
        context!.clip();
        // The in-cell editor can temporarily cover occupied neighbours. The
        // original sheet is repainted on commit or cancel.
        if (draft.expanded || draft.overflowRight) {
          context!.fillStyle = props.environment.cells.background;
          context!.fillRect(rect.x, rect.y, rect.width, rect.height);
          paintCellFill(context!, rect, style);
        }
        if (!nativeDraft.value) {
          context!.translate(rect.x, rect.y);
          paintCellText(context!, layout, style, props.environment.cells.text);
        }
        context!.restore();
      }
    };
    if (props.pageView?.mode === "page-layout") {
      paintPageLayoutBackground(
        context,
        props.pageView,
        frame.layout.bodyScrollPosition,
        frame.layout.viewportSize,
        props.environment.cells.background,
        frame.scale,
      );
      // Cells stay inside the printable content. Restore this clip before painting
      // the watermark so its page-paper overlay remains visible in the margins.
      context.save();
      clipPageContents(context, props.pageView, frame.layout.bodyScrollPosition);
      // Background images tile on-screen only; a page-layout view still represents the sheet surface.
      paintBackground();
      paintScene(props.showGridLines);
      context.restore();
    } else if (pageBreakPreview) {
      printed = paintPageBreakPreviewBackground(
        context,
        pageBreakPreview,
        frame.layout.bodyScrollPosition,
        frame.layout.viewportSize,
        props.environment.cells.background,
      );
      paintBackground();
      context.save();
      if (clipPageBreakPreviewPrintArea(context, printed)) paintScene(props.showGridLines);
      context.restore();
      context.save();
      clipPageBreakPreviewOutside(context, printed, frame.layout.viewportSize);
      paintScene(false);
      context.restore();
    } else {
      paintBackground();
      paintScene(props.showGridLines);
    }
    if (!splitTextLayer) {
      paintSheetWatermark(context, props.pageDecoration, frame, props.pageView, watermarkImage);
      if (props.pageView?.mode === "page-layout")
        clipPageContents(context, props.pageView, frame.layout.bodyScrollPosition);
      paintSheetBorders(context, borderPlan, frame.layout);
      if (props.pageBreakGuides) paintPageBreakGuides(context, frame, props.pageBreakGuides);
      if (props.pageView?.mode === "page-break-preview")
        paintPageBreakPreview(
          context,
          props.pageView,
          frame.layout.bodyScrollPosition,
          frame.layout.viewportSize,
          frame.scale,
        );
      props.paintImages?.(context);
    }
    context.restore();
    contentDirty = false;
  }

  if (!paintOverlay) return;

  const overlayContext = hasOverlayLayer ? foregroundContext! : context;
  if (hasOverlayLayer && foregroundCanvas.value) {
    resize(foregroundCanvas.value, overlayContext);
    // Clear the entire backing store, including fractional-density edge pixels.
    // This layer must remain transparent between changed selections and objects.
    overlayContext.save();
    overlayContext.setTransform(1, 0, 0, 1, 0, 0);
    overlayContext.clearRect(0, 0, foregroundCanvas.value.width, foregroundCanvas.value.height);
    overlayContext.restore();
  }

  if (splitTextLayer) {
    const watermarkUrl = props.pageDecoration?.watermark?.image?.assetId
      ? props.imageAssetUrls?.get(props.pageDecoration.watermark.image.assetId)
      : undefined;
    const watermarkImage = watermarkUrl ? watermarkImages.get(watermarkUrl) : undefined;
    overlayContext.save();
    overlayContext.translate(frame.body.x, frame.body.y);
    const paintIndicators = () =>
      paintSheetCellIndicators(overlayContext, scene!, frame.layout, {
        errorIndicator: props.errorIndicatorColor ?? props.environment.cells.errorIndicator,
        editingCell: props.editing && !keepCellText.value ? props.activeCell : undefined,
        errorCells: props.errorCells,
      });
    if (props.pageView?.mode === "page-layout") {
      overlayContext.save();
      clipPageContents(overlayContext, props.pageView, frame.layout.bodyScrollPosition);
      paintIndicators();
      overlayContext.restore();
    } else if (pageBreakPreview) {
      const bounds =
        printed ??
        paintPageBreakPreviewBackground(
          overlayContext,
          pageBreakPreview,
          frame.layout.bodyScrollPosition,
          frame.layout.viewportSize,
          props.environment.cells.background,
        );
      overlayContext.save();
      if (clipPageBreakPreviewPrintArea(overlayContext, bounds)) paintIndicators();
      overlayContext.restore();
      overlayContext.save();
      clipPageBreakPreviewOutside(overlayContext, bounds, frame.layout.viewportSize);
      paintIndicators();
      overlayContext.restore();
    } else paintIndicators();
    paintSheetWatermark(
      overlayContext,
      props.pageDecoration,
      frame,
      props.pageView,
      watermarkImage,
    );
    overlayContext.restore();
  }

  paintSheetUnderlay(overlayContext, frame, editingOverlays.value, props.environment.overlays);

  if (splitTextLayer) {
    overlayContext.save();
    overlayContext.translate(frame.body.x, frame.body.y);
    if (props.pageView?.mode === "page-layout")
      clipPageContents(overlayContext, props.pageView, frame.layout.bodyScrollPosition);
    paintSheetBorders(overlayContext, borderPlan, frame.layout);
    if (props.pageBreakGuides) paintPageBreakGuides(overlayContext, frame, props.pageBreakGuides);
    if (props.pageView?.mode === "page-break-preview")
      paintPageBreakPreview(
        overlayContext,
        props.pageView,
        frame.layout.bodyScrollPosition,
        frame.layout.viewportSize,
        frame.scale,
      );
    overlayContext.restore();
  }

  paintSheetForeground(overlayContext, frame, editingOverlays.value, props.environment.overlays, 0);

  if (splitTextLayer) {
    overlayContext.save();
    overlayContext.translate(frame.body.x, frame.body.y);
    if (props.pageView?.mode === "page-layout")
      clipPageContents(overlayContext, props.pageView, frame.layout.bodyScrollPosition);
    props.paintImages?.(overlayContext);
    overlayContext.restore();
  }

  if (frame.headerSize.width || frame.headerSize.height)
    paintSheetHeaders(overlayContext, {
      ...props.headers,
      frame,
      backdrop: props.pageView?.mode === "page-layout" ? PAGE_LAYOUT_DESKTOP_COLOR : undefined,
      palette: headerPalette.value,
    });
  paintSheetChrome(overlayContext, frame, editingOverlays.value, props.environment.overlays);
  overlayDirty = false;
}
watch(
  [
    () => props.display,
    () => props.geometry,
    () => props.rows,
    viewportKey,
    () => props.frame.layout.freeze.rows,
    () => props.frame.layout.freeze.columns,
    () => props.locale,
    () => props.dateSystem,
    () => props.showFormulas,
    cellTextFontRevision,
    fontResources.revision,
  ],
  rebuildScene,
  { immediate: true, flush: "post" },
);
watch([() => props.frame, () => props.environment], () => invalidate(), { flush: "post" });
watch([() => props.pageView, () => props.pageBreakGuides], () => invalidate(), { flush: "post" });
watch(
  [
    () => props.showGridLines,
    () => props.errorCells,
    () => props.errorIndicatorColor,
    () => props.imageAssetUrls,
    () => props.pageDecoration,
    () => props.loadingImageAssetIds,
    () => props.paintImages,
    () => props.editing,
    keepCellText,
    nativeDraft,
    inlineDraft,
    () => (props.editing ? `${props.activeCell.row}:${props.activeCell.column}` : ""),
  ],
  () => invalidate(),
  { flush: "post" },
);
watch([() => props.headers, () => props.overlays], () => invalidateOverlay(), {
  flush: "post",
});
watch(cellTextFontRevision, clearCanvasTextMetrics, { flush: "sync" });
watch(
  foregroundCanvas,
  (element) => {
    foregroundContext = element?.getContext("2d", { alpha: true }) ?? null;
    foregroundAvailable.value = Boolean(foregroundContext);
    invalidate();
  },
  { flush: "post" },
);
onMounted(() => {
  context = surfaceCanvas.value!.getContext("2d", { alpha: false });
  scheduler = createSheetRenderScheduler(paint);
  invalidate();
});
onBeforeUnmount(() => {
  scheduler?.dispose();
  context = null;
  foregroundContext = null;
  images.dispose();
  backgroundImages.dispose();
  watermarkImages.dispose();
});
defineExpose({ invalidate });
</script>
<template>
  <div class="sheet-surface" :style="sizeStyle">
    <canvas
      ref="surfaceCanvas"
      class="sheet-surface__canvas"
      data-sheet-canvas
      data-sheet-surface
      tabindex="0"
      :aria-label="label"
      :title="title"
      :style="{ cursor }"
      @pointerdown="emit('pointerdown', $event)"
      @pointermove="emit('pointermove', $event)"
      @pointerleave="emit('pointerleave', $event)"
      @dblclick="emit('doubleClick', $event)"
      @contextmenu="emit('contextmenu', $event)"
      @keydown="emit('keydown', $event)"
      @blur="emit('blur')"
    />
    <div
      v-for="item in renderedAttributedDomCells"
      :key="item.key"
      class="sheet-surface__attributed-clip"
      :data-attributed-pane="item.paneId"
      aria-hidden="true"
      :style="{
        left: `${item.clip.x}px`,
        top: `${item.clip.y}px`,
        width: `${item.clip.width}px`,
        height: `${item.clip.height}px`,
      }"
    >
      <div
        class="sheet-surface__attributed-cell"
        :style="{
          left: `${item.placement.x}px`,
          top: `${item.placement.y}px`,
          width: `${item.placement.width}px`,
          height: `${item.placement.height}px`,
          color: item.cell.content.style?.textColor ?? environment.cells.text,
        }"
      >
        <CellTextContent
          :text="item.cell.content.text"
          :text-layout="item.cell.content.textLayout"
          :cell-style="item.cell.content.style"
          :width="item.placement.width"
          :height="item.placement.height"
        />
      </div>
    </div>
    <canvas
      ref="foregroundCanvas"
      class="sheet-surface__canvas sheet-surface__canvas--foreground"
      data-sheet-overlay-canvas
      :data-sheet-foreground-canvas="attributedDomCells.length ? '' : undefined"
      aria-hidden="true"
    />
    <div
      v-if="failedFontFamilies.length || hasFontProjectionWarning"
      class="sheet-surface__font-warning"
      role="status"
    >
      <template v-if="failedFontFamilies.length">
        <span>{{ t("symbolTools.cellFontUnavailable", { family: failedFontLabels }) }}</span>
        <Button size="small" variant="text" @click="retryVisibleFonts">
          {{ t("symbolTools.fontRetry") }}
        </Button>
      </template>
      <span v-else>{{ t("symbolTools.fontProjectionUnavailable") }}</span>
    </div>
    <div
      v-if="activeEditor"
      class="sheet-surface__editor-pane"
      :style="activeEditor.paneStyle"
      :data-editor-pane="activeEditor.paneId"
    >
      <div
        :id="activeEditorId"
        class="sheet-surface__editor-anchor"
        :style="editorAnchorStyle"
        data-cell-editor-anchor
      >
        <slot
          name="active-cell"
          :cell-rect="inlineDraft?.rect ?? activeEditor.cellRect"
          :gridLineWidth="activeEditor.gridLineWidth"
          :draftLayout="inlineDraft?.layout"
          :nativeDraft="nativeDraft"
        />
      </div>
    </div>
  </div>
</template>
<style scoped lang="scss">
.sheet-surface {
  position: absolute;
  top: 0;
  left: 0;
  z-index: 2;
  &__canvas {
    position: absolute;
    inset: 0;
    display: block;
    z-index: 0;
    width: 100%;
    height: 100%;
    outline: none;
    user-select: none;
    touch-action: none;
  }
  &__canvas--foreground {
    z-index: 2;
    pointer-events: none;
  }
  &__editor-pane {
    position: absolute;
    z-index: 5;
    pointer-events: none;
  }
  &__attributed-clip {
    position: absolute;
    z-index: 1;
    overflow: hidden;
    pointer-events: none;
    user-select: none;
  }
  &__attributed-cell {
    position: absolute;
    pointer-events: none;
  }
  &__font-warning {
    position: absolute;
    right: 8px;
    top: 8px;
    z-index: 4;
    max-width: min(420px, calc(100% - 16px));
    padding: 8px 12px;
    border: 1px solid var(--sheetcraft-border-subtle);
    border-radius: 6px;
    background: var(--sheetcraft-surface-panel);
    color: var(--sheetcraft-text-primary);
    font-size: 12px;
    line-height: 1.5;
  }
  &__editor-anchor {
    position: absolute;
  }
}
</style>
