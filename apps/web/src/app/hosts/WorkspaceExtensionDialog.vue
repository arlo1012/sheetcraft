<script setup lang="ts">
import { computed, onScopeDispose, ref } from "vue";
import { workspaceLayout, type useWorkspaceLayout } from "../composables/useWorkspaceLayout";
import { Checkbox } from "tdesign-vue-next/es/checkbox";
import { Dialog } from "tdesign-vue-next/es/dialog";
import { Button } from "tdesign-vue-next/es/button";
import { Switch } from "tdesign-vue-next/es/switch";
import DialogFooter from "../../shared/dialog/DialogFooter.vue";
import { useAppI18n } from "../../shared/i18n";
import WorkspacePackageControls from "./WorkspacePackageControls.vue";
import WorkspaceSelectionPlugins from "./WorkspaceSelectionPlugins.vue";
import type { OpenPluginSelection } from "../selection-plugin-library";
import type { useOfficePaletteExtension } from "../../modules/office-palette/useOfficePaletteExtension";
import type { useProofreadingExtension } from "../../modules/text-proofreading/useProofreadingExtension";
import type { useTextReviewExtension } from "../../modules/review-tools/useTextReviewExtension";

const props = defineProps<{
  layout: ReturnType<typeof useWorkspaceLayout>;
  openPluginSelection: OpenPluginSelection;
  review: Pick<ReturnType<typeof useTextReviewExtension>, "enabled" | "setEnabled">;
  proof: ReturnType<typeof useProofreadingExtension>;
  palette: ReturnType<typeof useOfficePaletteExtension>;
}>();
const emit = defineEmits<{ close: [] }>();
const { t, locale } = useAppI18n();
const { selectedScheme, schemes, previous, issue } = props.palette;
const paletteFeedback = computed(() => {
  switch (issue.value) {
    case "storage-changed":
      return t("extensions.paletteStorageChanged");
    case "corrupt-storage":
      return t("extensions.paletteCorruptStorage");
    case "incompatible-storage":
      return t("extensions.paletteIncompatibleStorage");
    case "corrupt-previous":
      return t("extensions.paletteCorruptPrevious");
  }
});
const profile = ref({ ...props.layout.current.value });
function selectLayout(compact: boolean) {
  profile.value = { ...workspaceLayout(compact) };
}
async function applyLayout() {
  if (await props.layout.apply(profile.value)) emit("close");
}
onScopeDispose(() => {
  if (props.layout.busy.value) props.layout.cancel();
});
</script>

<template>
  <Dialog
    visible
    :header="t('extensions.title')"
    width="min(560px, calc(100vw - 28px))"
    placement="center"
    @close="emit('close')"
  >
    <div class="extension-manager" data-extension-manager>
      <section>
        <strong>{{ t("extensions.appearance") }}</strong>
        <p>{{ t("extensions.appearanceHelp") }}</p>
        <div class="extension-manager__actions">
          <Button
            data-layout-default
            theme="default"
            :disabled="layout.busy.value"
            @click="selectLayout(false)"
            >{{ t("extensions.standard") }}</Button
          >
          <Button
            data-layout-compact
            theme="default"
            :disabled="layout.busy.value"
            @click="selectLayout(true)"
            >{{ t("extensions.compact") }}</Button
          >
        </div>
        <div class="extension-manager__parts" role="group" :aria-label="t('extensions.appearance')">
          <Checkbox
            v-model="profile.toolbar"
            :disabled="layout.busy.value"
            data-layout-part="toolbar"
            >{{ t("extensions.toolbar") }}</Checkbox
          >
          <Checkbox v-model="profile.menu" :disabled="layout.busy.value" data-layout-part="menu">{{
            t("extensions.menu")
          }}</Checkbox>
          <Checkbox
            v-model="profile.formula"
            :disabled="layout.busy.value"
            data-layout-part="formula"
            >{{ t("extensions.formula") }}</Checkbox
          >
          <Checkbox
            v-model="profile.watch"
            :disabled="layout.busy.value"
            data-layout-part="watch"
            >{{ t("extensions.watch") }}</Checkbox
          >
          <Checkbox
            v-model="profile.sheetTabs"
            :disabled="layout.busy.value"
            data-layout-part="sheetTabs"
            >{{ t("extensions.sheetTabs") }}</Checkbox
          >
          <Checkbox
            v-model="profile.status"
            :disabled="layout.busy.value"
            data-layout-part="status"
            >{{ t("extensions.status") }}</Checkbox
          >
        </div>
        <Button
          data-layout-apply
          theme="primary"
          :loading="layout.busy.value"
          @click="applyLayout"
          >{{ t("extensions.applyLayout") }}</Button
        >
      </section>
      <section>
        <div class="extension-manager__row">
          <strong>{{ t("extensions.review") }}</strong>
          <Switch
            data-extension-review
            :aria-label="t('extensions.review')"
            :value="review.enabled.value"
            @change="review.setEnabled($event === true)"
          />
        </div>
        <p>{{ t("extensions.reviewHelp") }}</p>
      </section>
      <WorkspacePackageControls
        data-extension-pack="proofreading"
        :extension="proof"
        :title="t('extensions.proof')"
        :builtin="t('extensions.builtin')"
        consent="extensions.consent"
      />
      <WorkspacePackageControls
        data-extension-pack="office-palette"
        :extension="palette"
        :title="t('extensions.palette')"
        :builtin="t('extensions.standardColors')"
        :feedback="paletteFeedback"
        :can-remove="issue === 'corrupt-storage'"
        :block-check="issue === 'corrupt-storage' || issue === 'incompatible-storage'"
        consent="extensions.paletteConsent"
      >
        <div class="extension-manager__actions" role="group" :aria-label="t('extensions.palette')">
          <Button
            v-for="scheme in schemes"
            :key="scheme.id"
            :data-palette-scheme="scheme.id"
            :aria-pressed="selectedScheme?.id === scheme.id"
            :theme="selectedScheme?.id === scheme.id ? 'primary' : 'default'"
            variant="base"
            :disabled="palette.busy.value"
            @click="palette.selectScheme(scheme.id)"
            >{{ scheme.name[locale === "zh-CN" ? "zh-CN" : "en-US"] }}</Button
          >
        </div>
        <div v-if="selectedScheme" aria-hidden="true" class="extension-manager__swatches">
          <span
            v-for="color in selectedScheme.colors"
            :key="color"
            :style="{ backgroundColor: color }"
          />
        </div>
        <template #actions>
          <Button
            v-if="previous"
            theme="default"
            data-palette-rollback
            :disabled="palette.busy.value"
            @click="palette.rollback"
          >
            {{ t("extensions.rollback", { version: previous.version }) }}
          </Button>
        </template>
      </WorkspacePackageControls>
      <WorkspaceSelectionPlugins :open-selection="openPluginSelection" />
    </div>
    <template #footer>
      <DialogFooter>
        <Button theme="primary" data-release-close @click="emit('close')">{{
          t("extensions.close")
        }}</Button>
      </DialogFooter>
    </template>
  </Dialog>
</template>

<style scoped lang="scss">
.extension-manager {
  display: grid;
  gap: 12px;
  max-height: min(620px, 65vh);
  overflow: auto;
  &__swatches {
    display: grid;
    grid-template-columns: repeat(10, 1fr);
    height: 14px;
    gap: 2px;
    margin-top: 8px;
  }
  &__parts {
    display: flex;
    flex-wrap: wrap;
    gap: 8px 16px;
    margin: 14px 0;
  }

  section {
    background: var(--sheetcraft-surface-dialog-card);
    border-radius: var(--sheetcraft-radius-small);
    padding: 14px 16px;
  }
  p {
    margin: 6px 0 0;
    color: var(--sheetcraft-text-secondary);
    line-height: 1.6;
  }
  &__row,
  &__actions {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  &__row {
    justify-content: space-between;
  }
  &__actions {
    flex-wrap: wrap;
    margin-top: 12px;
  }
}
</style>
