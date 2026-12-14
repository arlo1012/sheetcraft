<script setup lang="ts">
import { Clipboard, ClipboardList, ClipboardPaste, Copy, Scissors, Stamp } from "lucide-vue-next";
import { useAppI18n, type MessageKey, type MessageParams } from "../../../shared/i18n";
import RibbonButton from "../../../shared/ribbon/RibbonButton.vue";
import type { SheetClipboardHandler } from "../context-menu-contracts";

withDefaults(
  defineProps<{
    execute: SheetClipboardHandler;
    readOnly?: boolean;
    contentReadOnly?: boolean;
    cutDisabledReason?: string;
    pasteSpecialDisabled?: boolean;
    pasteFormatsDisabled?: boolean;
  }>(),
  {
    readOnly: false,
    contentReadOnly: undefined,
    cutDisabledReason: undefined,
    pasteSpecialDisabled: false,
    pasteFormatsDisabled: false,
  },
);

const { t } = useAppI18n();
function tr(key: string, params?: MessageParams): string {
  return t(key as unknown as MessageKey, params);
}
</script>

<template>
  <div
    class="context-clipboard-actions"
    role="group"
    :aria-label="t('contextMenu.clipboardActions')"
    data-context-clipboard-actions
  >
    <RibbonButton
      :label="t('cellMenu.copy')"
      :title="`${t('cellMenu.copy')} (${t('cellMenu.copyShortcut')})`"
      data-context-clipboard-action="copy"
      @activate="execute('copy')"
    >
      <Copy :size="17" aria-hidden="true" />
    </RibbonButton>
    <RibbonButton
      :label="t('cellMenu.cut')"
      :disabled="readOnly || Boolean(cutDisabledReason)"
      :title="cutDisabledReason ?? `${t('cellMenu.cut')} (${t('cellMenu.cutShortcut')})`"
      :aria-description="cutDisabledReason"
      data-context-clipboard-action="cut"
      @activate="execute('cut')"
    >
      <Scissors :size="17" aria-hidden="true" />
    </RibbonButton>
    <RibbonButton
      :label="t('cellMenu.paste')"
      :disabled="contentReadOnly ?? readOnly"
      :title="`${t('cellMenu.paste')} (${t('cellMenu.pasteShortcut')})`"
      data-context-clipboard-action="paste"
      @activate="execute('paste')"
    >
      <ClipboardPaste :size="17" aria-hidden="true" />
    </RibbonButton>
    <RibbonButton
      :label="t('cellMenu.pasteValues')"
      :disabled="(contentReadOnly ?? readOnly) || pasteSpecialDisabled"
      :title="`${t('cellMenu.pasteValues')} (Ctrl+Shift+V)`"
      data-context-clipboard-action="paste-values"
      @activate="execute('paste-values')"
    >
      <Clipboard :size="17" aria-hidden="true" />
    </RibbonButton>
    <RibbonButton
      :label="t('cellMenu.pasteFormats')"
      :disabled="readOnly || pasteSpecialDisabled || pasteFormatsDisabled"
      data-context-clipboard-action="paste-formats"
      @activate="execute('paste-formats')"
    >
      <Stamp :size="17" aria-hidden="true" />
    </RibbonButton>
    <RibbonButton
      :label="tr('pasteSpecial.menuLabel')"
      :disabled="(contentReadOnly ?? readOnly) || pasteSpecialDisabled"
      :title="`${tr('pasteSpecial.menuLabel')} (Ctrl+Alt+V)`"
      data-context-clipboard-action="paste-special"
      @activate="execute('paste-special')"
    >
      <ClipboardList :size="17" aria-hidden="true" />
    </RibbonButton>
  </div>
</template>

<style scoped lang="scss">
.context-clipboard-actions {
  display: flex;
  gap: 3px;
  align-items: center;
  min-height: 28px;
  padding: 1px var(--sheetcraft-menu-inset);

  :deep(.ribbon-button) {
    width: 26px;
    height: 26px;
    border-radius: var(--sheetcraft-radius-floating-item);
  }
}
</style>
