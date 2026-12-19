<script setup lang="ts">
import { onScopeDispose } from "vue";
import { Dialog } from "tdesign-vue-next/es/dialog";
import { Button } from "tdesign-vue-next/es/button";
import { Switch } from "tdesign-vue-next/es/switch";
import DialogFooter from "../../shared/dialog/DialogFooter.vue";
import { useAppI18n } from "../../shared/i18n";
import type { useProofreadingExtension } from "../../modules/text-proofreading/useProofreadingExtension";
import type { useTextReviewExtension } from "../../modules/review-tools/useTextReviewExtension";

const props = defineProps<{
  review: Pick<ReturnType<typeof useTextReviewExtension>, "enabled" | "setEnabled">;
  proof: ReturnType<typeof useProofreadingExtension>;
}>();
const emit = defineEmits<{ close: [] }>();
const { t } = useAppI18n();
const { installed, active, busy, candidate, failed } = props.proof;
onScopeDispose(props.proof.cancel);
</script>

<template>
  <Dialog visible :header="t('extensions.title')" width="540px" @close="emit('close')">
    <div class="extension-manager" data-extension-manager>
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
