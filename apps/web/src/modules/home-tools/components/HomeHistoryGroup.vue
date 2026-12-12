<script setup lang="ts">
import { useHomeToolActions } from "../home-tool-actions";
import { Eraser, Paintbrush, Redo2, Undo2 } from "lucide-vue-next";
import { createClearCellStylePatch } from "@sheetcraft/core/style";
import { useAppI18n } from "../../../shared/i18n";
import RibbonButton from "../../../shared/ribbon/RibbonButton.vue";

const props = defineProps<{
  disabled: boolean;
  formatPainterActive?: boolean;
  formatPainterSticky?: boolean;
}>();

const { format, history } = useHomeToolActions();

const { t } = useAppI18n();
</script>

<template>
  <section
    class="home-history-group"
    data-ribbon-group="history"
    role="group"
    :aria-label="t('ribbon.historyTools')"
  >
    <div class="home-history-group__row" data-ribbon-row="1">
      <RibbonButton :label="t('ribbon.undo')" data-ribbon-action="undo" @activate="history.undo">
        <Undo2 aria-hidden="true" />
      </RibbonButton>
      <RibbonButton :label="t('ribbon.redo')" data-ribbon-action="redo" @activate="history.redo">
        <Redo2 aria-hidden="true" />
      </RibbonButton>
    </div>
    <div class="home-history-group__row" data-ribbon-row="2">
      <RibbonButton
        :label="t('ribbon.formatPainter')"
        :disabled="disabled"
        :pressed="formatPainterActive"
        :data-format-painter-sticky="formatPainterSticky ? 'true' : undefined"
        data-ribbon-action="format-painter"
        @activate="format.activateFormatPainter"
        @dblclick="!props.disabled && format.activateFormatPainter(true)"
      >
        <Paintbrush aria-hidden="true" />
      </RibbonButton>
      <RibbonButton
        :label="t('ribbon.clearFormatting')"
        :disabled="disabled"
        data-ribbon-action="clear-formatting"
        @activate="format.applyCellStyle(createClearCellStylePatch())"
      >
        <Eraser aria-hidden="true" />
      </RibbonButton>
    </div>
  </section>
</template>

<style scoped lang="scss">
@use "../../../shared/ribbon/ribbon-layout" as ribbon;

.home-history-group {
  @include ribbon.compact;

  padding-right: 8px;
  padding-left: 8px;

  &__row {
    @include ribbon.row;
  }
}
</style>
