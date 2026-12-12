<script setup lang="ts">
import { computed } from "vue";
import { Form as TForm, FormItem as TFormItem } from "tdesign-vue-next/es/form";
import { Select as TSelect } from "tdesign-vue-next/es/select";
import type { SelectValue } from "tdesign-vue-next/es/select/type";
import { Button as TButton } from "tdesign-vue-next/es/button";
import { Checkbox as TCheckbox } from "tdesign-vue-next/es/checkbox";
import {
  getSheetHeaderFooterOptions,
  type SheetHeaderFooterParts,
  type SheetHeaderFooterOptions,
  type SheetPageSetup,
} from "@sheetcraft/core/page-setup";
import {
  HEADER_FOOTER_PARTS,
  HEADER_FOOTER_SECTIONS,
  type HeaderFooterEditTarget,
  type HeaderFooterSection,
} from "../header-footer-editor";
import { useAppI18n } from "../../../shared/i18n";
import PageHeaderFooterField from "./PageHeaderFooterField.vue";

const setup = defineModel<SheetPageSetup>("setup", { required: true });
const props = withDefaults(defineProps<{ sheetName?: string; fileName?: string }>(), {
  sheetName: "",
  fileName: "Workbook.xlsx",
});
const emit = defineEmits<{ customEdit: [target: HeaderFooterEditTarget] }>();
const { t } = useAppI18n();
const options = computed(() => getSheetHeaderFooterOptions(setup.value));
const presets = computed(() => [
  {
    value: "none",
    label: t("pageLayout.headerFooterNone"),
    parts: { left: "", center: "", right: "" },
  },
  {
    value: "page",
    label: t("pageLayout.headerFooterPageNumber"),
    parts: { left: "", center: "&P", right: "" },
  },
  {
    value: "pages",
    label: t("pageLayout.presetPageOfPages"),
    parts: { left: "", center: t("pageLayout.presetPageOfPagesText"), right: "" },
  },
  {
    value: "sheet",
    label: t("pageLayout.headerFooterSheetName"),
    parts: { left: "", center: "&A", right: "" },
  },
  {
    value: "file",
    label: t("pageLayout.headerFooterFileName"),
    parts: { left: "", center: "&F", right: "" },
  },
  {
    value: "date",
    label: t("pageLayout.headerFooterDate"),
    parts: { left: "", center: "&D", right: "" },
  },
]);
const presetOptions = computed(() => [
  ...presets.value.map(({ value, label }) => ({ value, label })),
  { value: "custom", label: t("pageLayout.headerFooterCustom") },
]);
function presetValue(parts: SheetHeaderFooterParts): string {
  return (
    presets.value.find(
      ({ parts: sample }) =>
        sample.left === parts.left &&
        sample.center === parts.center &&
        sample.right === parts.right,
    )?.value ?? "custom"
  );
}
function selectPreset(section: HeaderFooterSection, value: SelectValue): void {
  const preset = presets.value.find((preset) => preset.value === value);
  if (preset) setup.value = { ...setup.value, [section]: { ...preset.parts } };
  else if (value === "custom") emit("customEdit", { section, part: "left", variant: "odd" });
}
function patchOptions(patch: Partial<SheetHeaderFooterOptions>): void {
  setup.value = { ...setup.value, headerFooter: { ...options.value, ...patch } };
}
</script>

<template>
  <TForm class="page-setup-header-footer sheetcraft-form-grid" :data="setup" label-align="top">
    <div class="page-setup-header-footer__card">
      <TFormItem
        v-for="section in HEADER_FOOTER_SECTIONS"
        :key="section"
        :label="t(section === 'header' ? 'pageLayout.header' : 'pageLayout.footer')"
      >
        <div class="page-setup-header-footer__field">
          <div
            class="page-setup-header-footer__preview"
            :aria-label="
              t(section === 'header' ? 'pageLayout.headerPreview' : 'pageLayout.footerPreview')
            "
          >
            <PageHeaderFooterField
              v-for="part in HEADER_FOOTER_PARTS"
              :key="part"
              :value="setup[section][part]"
              :section="section"
              :part="part"
              variant="odd"
              :page-number="setup.firstPageNumber ?? 1"
              :page-count="1"
              :sheet-name="props.sheetName"
              :file-name="props.fileName"
              :placeholder="
                part === 'center' && !setup[section].left && !setup[section].right
                  ? t('pageLayout.preview')
                  : undefined
              "
              :ui-scale="part === 'center' ? 0.65 : undefined"
              :disabled="false"
              @open="emit('customEdit', $event)"
            />
          </div>
          <div class="page-setup-header-footer__row">
            <TSelect
              :model-value="presetValue(setup[section])"
              :options="presetOptions"
              :aria-label="t(section === 'header' ? 'pageLayout.header' : 'pageLayout.footer')"
              :data-page-setup="`${section}-preset`"
              @change="selectPreset(section, $event)"
            />
            <TButton
              theme="default"
              variant="base"
              :data-page-setup="`custom-${section}`"
              @click="emit('customEdit', { section, part: 'left', variant: 'odd' })"
            >
              {{ t(section === "header" ? "pageLayout.customHeader" : "pageLayout.customFooter") }}
            </TButton>
          </div>
        </div>
      </TFormItem>
    </div>
    <div class="page-setup-header-footer__options-card">
      <TCheckbox
        :checked="options.differentOddEven"
        data-page-setup-option="different-odd-even"
        @change="patchOptions({ differentOddEven: Boolean($event) })"
        >{{ t("pageLayout.headerFooterDifferentOddEven") }}</TCheckbox
      >
      <TCheckbox
        :checked="options.differentFirst"
        data-page-setup-option="different-first"
        @change="patchOptions({ differentFirst: Boolean($event) })"
        >{{ t("pageLayout.headerFooterDifferentFirst") }}</TCheckbox
      >
      <TCheckbox
        :checked="options.scaleWithDocument"
        data-page-setup-option="scale-with-document"
        @change="patchOptions({ scaleWithDocument: Boolean($event) })"
        >{{ t("pageLayout.headerFooterScaleWithDocument") }}</TCheckbox
      >
      <TCheckbox
        :checked="options.alignWithMargins"
        data-page-setup-option="align-with-margins"
        @change="patchOptions({ alignWithMargins: Boolean($event) })"
        >{{ t("pageLayout.headerFooterAlignWithMargins") }}</TCheckbox
      >
    </div>
  </TForm>
</template>

<style scoped lang="scss">
@use "./page-setup-panel" as panel;
.page-setup-header-footer {
  @include panel.panel;
  display: grid;
  gap: 10px;
  &__card {
    @include panel.card;
  }
  &__field {
    width: 100%;
    min-width: 0;
    display: grid;
    gap: 6px;
  }
  &__preview {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    height: 48px;
    box-sizing: border-box;
    border: 1px solid var(--sheetcraft-border-divider);
    border-radius: var(--sheetcraft-radius-floating-item);
    background: var(--sheetcraft-surface-panel);
    overflow: hidden;
  }
  &__row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    width: 100%;
    gap: var(--sheetcraft-space-2);
    align-items: center;
  }
  &__options-card {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 6px 14px;
    padding: 9px 12px;
    border-radius: var(--sheetcraft-radius-dialog-card);
    background: var(--sheetcraft-surface-dialog-card);
  }
}
</style>
