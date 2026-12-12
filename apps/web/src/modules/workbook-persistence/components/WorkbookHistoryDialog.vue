<script setup lang="ts">
import { computed, ref } from "vue";
import { Dialog } from "tdesign-vue-next/es/dialog";
import { Radio, RadioGroup } from "tdesign-vue-next/es/radio";
import { useAppI18n, type MessageKey } from "../../../shared/i18n";
import type { WorkbookHistoryEntry } from "../workbookStore";
import type { HistoryErrorKey } from "../useWorkbookFileActions";

defineProps<{
  versions: readonly WorkbookHistoryEntry[];
  busy: boolean;
  error?: HistoryErrorKey;
}>();
const emit = defineEmits<{ confirm: [id: string]; cancel: [] }>();
const { locale, t } = useAppI18n();
const selected = ref("");
const reason: Record<WorkbookHistoryEntry["reason"], MessageKey> = {
  auto: "persistence.historyAuto",
  replace: "persistence.historyReplace",
  restore: "persistence.historyRestore",
};
const dateTime = computed(
  () =>
    new Intl.DateTimeFormat(locale.value, {
      dateStyle: "medium",
      timeStyle: "medium",
    }),
);
</script>

<template>
  <Dialog
    visible
    :header="t('persistence.historyTitle')"
    :confirm-btn="
      versions.length
        ? { content: t('persistence.historyConfirm'), disabled: !selected, loading: busy }
        : null
    "
    :cancel-btn="{ content: t('persistence.cancel'), disabled: busy }"
    :close-on-esc-keydown="!busy"
    :close-on-overlay-click="false"
    :close-btn="false"
    :confirm-on-enter="false"
    width="min(480px, calc(100vw - 32px))"
    placement="center"
    @confirm="selected && !busy && emit('confirm', selected)"
    @close="emit('cancel')"
  >
    <div class="workbook-history">
      <p v-if="!versions.length">{{ t("persistence.historyEmpty") }}</p>
      <template v-else>
        <p>{{ t("persistence.historyDescription") }}</p>
        <RadioGroup
          v-model="selected"
          :disabled="busy"
          :aria-label="t('persistence.historyTitle')"
          class="workbook-history__list"
        >
          <Radio
            v-for="version in versions"
            :key="version.id"
            :value="version.id"
            :data-workbook-version="version.revision"
          >
            {{ dateTime.format(version.savedAt) }}
            <span class="workbook-history__meta"
              >{{ t("persistence.historyVersion", { revision: version.revision }) }} ·
              {{ t(reason[version.reason]) }}</span
            >
          </Radio>
        </RadioGroup>
      </template>
      <p v-if="error" role="alert" class="workbook-history__error">{{ t(error) }}</p>
    </div>
  </Dialog>
</template>

<style scoped lang="scss">
.workbook-history {
  display: grid;
  gap: 16px;

  p {
    margin: 0;
  }

  &__list {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 12px;
  }

  &__meta {
    margin-inline-start: 8px;
    color: var(--sheetcraft-text-secondary);
    font-size: var(--sheetcraft-font-size-body-small);
  }

  &__error {
    color: var(--sheetcraft-status-error);
  }
}
</style>
