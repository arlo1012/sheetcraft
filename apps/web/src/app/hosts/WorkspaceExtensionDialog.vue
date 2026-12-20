<script setup lang="ts">
import { onScopeDispose, ref } from "vue";
import { workspaceLayout, type useWorkspaceLayout } from "../composables/useWorkspaceLayout";
import { Checkbox } from "tdesign-vue-next/es/checkbox";
import { Dialog } from "tdesign-vue-next/es/dialog";
import { Button } from "tdesign-vue-next/es/button";
import { Switch } from "tdesign-vue-next/es/switch";
import DialogFooter from "../../shared/dialog/DialogFooter.vue";
import { useAppI18n } from "../../shared/i18n";
import WorkspaceSelectionPlugins from "./WorkspaceSelectionPlugins.vue";
import type { OpenPluginSelection } from "../selection-plugin-library";
import type { useProofreadingExtension } from "../../modules/text-proofreading/useProofreadingExtension";
import type { useTextReviewExtension } from "../../modules/review-tools/useTextReviewExtension";

const props = defineProps<{
  layout: ReturnType<typeof useWorkspaceLayout>;
  openPluginSelection: OpenPluginSelection;
  review: Pick<ReturnType<typeof useTextReviewExtension>, "enabled" | "setEnabled">;
  proof: ReturnType<typeof useProofreadingExtension>;
}>();
const emit = defineEmits<{ close: [] }>();
const { t } = useAppI18n();
const { installed, active, busy, candidate, failed } = props.proof;
onScopeDispose(props.proof.cancel);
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
      <section>
        <strong>{{ t("extensions.proof") }}</strong>
        <p role="status" data-release-status>
          {{
            installed
              ? t(active ? "extensions.active" : "extensions.installed", {
                  version: installed.version,
                })
              : t("extensions.builtin")
          }}
        </p>
        <template v-if="candidate">
          <p>{{ t("extensions.consent", { version: candidate.version }) }}</p>
          <div class="extension-manager__actions">
            <Button theme="primary" :loading="busy" data-release-install @click="proof.install">{{
              t("extensions.install")
            }}</Button>
            <Button theme="default" data-release-cancel @click="proof.cancel">{{
              t("extensions.cancel")
            }}</Button>
          </div>
        </template>
        <div v-else class="extension-manager__actions">
          <Button theme="default" data-release-check :loading="busy" @click="proof.check">{{
            t("extensions.check")
          }}</Button>
          <template v-if="installed">
            <Button v-if="active" theme="default" data-release-disable @click="proof.disable">{{
              t("extensions.disable")
            }}</Button>
            <Button
              v-else
              theme="default"
              data-release-enable
              :disabled="busy"
              @click="proof.enable"
              >{{ t("extensions.enable") }}</Button
            >
            <Button theme="danger" variant="text" data-release-remove @click="proof.uninstall">{{
              t("extensions.remove")
            }}</Button>
          </template>
        </div>
      </section>
      <WorkspaceSelectionPlugins :open-selection="openPluginSelection" />
    </div>
    <template #footer>
      <DialogFooter
        :status="failed ? t('extensions.failed') : undefined"
        theme="error"
        status-role="alert"
      >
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
