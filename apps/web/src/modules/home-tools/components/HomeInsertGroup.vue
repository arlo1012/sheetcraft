<script setup lang="ts">
import RibbonButton from "../../../shared/ribbon/RibbonButton.vue";
import { Link2 } from "lucide-vue-next";
import { useAppI18n } from "../../../shared/i18n";
import ImageInsertMenu from "../../../shared/images/ImageInsertMenu.vue";

defineProps<{ disabled: boolean; hyperlinkDisabled?: boolean; imageDisabled?: boolean }>();
const emit = defineEmits<{ insertImage: [mode: "cell" | "floating"]; insertHyperlink: [] }>();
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
      @activate="emit('insertHyperlink')"
      ><Link2 aria-hidden="true"
    /></RibbonButton>
    <ImageInsertMenu
      :disabled="imageDisabled ?? disabled"
      @insert-image="emit('insertImage', $event)"
    />
  </section>
</template>

<style scoped lang="scss">
@use "../../../shared/ribbon/ribbon-layout" as ribbon;

.home-insert-group {
  @include ribbon.columns;
}
</style>
