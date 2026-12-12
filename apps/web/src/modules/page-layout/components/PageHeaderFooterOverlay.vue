<script setup lang="ts">
import { computed, type CSSProperties } from "vue";
import { useAppI18n } from "../../../shared/i18n";
import { getSheetHeaderFooterOptions, type SheetPageSetup } from "@sheetcraft/core/page-setup";
import { parseHeaderFooterRuns } from "../header-footer-text";
import {
  getHeaderFooterParts,
  getPageHeaderFooterVariant,
  HEADER_FOOTER_PARTS,
  HEADER_FOOTER_SECTIONS,
  type HeaderFooterEditTarget,
  type HeaderFooterSection,
  type HeaderFooterVariant,
} from "../header-footer-editor";
import type { SheetRenderFrame } from "../../sheet-rendering/sheet-render-frame";
import type { PageViewPaintState, PageViewPage } from "../../sheet-rendering/page-view-types";
import PageHeaderFooterField from "./PageHeaderFooterField.vue";

const props = withDefaults(
  defineProps<{
    state: PageViewPaintState;
    frame: SheetRenderFrame;
    setup: SheetPageSetup;
    sheetName: string;
    disabled: boolean;
    pageCount: number;
    fileName?: string;
  }>(),
  { fileName: "Workbook.xlsx" },
);
const emit = defineEmits<{ open: [target: HeaderFooterEditTarget] }>();
const { t } = useAppI18n();
const headerFooter = computed(() => getSheetHeaderFooterOptions(props.setup));
const now = new Date();
const uiScale = computed(() => props.state.uiScale ?? 1);
const fontScale = computed(() => (headerFooter.value.scaleWithDocument ? 1 : uiScale.value));

function variant(page: PageViewPage): HeaderFooterVariant {
  return getPageHeaderFooterVariant(headerFooter.value, page.pageNumber ?? 1);
}

function parts(section: HeaderFooterSection, page: PageViewPage) {
  return getHeaderFooterParts(props.setup, headerFooter.value, variant(page), section);
}
function rowHeight(section: HeaderFooterSection, page: PageViewPage): number {
  const values = parts(section, page);
  return Math.max(
    28 * uiScale.value,
    ...HEADER_FOOTER_PARTS.map((part) => {
      const runs = parseHeaderFooterRuns(values[part]);
      const lines = Math.max(1, values[part].split(/\r?\n/).length);
      const size = Math.max(10, ...runs.map((run) => run.format.fontSize));
      return Math.ceil(((size * 4 * fontScale.value * lines) / 3) * 1.2 + 4);
    }),
  );
}
function availableHeight(section: HeaderFooterSection): number {
  const outer = props.setup.margins[section === "header" ? "top" : "bottom"];
  return Math.max(0, (outer - props.setup.margins[section]) / props.state.millimetresPerUnit);
}
function sectionVisible(section: HeaderFooterSection, page: PageViewPage): boolean {
  if (props.state.showWhiteSpace === false) return false;
  if (props.disabled && sectionEmpty(section, page)) return false;
  return availableHeight(section) >= 18 * uiScale.value;
}
function style(page: PageViewPage, section: HeaderFooterSection): CSSProperties {
  const { bodyScrollPosition: scroll } = props.frame.layout;
  const options = headerFooter.value;
  const height = Math.min(rowHeight(section, page), availableHeight(section));
  const offset = props.setup.margins[section] / props.state.millimetresPerUnit;
  const anchor =
    section === "header"
      ? page.paperRect.y + offset
      : page.paperRect.y + page.paperRect.height - offset;
  const left = options.alignWithMargins ? page.contentRect.x : page.paperRect.x;
  const width = options.alignWithMargins ? page.contentRect.width : page.paperRect.width;
  return {
    left: `${left - scroll.x}px`,
    top: `${section === "header" ? anchor - scroll.y : anchor - height - scroll.y}px`,
    width: `${width}px`,
    height: `${height}px`,
    paddingInline: options.alignWithMargins ? undefined : "4px",
    boxSizing: "border-box",
  };
}
function sectionEmpty(section: HeaderFooterSection, page: PageViewPage): boolean {
  const values = parts(section, page);
  return HEADER_FOOTER_PARTS.every((part) => parseHeaderFooterRuns(values[part]).length === 0);
}
</script>

<template>
  <div
    class="page-header-footer-overlay"
    :style="{
      left: `${frame.body.x}px`,
      top: `${frame.body.y}px`,
      width: `${frame.body.width}px`,
      height: `${frame.body.height}px`,
    }"
    data-page-header-footer
    @keydown.stop
    @copy.stop
    @cut.stop
    @paste.stop
  >
    <template v-for="page in state.pages" :key="`${page.paperRect.x}:${page.paperRect.y}`">
      <template v-for="section in HEADER_FOOTER_SECTIONS" :key="section">
        <div
          v-if="sectionVisible(section, page)"
          class="page-header-footer-overlay__row"
          :data-page-section-row="section"
          :style="style(page, section)"
          :data-paper-number="section === 'header' ? page.pageNumber : undefined"
        >
          <PageHeaderFooterField
            v-for="part in HEADER_FOOTER_PARTS"
            :key="part"
            :value="parts(section, page)[part]"
            :section="section"
            :part="part"
            :placeholder="
              part === 'center' && sectionEmpty(section, page)
                ? t(section === 'header' ? 'pageLayout.addHeader' : 'pageLayout.addFooter')
                : undefined
            "
            :variant="variant(page)"
            :page-number="page.pageNumber"
            :page-count="pageCount"
            :sheet-name="sheetName"
            :file-name="fileName"
            :now="now"
            :font-scale="fontScale"
            :ui-scale="uiScale"
            :disabled="disabled"
            @open="emit('open', $event)"
          />
        </div>
      </template>
    </template>
  </div>
</template>

<style scoped lang="scss">
.page-header-footer-overlay {
  position: absolute;
  z-index: 3;
  pointer-events: none;
  overflow: hidden;
  &__row {
    position: absolute;
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    pointer-events: auto;
    overflow: hidden;
    &:hover :deep(.page-header-footer-field__preview:not(:disabled)) {
      outline: 1px solid var(--sheetcraft-border-control);
      outline-offset: -1px;
    }
  }
}
</style>
