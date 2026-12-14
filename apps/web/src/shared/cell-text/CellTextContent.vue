<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, type CSSProperties } from "vue";
import type { CellTextFontRun, FormulaValue } from "@sheetcraft/core/formula";
import type { CellStyle } from "@sheetcraft/core/style";
import type { CellNumberFormatPresentation } from "@sheetcraft/core/number-format";
import { getAttributedTextSegments } from "@sheetcraft/sheet-engine/attributed-text-layout";
import { DEFAULT_COLUMN_WIDTH, DEFAULT_ROW_HEIGHT } from "@sheetcraft/core/workbook";
import type { WorkbookTheme } from "@sheetcraft/core/workbook-theme";
import { browserCellTextMeasurer, cellTextFontRevision } from "./text-metrics";
import {
  isCellTextWrapped,
  layoutCellText,
  type CellTextFillFontRuns,
  type CellTextLayout,
} from "./text-presentation";
import {
  getCellTextScriptStyle,
  getCellTextSegmentCssStyle,
  getCellTextStrikethroughStyle,
  getCellTextUnderlineStyle,
  resolveCellStyleWithTheme,
} from "./font-presentation";

const props = defineProps<{
  text: string;
  textLayout?: CellTextLayout;
  fontRuns?: readonly CellTextFontRun[];
  fillFontRuns?: CellTextFillFontRuns;
  value?: FormulaValue;
  cellStyle?: Readonly<CellStyle>;
  theme?: WorkbookTheme;
  fill?: CellNumberFormatPresentation["fill"];
  width?: number;
  height?: number;
}>();
const root = ref<HTMLElement>();
const measuredWidth = ref(DEFAULT_COLUMN_WIDTH);
const measuredHeight = ref(DEFAULT_ROW_HEIGHT);
let observer: ResizeObserver | undefined;
onMounted(() => {
  if (props.textLayout || (props.width !== undefined && props.height !== undefined)) return;
  const measure = () => {
    if (!root.value) return;
    measuredWidth.value = root.value.clientWidth || DEFAULT_COLUMN_WIDTH;
    measuredHeight.value = root.value.clientHeight || DEFAULT_ROW_HEIGHT;
  };
  measure();
  if (typeof ResizeObserver !== "undefined") {
    observer = new ResizeObserver(measure);
    if (root.value) observer.observe(root.value);
  }
});
onBeforeUnmount(() => observer?.disconnect());
const layout = computed(() => {
  if (props.textLayout) return props.textLayout;
  void cellTextFontRevision.value;
  return layoutCellText({
    text: props.text,
    fontRuns: props.fontRuns,
    fillFontRuns: props.fillFontRuns,
    value: props.value,
    style: props.cellStyle,
    theme: props.theme,
    fill: props.fill,
    width: props.width ?? measuredWidth.value,
    height: props.height ?? measuredHeight.value,
    measurer: browserCellTextMeasurer,
  });
});
const effectiveCellStyle = computed(
  () =>
    layout.value.resolvedBaseStyle ??
    resolveCellStyleWithTheme(props.cellStyle, props.theme) ??
    props.cellStyle,
);
const placementStyle = computed<CSSProperties>(() => {
  const current = layout.value;
  return {
    left: `${current.x + current.rotationX}px`,
    top: `${current.y + current.rotationY}px`,
    transform: current.angle ? `rotate(${current.angle}deg)` : undefined,
  };
});
const bidiSegments = computed(
  () =>
    layout.value.bidiSegments ??
    (layout.value.bidiDocument
      ? getAttributedTextSegments(layout.value.bidiDocument, layout.value.font, {
          ...(effectiveCellStyle.value ? { baseStyle: effectiveCellStyle.value } : {}),
          ...(props.theme ? { theme: props.theme } : {}),
        })
      : []),
);
const allAttributedSegments = computed(() =>
  layout.value.canvasBidiRequired
    ? bidiSegments.value
    : layout.value.lines.flatMap((line) => line.segments ?? []),
);
const segmentDecorationMode = computed(() => {
  const segments = allAttributedSegments.value;
  const baseStyle = effectiveCellStyle.value;
  if (!segments.length) {
    return {
      perSegmentUnderline: false,
      perSegmentStrikethrough: false,
      perSegmentScript: false,
    };
  }
  return {
    perSegmentUnderline: segments.some((segment) => segment.underline !== baseStyle?.underline),
    perSegmentStrikethrough: segments.some(
      (segment) => Boolean(segment.strikethrough) !== Boolean(baseStyle?.strikethrough),
    ),
    perSegmentScript: segments.some((segment) => segment.fontScript !== baseStyle?.fontScript),
  };
});
const contentStyle = computed<CSSProperties>(() => ({
  ...placementStyle.value,
  width: `${layout.value.width}px`,
  height: `${layout.value.height}px`,
  fontFamily: layout.value.font.family,
  fontSize: `${layout.value.font.size}px`,
  fontWeight: layout.value.font.weight,
  fontStyle: layout.value.font.italic ? "italic" : undefined,
  ...(segmentDecorationMode.value.perSegmentUnderline
    ? {}
    : getCellTextUnderlineStyle(effectiveCellStyle.value)),
  lineHeight: `${layout.value.lineHeight}px`,
  ...(effectiveCellStyle.value?.textColor ? { color: effectiveCellStyle.value.textColor } : {}),
}));
const bidiStyle = computed<CSSProperties>(() => ({
  // Shared conservative advances reserve this same maximum for every estimated line.
  // Keep complete paragraphs native; measured wraps/justification are not pixel guarantees.
  lineHeight: `${layout.value.lineHeight}px`,
  whiteSpace: isCellTextWrapped(effectiveCellStyle.value) ? "pre-wrap" : "pre",
  overflowWrap: isCellTextWrapped(effectiveCellStyle.value) ? "anywhere" : undefined,
  textAlign:
    layout.value.horizontal === "distributed" || layout.value.horizontal === "justify"
      ? "justify"
      : layout.value.horizontal === "right" || layout.value.horizontal === "center"
        ? layout.value.horizontal
        : "left",
  textAlignLast: layout.value.horizontal === "distributed" ? "justify" : undefined,
}));
const scriptStyle = computed<CSSProperties>(() =>
  segmentDecorationMode.value.perSegmentScript
    ? {}
    : getCellTextScriptStyle(effectiveCellStyle.value),
);
const strikethroughStyle = computed<CSSProperties>(() =>
  segmentDecorationMode.value.perSegmentStrikethrough
    ? {}
    : getCellTextStrikethroughStyle(effectiveCellStyle.value),
);

function segmentStyle(segment: (typeof allAttributedSegments.value)[number]): CSSProperties {
  const mode = segmentDecorationMode.value;
  const contentFont = layout.value.font;
  return getCellTextSegmentCssStyle(
    {
      fontFamily: segment.font.family,
      ...(segment.font.size !== contentFont.size || mode.perSegmentScript
        ? { fontSize: segment.font.size }
        : {}),
      ...(segment.font.weight !== contentFont.weight ? { weight: segment.font.weight } : {}),
      ...(Boolean(segment.font.italic) !== Boolean(contentFont.italic)
        ? { italic: segment.font.italic }
        : {}),
      ...(segment.underline !== undefined ? { underline: segment.underline } : {}),
      ...(segment.strikethrough ? { strikethrough: true } : {}),
      ...(segment.fontScript !== undefined ? { fontScript: segment.fontScript } : {}),
      ...(segment.textColor !== undefined ? { textColor: segment.textColor } : {}),
    },
    {
      includeUnderline: mode.perSegmentUnderline,
      includeStrikethrough: mode.perSegmentStrikethrough,
      includeScript: mode.perSegmentScript,
    },
  );
}
</script>
<template>
  <div
    ref="root"
    class="cell-text"
    :dir="layout.direction"
    :data-cell-text-alignment="layout.horizontal"
    :aria-label="text"
  >
    <div class="cell-text__content" :style="contentStyle" aria-hidden="true">
      <span
        v-if="layout.canvasBidiRequired"
        class="cell-text__bidi-paragraph"
        :style="{ ...bidiStyle, ...scriptStyle }"
        ><span class="cell-text__strikethrough" :style="strikethroughStyle"
          ><span
            v-for="(segment, segmentIndex) in bidiSegments"
            :key="segmentIndex"
            :style="segmentStyle(segment)"
            >{{ segment.text }}</span
          ></span
        ></span
      >
      <template v-else
        ><span
          v-for="(line, index) in layout.lines"
          :key="index"
          class="cell-text__line"
          :style="{
            left: `${line.x}px`,
            top: `${line.y}px`,
            width: `${line.width}px`,
            height: `${line.height ?? layout.lineHeight}px`,
            lineHeight: line.height !== undefined ? `${line.height}px` : undefined,
            textAlign: line.align,
            textAlignLast: line.align,
            ...scriptStyle,
          }"
          ><span class="cell-text__strikethrough" :style="strikethroughStyle"
            ><template v-if="line.segments"
              ><span
                v-for="(segment, segmentIndex) in line.segments"
                :key="segmentIndex"
                :style="segmentStyle(segment)"
                >{{ segment.text }}</span
              ></template
            ><template v-else>{{ line.text }}</template></span
          ></span
        ></template
      >
    </div>
  </div>
</template>
<style scoped lang="scss">
.cell-text {
  position: relative;
  flex: 1 1 auto;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  &__content {
    position: absolute;
    transform-origin: 0 0;
  }
  &__bidi-paragraph {
    display: block;
    unicode-bidi: normal;
  }
  &__line {
    position: absolute;
    display: block;
    white-space: pre;
  }
  &__strikethrough {
    display: block;
  }
}
</style>
