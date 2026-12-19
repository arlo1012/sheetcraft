<script setup lang="ts">
import { ref, nextTick } from "vue";
import { Plus, Trash2, X } from "lucide-vue-next";
import { Button } from "tdesign-vue-next/es/button";
import { Dialog } from "tdesign-vue-next/es/dialog";
import { Input } from "tdesign-vue-next/es/input";
import DialogFooter from "../../shared/dialog/DialogFooter.vue";
import { useAppI18n } from "../../shared/i18n";
import {
  useFormulaAuditingMessages,
  type WatchWindowRow,
} from "../../modules/formula-tools/useFormulaAuditing";
import type { WatchReferenceEditor } from "../../modules/formula-tools/useWatchReferenceEditor";

const props = defineProps<{
  rows: readonly WatchWindowRow[];
  selectionLabel?: string;
  disabled?: boolean;
  editSessionId?: string;
  referenceEditor: WatchReferenceEditor;
}>();
const emit = defineEmits<{ close: []; delete: [id: string]; navigate: [row: WatchWindowRow] }>();
const { tAuditing } = useFormulaAuditingMessages();
const { t } = useAppI18n();
const { draft, invalid, setDraft, reset, submit } = props.referenceEditor;
const adding = ref(false);
const trigger = ref<HTMLButtonElement>();
function close() {
  adding.value = false;
  void nextTick(() => trigger.value?.focus());
}
function cancel() {
  reset();
  close();
}
function save() {
  if (props.disabled || !adding.value) return;
  if (submit()) close();
}
</script>
<template>
  <aside
    class="compact-watch"
    data-compact-watch
    :aria-label="tAuditing('watchWindowTitle')"
    :data-cell-edit-session="editSessionId"
  >
    <header>
      <strong>{{ tAuditing("watchWindowTitle") }}</strong>
      <button type="button" :aria-label="t('common.close')" @click="emit('close')">
        <X :size="15" />
      </button>
    </header>
    <button
      ref="trigger"
      type="button"
      data-compact-watch-add
      :disabled="disabled"
      aria-haspopup="dialog"
      @click="adding = true"
    >
      <Plus :size="14" />{{ tAuditing("addWatch") }} {{ selectionLabel }}
    </button>
    <ul v-if="rows.length">
      <li v-for="row in rows" :key="row.id">
        <button
          class="compact-watch__location"
          type="button"
          :title="row.formula"
          :disabled="disabled"
          @click="emit('navigate', row)"
        >
          <strong>{{ row.sheetName }} · {{ row.cellLabel }}</strong>
          <span>{{ row.value }}</span>
          <code v-if="row.formula">{{ row.formula }}</code>
        </button>
        <button
          type="button"
          :aria-label="tAuditing('watchDeleteRow') + ' ' + row.cellLabel"
          :disabled="disabled"
          @click="emit('delete', row.id)"
        >
          <Trash2 :size="14" />
        </button>
      </li>
    </ul>
    <p v-else>{{ tAuditing("watchEmpty") }}</p>
    <Dialog
      v-if="adding"
      visible
      :header="tAuditing('addWatch')"
      width="min(380px, calc(100vw - 32px))"
      @close="cancel"
    >
      <label data-compact-watch-reference
        >{{ tAuditing("watchReferencePlaceholder") }}
        <Input
          :value="draft"
          :placeholder="selectionLabel"
          :disabled="disabled"
          @change="setDraft(String($event))"
          @enter="save"
        />
      </label>
      <template #footer>
        <DialogFooter
          :status="invalid ? tAuditing('watchInvalidRef') : undefined"
          theme="error"
          status-role="alert"
        >
          <Button theme="default" @click="cancel">{{ t("common.cancel") }}</Button>
          <Button theme="primary" data-compact-watch-confirm :disabled="disabled" @click="save">{{
            t("common.add")
          }}</Button>
        </DialogFooter>
      </template>
    </Dialog>
  </aside>
</template>
<style scoped lang="scss">
@use "./controls";
.compact-watch {
  flex: 0 0 min(260px, 42%);
  max-width: 42%;
  box-sizing: border-box;
  padding: 10px;
  overflow: auto;
  border-inline-start: 1px solid var(--sheetcraft-border-control);
  background: var(--sheetcraft-surface-secondary);
  font-size: var(--sheetcraft-font-size-body-small);
  header,
  li {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }
  header {
    margin-bottom: 10px;
  }
  button {
    @include controls.action;
  }
  ul {
    display: grid;
    gap: 6px;
    list-style: none;
    padding: 0;
  }
  li {
    border-radius: var(--sheetcraft-radius-small);
    background: var(--sheetcraft-surface-canvas);
    padding: 4px;
  }
  button.compact-watch__location {
    display: grid;
    justify-content: stretch;
    text-align: start;
    flex: 1;
    min-width: 0;
    height: auto;
    padding: 6px;
  }
  strong,
  span,
  code {
    overflow: hidden;
    text-overflow: ellipsis;
  }
}
</style>
