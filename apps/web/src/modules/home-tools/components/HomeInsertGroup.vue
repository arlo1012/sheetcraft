<script setup lang="ts">
import { useHomeToolActions } from "../home-tool-actions";
import RibbonButton from "../../../shared/ribbon/RibbonButton.vue";
import { Link2 } from "lucide-vue-next";
import { useAppI18n } from "../../../shared/i18n";
import ImageInsertMenu from "../../../shared/images/ImageInsertMenu.vue";

defineProps<{ disabled: boolean; hyperlinkDisabled?: boolean; imageDisabled?: boolean }>();
const { insertImage, insertHyperlink } = useHomeToolActions();
const { t } = useAppI18n();
</script>

<template>
  <section
    class="home-insert-group"
    data-ribbon-group="insert"
    role="group"
    :aria-label="t('ribbon.insertTools')"
  >
    <RibbonButton
      variant="tall"
      :label="t('hyperlinks.insert')"
      :text="t('hyperlinks.insert')"
      :disabled="hyperlinkDisabled ?? disabled"
      data-ribbon-action="insert-hyperlink"
      @activate="insertHyperlink"
      ><Link2 aria-hidden="true"
    /></RibbonButton>
    <ImageInsertMenu :disabled="imageDisabled ?? disabled" @insert-image="insertImage" />
  </section>
</template>

<style scoped lang="scss">
@use "../../../shared/ribbon/ribbon-layout" as ribbon;

.home-insert-group {
  @include ribbon.columns;
}
</style>
