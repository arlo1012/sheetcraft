<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { getCellAddressLabel } from "@sheetcraft/core/coordinates";
import {
  createFormulaEvaluationSession,
  type FormulaEvaluationSession,
  type FormulaEvaluationSnapshot,
} from "@sheetcraft/core/formula";
import {
  getCellContent,
  type CellAddress,
  type SheetEvaluator,
  type Workbook,
} from "@sheetcraft/core/workbook";
import { Button as TButton } from "tdesign-vue-next/es/button";
import { Dialog } from "tdesign-vue-next/es/dialog";
import DialogFooter from "../../../shared/dialog/DialogFooter.vue";
import { useFormulaAuditingMessages } from "../useFormulaAuditing";

const props = withDefaults(
  defineProps<{
    visible: boolean;
    workbook: Workbook;
    sheetId: string;
    address: CellAddress;
    revision?: number;
    evaluator?: SheetEvaluator;
    editSessionId?: string;
  }>(),
  {
    revision: 0,
    evaluator: undefined,
    editSessionId: undefined,
  },
);

const emit = defineEmits<{
  close: [];
}>();

const { tAuditing } = useFormulaAuditingMessages();
const sessionRef = ref<FormulaEvaluationSession | null>(null);
const snapshot = ref<FormulaEvaluationSnapshot | null>(null);

function resolveFormulaSource(): string | null {
  const sheet = props.workbook.sheets.get(props.sheetId);
  if (!sheet) return null;
  const content = getCellContent(sheet, props.address);
  if (content?.kind !== "formula") return null;
  return content.formula.source;
}

function initializeSession(): void {
  if (!props.visible) {
    sessionRef.value = null;
    snapshot.value = null;
    return;
  }
  const source = resolveFormulaSource();
  if (!source) {
    sessionRef.value = null;
    snapshot.value = null;
    return;
  }
  const sheetEvaluator =
    props.evaluator?.forSheet?.(props.sheetId) ??
    (props.workbook.activeSheetId === props.sheetId ? props.evaluator : undefined);
  const created = createFormulaEvaluationSession(
    props.workbook,
    props.sheetId,
    props.address,
    source,
    sheetEvaluator,
  );
  sessionRef.value = created;
  snapshot.value = created.getSnapshot();
}

watch(
  () =>
    [
      props.visible,
      props.sheetId,
      props.address.row,
      props.address.column,
      props.revision,
    ] as const,
  () => initializeSession(),
  { immediate: true },
);

const rootReferenceLabel = computed(() => {
  const sheetName = props.workbook.sheets.get(props.sheetId)?.name ?? "";
  const cellLabel = getCellAddressLabel(props.address);
  return sheetName ? `${sheetName}!${cellLabel}` : cellLabel;
});

const stepLocationLabel = computed(() => {
  const current = snapshot.value;
  if (!current) return "";
  return tAuditing("evaluateStepStatus", {
    depth: current.stackDepth + 1,
    sheet: current.activeLocation.sheetName,
    cell: getCellAddressLabel(current.activeLocation.address),
  });
});

const expressionSegments = computed(() => {
  const current = snapshot.value;
  if (!current) return { before: "", active: "", after: "" };
  const text = current.expressionText;
  if (
    current.isComplete ||
    current.underlineEnd <= current.underlineStart ||
    current.underlineStart < 0 ||
    current.underlineEnd > text.length
  ) {
    return { before: text, active: "", after: "" };
  }
  return {
    before: text.slice(0, current.underlineStart),
    active: text.slice(current.underlineStart, current.underlineEnd),
    after: text.slice(current.underlineEnd),
  };
});

function handleEvaluate(): void {
  if (!sessionRef.value) return;
  snapshot.value = sessionRef.value.evaluateNext();
}

function handleStepIn(): void {
  if (!sessionRef.value) return;
  snapshot.value = sessionRef.value.stepIn();
}

function handleStepOut(): void {
  if (!sessionRef.value) return;
  snapshot.value = sessionRef.value.stepOut();
}

function handleRestart(): void {
  if (!sessionRef.value) return;
  snapshot.value = sessionRef.value.restart();
}
</script>

<template>
  <Dialog
    :visible="visible"
    :header="tAuditing('evaluateDialogTitle')"
    width="min(560px, calc(100vw - 32px))"
    placement="center"
    :close-on-overlay-click="false"
    :confirm-on-enter="false"
    :data-cell-edit-session="editSessionId"
    @close="emit('close')"
  >
    <div class="evaluate-formula-dialog" :data-cell-edit-session="editSessionId">
      <div class="evaluate-formula-dialog__reference">
        <span class="evaluate-formula-dialog__label">{{
          tAuditing("evaluateReferenceLabel")
        }}</span>
        <strong data-evaluate-reference>{{ rootReferenceLabel }}</strong>
        <span
          v-if="snapshot"
          class="evaluate-formula-dialog__step-badge"
          data-evaluate-step-location
        >
          {{ stepLocationLabel }}
        </span>
      </div>

      <template v-if="snapshot">
        <div class="evaluate-formula-dialog__section">
          <span class="evaluate-formula-dialog__label">{{
            tAuditing("evaluateEvaluationLabel")
          }}</span>
          <div class="evaluate-formula-dialog__expression" data-evaluate-expression>
            <span>{{ expressionSegments.before }}</span>
            <u
              v-if="expressionSegments.active"
              class="evaluate-formula-dialog__underline"
              data-evaluate-underline
              >{{ expressionSegments.active }}</u
            >
            <span>{{ expressionSegments.after }}</span>
          </div>
        </div>

        <div class="evaluate-formula-dialog__preview">
          <span class="evaluate-formula-dialog__label">{{
            tAuditing("evaluatePreviewLabel")
          }}</span>
          <output data-evaluate-result>{{ snapshot.resultText }}</output>
        </div>

        <p v-if="snapshot.isComplete" class="evaluate-formula-dialog__hint" data-evaluate-complete>
          {{ tAuditing("evaluateCompleteHint") }}
        </p>
      </template>

      <p v-else class="evaluate-formula-dialog__empty" data-evaluate-unavailable>
        {{ tAuditing("evaluateUnavailable") }}
      </p>
    </div>

    <template #footer>
      <DialogFooter>
        <template #leading>
          <TButton
            theme="default"
            variant="base"
            :disabled="!snapshot"
            data-evaluate-action="restart"
            @click="handleRestart"
          >
            {{ tAuditing("restartAction") }}
          </TButton>
        </template>
        <TButton
          theme="default"
          variant="base"
          :disabled="!snapshot?.canStepOut"
          data-evaluate-action="step-out"
          @click="handleStepOut"
        >
          {{ tAuditing("stepOutAction") }}
        </TButton>
        <TButton
          theme="default"
          variant="base"
          :disabled="!snapshot?.canStepIn"
          data-evaluate-action="step-in"
          @click="handleStepIn"
        >
          {{ tAuditing("stepInAction") }}
        </TButton>
        <TButton
          theme="primary"
          :disabled="!snapshot?.canEvaluate"
          data-evaluate-action="evaluate"
          @click="handleEvaluate"
        >
          {{ tAuditing("evaluateAction") }}
        </TButton>
        <TButton theme="default" variant="base" data-evaluate-action="close" @click="emit('close')">
          {{ tAuditing("closeAction") }}
        </TButton>
      </DialogFooter>
    </template>
  </Dialog>
</template>

<style scoped lang="scss">
.evaluate-formula-dialog {
  display: grid;
  gap: var(--sheetcraft-space-4);
  color: var(--sheetcraft-text-primary);
  font-family: var(--sheetcraft-font-sans);
  font-size: var(--sheetcraft-font-size-body-medium);
  line-height: var(--sheetcraft-line-height-body-medium);

  &__reference {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sheetcraft-space-3);
  }

  &__label {
    color: var(--sheetcraft-text-secondary);
    font-size: var(--sheetcraft-font-size-body-small);
    line-height: var(--sheetcraft-line-height-body-small);
  }

  &__step-badge {
    margin-left: auto;
    padding: 2px var(--sheetcraft-space-3);
    border-radius: var(--sheetcraft-radius-default);
    background: var(--sheetcraft-surface-secondary);
    color: var(--sheetcraft-text-secondary);
    font-size: var(--sheetcraft-font-size-body-small);
    line-height: var(--sheetcraft-line-height-body-small);
  }

  &__section {
    display: grid;
    gap: var(--sheetcraft-space-2);
  }

  &__expression {
    min-height: 72px;
    max-height: 160px;
    overflow: auto;
    padding: var(--sheetcraft-space-4);
    border: 1px solid var(--sheetcraft-border-input);
    border-radius: var(--sheetcraft-radius-medium);
    background: var(--sheetcraft-surface-dialog-card);
    font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
    font-size: var(--sheetcraft-font-size-body-medium);
    line-height: var(--sheetcraft-line-height-body-large);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  &__underline {
    color: var(--sheetcraft-action-primary);
    font-weight: var(--sheetcraft-font-weight-semibold);
    text-decoration: underline;
    text-decoration-thickness: 2px;
    text-underline-offset: 3px;
    background: var(--sheetcraft-action-primary-subtle);
    border-radius: var(--sheetcraft-radius-small);
  }

  &__preview {
    display: flex;
    align-items: baseline;
    gap: var(--sheetcraft-space-4);
    padding-top: var(--sheetcraft-space-3);
    border-top: 1px solid var(--sheetcraft-border-subtle);

    output {
      font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
      font-weight: var(--sheetcraft-font-weight-medium);
      color: var(--sheetcraft-text-primary);
      overflow-wrap: anywhere;
    }
  }

  &__hint,
  &__empty {
    margin: 0;
    color: var(--sheetcraft-text-secondary);
    font-size: var(--sheetcraft-font-size-body-small);
    line-height: var(--sheetcraft-line-height-body-small);
  }
}
</style>
