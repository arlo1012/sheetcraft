<script setup lang="ts">
import {
  ChevronDown,
  Download,
  FilePlus2,
  History,
  Info,
  RotateCcw,
  Save,
  Upload,
} from "lucide-vue-next";
import { computed, ref, useId } from "vue";
import { Tooltip as TTooltip } from "tdesign-vue-next/es/tooltip";
import { useAppI18n, type MessageKey } from "../../../shared/i18n";
import MenuItem from "../../../shared/menu/MenuItem.vue";
import MenuSeparator from "../../../shared/menu/MenuSeparator.vue";
import MenuSurface from "../../../shared/menu/MenuSurface.vue";
import { useMenu } from "../../../shared/menu/useMenu";
import type {
  WorkbookPersistenceError,
  WorkbookPersistenceStatus,
} from "../useWorkbookPersistence";
import type { WorkbookFileFeedback } from "../useWorkbookFileActions";

const props = defineProps<{
  status: WorkbookPersistenceStatus;
  disabled: boolean;
  error?: WorkbookPersistenceError;
  feedback?: WorkbookFileFeedback;
  canReset?: boolean;
  hasHistory?: boolean;
}>();
const emit = defineEmits<{
  save: [];
  importJson: [file: File];
  exportJson: [];
  exportOriginal: [];
  reload: [];
  reset: [];
  history: [];
}>();
defineSlots<{
  "extra-menu-actions"?: (props: { close: () => void }) => unknown;
  "file-commands"?: (props: {
    close: () => void;
    save: () => void;
    open: () => void;
    backup: () => void;
  }) => unknown;
}>();
const { t } = useAppI18n();
const triggerRef = ref<HTMLButtonElement | null>(null);
const fileInputRef = ref<HTMLInputElement | null>(null);
const menuSurfaceRef = ref<InstanceType<typeof MenuSurface> | null>(null);
const opened = ref(false);
const menuId = `workbook-file-menu-${useId().replaceAll(":", "")}`;
const statusKeys: Record<WorkbookPersistenceStatus, MessageKey> = {
  loading: "persistence.loading",
  idle: "persistence.idle",
  pending: "persistence.pending",
  saving: "persistence.saving",
  saved: "persistence.saved",
  error: "persistence.saveError",
};
const errorKeys: Record<WorkbookPersistenceError, MessageKey> = {
  unavailable: "persistence.unavailable",
  "invalid-record": "persistence.invalidSnapshot",
  "invalid-snapshot": "persistence.invalidSnapshot",
  "unsupported-picture-frame": "persistence.unsupportedPictures",
  "unsupported-shape-frame": "persistence.unsupportedShapes",
  conflict: "persistence.conflict",
  quota: "persistence.quota",
};
const notice = computed(() => {
  const storage = props.error && errorKeys[props.error];
  const action = props.feedback?.error && props.feedback.key;
  if (!storage && !action) return;
  const labels: string[] = [];
  const messages: string[] = [];
  if (storage) {
    if (props.error === "quota") labels.push(t("persistence.quotaShort"));
    else if (props.error === "conflict") labels.push(t("persistence.conflictShort"));
    else labels.push(t("persistence.autosavePaused"));
    messages.push(t(storage));
  }
  if (action && action !== storage) {
    if (action === "persistence.finishEditing") labels.push(t("persistence.finishEditingShort"));
    else labels.push(t("persistence.fileActionError"));
    messages.push(t(action));
  }
  return { label: labels.join(" · "), content: messages.join(" ") };
});
const jsonOriginNotice = computed(() =>
  props.feedback?.key === "persistence.jsonSourceWarningsOmitted"
    ? t(props.feedback.key)
    : undefined,
);
const { open, floatingStyles, dismiss, toggleMenu, onTriggerKeydown } = useMenu({
  triggerRef,
  menuSurfaceRef,
  disabled: computed(() => props.disabled),
  offset: 4,
  onOpen: () => {
    opened.value = true;
  },
});

function runAfterClose(action: () => void): void {
  closeMenu();
  action();
}

function chooseFile(): void {
  closeMenu();
  fileInputRef.value?.click();
}

function closeMenu(): void {
  dismiss("programmatic", true);
}

function onFileChange(event: Event): void {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (file) emit("importJson", file);
}
</script>

<template>
  <div class="workbook-file-actions">
    <button
      ref="triggerRef"
      type="button"
      class="workbook-file-actions__trigger"
      :disabled="disabled"
      :aria-label="t('persistence.fileActions')"
      aria-haspopup="menu"
      :aria-expanded="open"
      :aria-controls="open ? menuId : undefined"
      data-workbook-file="menu"
      @click="toggleMenu"
      @keydown="onTriggerKeydown"
    >
      {{ t("persistence.file") }}
      <ChevronDown :size="12" aria-hidden="true" />
    </button>
    <TTooltip v-if="notice" :content="notice.content" placement="bottom-left">
      <span
        class="workbook-file-actions__notice"
        role="status"
        :aria-label="notice.content"
        :data-save-status="status"
        data-workbook-file="feedback"
      >
        <Info :size="14" aria-hidden="true" />
        <span class="workbook-file-actions__notice-label">{{ notice.label }}</span>
      </span>
    </TTooltip>
    <TTooltip v-if="jsonOriginNotice" :content="jsonOriginNotice" placement="bottom-left">
      <span
        class="workbook-file-actions__notice"
        role="status"
        aria-live="polite"
        :data-save-status="status"
        data-workbook-file="json-origin-warning"
      >
        <Info :size="14" aria-hidden="true" />
        <span class="workbook-file-actions__notice-label">{{ jsonOriginNotice }}</span>
      </span>
    </TTooltip>
    <button
      v-if="canReset"
      type="button"
      class="workbook-file-actions__trigger"
      :disabled="disabled"
      aria-haspopup="menu"
      :aria-expanded="open"
      :aria-controls="open ? menuId : undefined"
      data-workbook-file="recover"
      @click="toggleMenu"
      @keydown="onTriggerKeydown"
    >
      {{ t("persistence.recoveryActions") }}
    </button>
    <span
      v-if="!notice && !jsonOriginNotice"
      class="workbook-file-actions__status"
      :class="{ 'workbook-file-actions__status--error': status === 'error' }"
      :title="t('persistence.localOnly')"
      role="status"
      aria-live="polite"
      :data-save-status="status"
      >{{ t(statusKeys[status]) }}</span
    >
    <input
      :id="`${menuId}-file-input`"
      name="workbook-import-json"
      ref="fileInputRef"
      type="file"
      accept=".json,application/json"
      hidden
      tabindex="-1"
      :aria-label="t('persistence.importJson')"
      data-workbook-file="input"
      @change="onFileChange"
    />
  </div>
  <Teleport to="body">
    <MenuSurface
      v-if="opened"
      v-show="open"
      :id="menuId"
      ref="menuSurfaceRef"
      class="workbook-file-menu"
      :style="floatingStyles"
      :label="t('persistence.fileActions')"
      :aria-hidden="!open"
    >
      <slot
        v-if="!canReset && $slots['file-commands']"
        name="file-commands"
        :close="closeMenu"
        :save="() => runAfterClose(() => emit('save'))"
        :open="chooseFile"
        :backup="() => runAfterClose(() => emit('exportJson'))"
      />
      <template v-else>
        <template v-if="canReset">
          <MenuItem
            data-workbook-file="original"
            @select="runAfterClose(() => emit('exportOriginal'))"
          >
            <template #icon><Download :size="15" /></template>
            {{ t("persistence.exportOriginal") }}
          </MenuItem>
          <MenuItem data-workbook-file="reload" @select="runAfterClose(() => emit('reload'))">
            <template #icon><RotateCcw :size="15" /></template>
            {{ t("persistence.retryOpen") }}
          </MenuItem>
        </template>
        <template v-else>
          <MenuItem data-workbook-file="save" @select="runAfterClose(() => emit('save'))">
            <template #icon><Save :size="15" /></template>
            {{ t("persistence.save") }}
          </MenuItem>
          <MenuSeparator />
        </template>
        <MenuItem data-workbook-file="import" @select="chooseFile">
          <template #icon><Upload :size="15" /></template>
          {{ t(canReset ? "persistence.importBackup" : "persistence.importJson") }}
        </MenuItem>
        <template v-if="canReset">
          <MenuItem danger data-workbook-file="reset" @select="runAfterClose(() => emit('reset'))">
            <template #icon><FilePlus2 :size="15" /></template>
            {{ t("persistence.resetBlank") }}
          </MenuItem>
          <MenuSeparator />
        </template>
        <MenuItem data-workbook-file="export" @select="runAfterClose(() => emit('exportJson'))">
          <template #icon><Download :size="15" /></template>
          {{ t("persistence.exportJson") }}
        </MenuItem>
      </template>
      <slot name="extra-menu-actions" :close="closeMenu" />
      <template v-if="!canReset">
        <MenuSeparator />
        <MenuItem data-workbook-file="reload" @select="runAfterClose(() => emit('reload'))">
          <template #icon><RotateCcw :size="15" /></template>
          {{ t("persistence.reloadSaved") }}
        </MenuItem>
      </template>
      <MenuItem
        v-if="hasHistory"
        data-workbook-file="history"
        @select="runAfterClose(() => emit('history'))"
      >
        <template #icon><History :size="15" /></template>
        {{ t("persistence.historyTitle") }}
      </MenuItem>
    </MenuSurface>
  </Teleport>
</template>

<style scoped lang="scss">
.workbook-file-actions {
  display: flex;
  align-items: center;
  flex: none;
  max-width: min(320px, 40vw);
  gap: 8px;
  font-size: var(--sheetcraft-font-size-body-medium);
  line-height: var(--sheetcraft-line-height-body-medium);

  &__trigger {
    display: inline-flex;
    height: 100%;
    align-items: center;
    gap: 3px;
    padding: 0 8px;
    color: var(--sheetcraft-text-primary);
    font: inherit;
    font-size: var(--sheetcraft-font-size-body-medium);
    line-height: var(--sheetcraft-line-height-body-medium);
    white-space: nowrap;
    cursor: pointer;
    background: transparent;
    border: 0;

    &:hover:not(:disabled) {
      background: var(--sheetcraft-surface-hover);
    }

    &:disabled {
      color: var(--sheetcraft-text-disabled);
      cursor: default;
    }
  }

  &__notice {
    display: inline-flex;
    overflow: hidden;
    align-items: center;
    gap: 4px;
    color: var(--sheetcraft-status-warning);
    font-size: var(--sheetcraft-font-size-body-small);
    line-height: var(--sheetcraft-line-height-body-small);
    white-space: nowrap;
  }

  &__notice-label {
    overflow: hidden;
    text-overflow: ellipsis;
  }

  &__status {
    overflow: hidden;
    color: var(--sheetcraft-text-secondary);
    font-size: var(--sheetcraft-font-size-body-small);
    line-height: var(--sheetcraft-line-height-body-small);
    text-overflow: ellipsis;
    white-space: nowrap;

    &--error {
      color: var(--sheetcraft-status-error);
    }
  }
}

.workbook-file-menu {
  z-index: var(--sheetcraft-layer-menu);
}
</style>
