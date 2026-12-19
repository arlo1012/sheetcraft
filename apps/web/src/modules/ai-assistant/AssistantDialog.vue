<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, useId, watch } from "vue";
import { Button } from "tdesign-vue-next/es/button";
import { Dialog } from "tdesign-vue-next/es/dialog";
import { Form, FormItem } from "tdesign-vue-next/es/form";
import { Input } from "tdesign-vue-next/es/input";
import { Radio, RadioGroup } from "tdesign-vue-next/es/radio";
import DialogFooter from "../../shared/dialog/DialogFooter.vue";
import { vNativeControl } from "../../shared/tdesign/native-control";
import { useAssistantMessages } from "./assistant-messages";
import {
  MAX_ASSISTANT_CELLS,
  type AssistantCell,
  type AssistantChange,
  type AssistantPurpose,
  type AssistantSelection,
} from "./assistant-selection";
import {
  createModelClient,
  ModelClientError,
  type ChartSuggestion,
  type ModelClient,
  type ModelClientErrorCode,
  type ReportSuggestion,
} from "./model-client";
import { completionUrl } from "./model-transport";

const props = defineProps<{
  visible: boolean;
  openSelection: (purpose: AssistantPurpose) => AssistantSelection;
}>();
const emit = defineEmits<{ "update:visible": [visible: boolean] }>();

type Phase = "setup" | "preview" | "waiting" | "review" | "result";
type Feedback = ModelClientErrorCode | "invalidSelection" | "stale" | "expired" | "approvalFailed";
type Draft = Readonly<{
  selection: AssistantSelection;
  purpose: AssistantPurpose;
  cells: readonly AssistantCell[];
  endpoint: string;
  model: string;
  client: ModelClient;
}>;
type Result =
  | { kind: "explain"; items: { address: string; explanation: string }[] }
  | { kind: "chart"; suggestion: ChartSuggestion }
  | { kind: "report"; suggestion: ReportSuggestion }
  | { kind: "clean"; changed: boolean };

const messages = useAssistantMessages();
const inputId = useId();
const phase = ref<Phase>("setup");
const purpose = ref<AssistantPurpose>("explain");
const endpoint = ref("");
const model = ref("");
const key = ref("");
const feedback = ref<Feedback>();
const draft = shallowRef<Draft>();
const changes = shallowRef<readonly AssistantChange[]>([]);
const result = shallowRef<Result>();
let activeRequest: AbortController | undefined;

const feedbackText = computed(() => {
  const code = feedback.value;
  if (!code) return "";
  if (code === "invalidSelection") return messages.value.invalidSelection[purpose.value];
  if (code === "stale" || code === "expired" || code === "approvalFailed")
    return messages.value[code];
  return messages.value.errors[code];
});

function discardSelection(): void {
  const selection = draft.value?.selection;
  const request = activeRequest;
  activeRequest = undefined;
  draft.value = undefined;
  changes.value = [];
  request?.abort();
  selection?.dispose();
}

function reset(feedbackCode?: Feedback): void {
  discardSelection();
  phase.value = "setup";
  result.value = undefined;
  feedback.value = feedbackCode;
}

function close(): void {
  reset();
  key.value = "";
  emit("update:visible", false);
}

watch(
  () => props.visible,
  (visible) => {
    if (!visible) {
      reset();
      key.value = "";
    }
  },
  { flush: "sync" },
);
watch(
  () => draft.value?.selection.signal,
  (signal, _, onCleanup) => {
    if (!signal) return;
    const revoke = () => reset(signal.reason === "stale" ? "stale" : "expired");
    signal.addEventListener("abort", revoke, { once: true });
    onCleanup(() => signal.removeEventListener("abort", revoke));
  },
  { flush: "sync" },
);
watch(
  () => draft.value?.selection.isCurrent(),
  (current) => {
    if (current === false) reset("stale");
  },
  { flush: "sync" },
);
onBeforeUnmount(discardSelection);

function allowedCell({ address, value }: AssistantCell, task: AssistantPurpose): boolean {
  if (!address.trim()) return false;
  if (typeof value === "number")
    return (task === "chart" || task === "report") && Number.isFinite(value);
  return (
    typeof value === "string" && value.length > 0 && (task !== "explain" || value.startsWith("="))
  );
}

function startPreview(): void {
  if (!props.visible || phase.value !== "setup") return;
  feedback.value = undefined;
  const task = purpose.value;
  const name = model.value.trim();
  let destination: string;
  let client: ModelClient;
  try {
    destination = completionUrl(endpoint.value).href;
    client = createModelClient({ endpoint: destination, model: name, key: key.value });
  } catch {
    feedback.value = "invalid-configuration";
    return;
  }

  let selection: AssistantSelection | undefined;
  try {
    selection = props.openSelection(task);
    const { rowCount, columnCount } = selection.size;
    if (
      !selection.cells.length ||
      selection.cells.length > MAX_ASSISTANT_CELLS ||
      !Number.isSafeInteger(rowCount) ||
      !Number.isSafeInteger(columnCount) ||
      rowCount < 1 ||
      columnCount < 1 ||
      rowCount * columnCount !== selection.cells.length ||
      !selection.cells.every((cell) => allowedCell(cell, task))
    ) {
      selection.dispose();
      feedback.value = "invalidSelection";
      return;
    }
    if (!selection.isCurrent() || selection.signal.aborted) {
      selection.dispose();
      feedback.value = selection.signal.reason === "expired" ? "expired" : "stale";
      return;
    }
    const cells = selection.cells.map(({ address, value }) => ({ address, value }));
    phase.value = "preview";
    draft.value = { selection, cells, purpose: task, model: name, endpoint: destination, client };
  } catch {
    selection?.dispose();
    feedback.value = "invalidSelection";
  }
}

function stillCurrent(before: Draft, request?: AbortController): boolean {
  if (
    !props.visible ||
    draft.value !== before ||
    (request && (request.signal.aborted || activeRequest !== request))
  )
    return false;
  if (before.selection.isCurrent() && !before.selection.signal.aborted) return true;
  if (draft.value === before) reset("stale");
  return false;
}

function showResult(next: Result): void {
  discardSelection();
  result.value = next;
  phase.value = "result";
  feedback.value = undefined;
}

async function send(): Promise<void> {
  const before = draft.value;
  if (!before || phase.value !== "preview" || !stillCurrent(before)) return;

  const request = new AbortController();
  const { signal } = request;
  activeRequest = request;
  phase.value = "waiting";
  const values = before.cells.map(({ value }) => value);
  try {
    if (before.purpose === "clean") {
      const replacement = await before.client.clean(values.map(String), signal);
      if (!stillCurrent(before, request)) return;
      const preview = before.selection.previewClean(replacement);
      if (!stillCurrent(before, request)) return;
      activeRequest = undefined;
      if (!preview.length) showResult({ kind: "clean", changed: false });
      else {
        changes.value = preview.map(({ address, before, after }) => ({ address, before, after }));
        phase.value = "review";
      }
      return;
    }
    let next: Result;
    if (before.purpose === "explain") {
      const explanations = await before.client.explain(values.map(String), signal);
      next = {
        kind: "explain",
        items: before.cells.map(({ address }, index) => ({
          address,
          explanation: explanations[index]!,
        })),
      };
    } else if (before.purpose === "chart") {
      next = {
        kind: "chart",
        suggestion: await before.client.suggest(
          "chart",
          { ...before.selection.size, cells: values },
          signal,
        ),
      };
    } else {
      next = {
        kind: "report",
        suggestion: await before.client.suggest(
          "report",
          { ...before.selection.size, cells: values },
          signal,
        ),
      };
    }
    if (!stillCurrent(before, request)) return;
    activeRequest = undefined;
    showResult(next);
  } catch (error) {
    if (!stillCurrent(before, request)) return;
    activeRequest = undefined;
    reset(error instanceof ModelClientError ? error.code : "approvalFailed");
  }
}

function approve(): void {
  const before = draft.value;
  if (!before || phase.value !== "review" || !stillCurrent(before)) return;
  // The commit can advance the workbook revision synchronously. Detach it
  // before approval so the watcher cannot revoke its own in-progress action.
  draft.value = undefined;
  changes.value = [];
  try {
    if (before.selection.approve()) {
      showResult({ kind: "clean", changed: true });
    } else reset("approvalFailed");
  } catch {
    reset("approvalFailed");
  } finally {
    before.selection.dispose();
  }
}
</script>

<template>
  <Dialog
    :visible="visible"
    :header="messages.title"
    :close-on-overlay-click="false"
    :confirm-on-enter="false"
    :footer="phase === 'result' ? false : undefined"
    width="min(660px, calc(100vw - 32px))"
    placement="center"
    attach="body"
    @close="close"
  >
    <div class="assistant-dialog">
      <Form
        v-if="phase === 'setup'"
        label-align="top"
        class="assistant-dialog__form"
        @submit.prevent="startPreview"
      >
        <FormItem :label="messages.operation">
          <RadioGroup
            v-model="purpose"
            :aria-label="messages.operation"
            class="assistant-dialog__purposes"
          >
            <Radio value="explain">{{ messages.operations.explain }}</Radio>
            <Radio value="clean">{{ messages.operations.clean }}</Radio>
            <Radio value="chart">{{ messages.operations.chart }}</Radio>
            <Radio value="report">{{ messages.operations.report }}</Radio>
          </RadioGroup>
        </FormItem>
        <FormItem :for="inputId + '-endpoint'" :label="messages.endpoint">
          <Input
            v-model="endpoint"
            v-native-control="{
              attributes: { id: inputId + '-endpoint', 'aria-label': messages.endpoint },
            }"
            placeholder="http://localhost:1234/v1"
            autocomplete="off"
          />
        </FormItem>
        <FormItem :for="inputId + '-model'" :label="messages.model">
          <Input
            v-model="model"
            v-native-control="{
              attributes: { id: inputId + '-model', 'aria-label': messages.model },
            }"
            autocomplete="off"
          />
        </FormItem>
        <FormItem :for="inputId + '-key'" :label="messages.key">
          <Input
            v-model="key"
            v-native-control="{ attributes: { id: inputId + '-key', 'aria-label': messages.key } }"
            type="password"
            autocomplete="off"
          />
        </FormItem>
      </Form>

      <section
        v-else-if="draft && (phase === 'preview' || phase === 'waiting')"
        class="assistant-dialog__phase"
      >
        <h3>{{ messages.previewHeading }}</h3>
        <dl class="assistant-dialog__destination">
          <dt>{{ messages.endpoint }}</dt>
          <dd>{{ draft.endpoint }}</dd>
          <dt>{{ messages.model }}</dt>
          <dd>{{ draft.model }}</dd>
        </dl>
        <p class="assistant-dialog__supporting">
          {{
            draft.purpose === "chart" || draft.purpose === "report"
              ? messages.previewTable(
                  draft.selection.size.rowCount,
                  draft.selection.size.columnCount,
                )
              : messages.previewNote
          }}
        </p>
        <ul class="assistant-dialog__cells" :aria-label="messages.previewHeading">
          <li v-for="cell in draft.cells" :key="cell.address">
            <strong>{{ cell.address }}</strong>
            <span>{{ cell.value }}</span>
          </li>
        </ul>
      </section>

      <section v-else-if="phase === 'review'" class="assistant-dialog__phase">
        <h3>{{ messages.review }}</h3>
        <ul class="assistant-dialog__changes" :aria-label="messages.review">
          <li v-for="change in changes" :key="change.address">
            <strong>{{ change.address }}</strong>
            <dl>
              <dt>{{ messages.before }}</dt>
              <dd>{{ change.before }}</dd>
              <dt>{{ messages.after }}</dt>
              <dd>{{ change.after }}</dd>
            </dl>
          </li>
        </ul>
      </section>

      <section v-else-if="result" class="assistant-dialog__phase">
        <ul
          v-if="result.kind === 'explain'"
          class="assistant-dialog__cells"
          :aria-label="messages.operations.explain"
        >
          <li v-for="item in result.items" :key="item.address">
            <strong>{{ item.address }}</strong>
            <span>{{ item.explanation }}</span>
          </li>
        </ul>
        <template v-else-if="result.kind === 'chart'">
          <h3>{{ result.suggestion.title }}</h3>
          <p class="assistant-dialog__supporting">
            {{ messages.chartTypes[result.suggestion.type] }}
          </p>
          <p class="assistant-dialog__text">{{ result.suggestion.rationale }}</p>
        </template>
        <template v-else-if="result.kind === 'report'">
          <h3>{{ result.suggestion.title }}</h3>
          <p class="assistant-dialog__text">{{ result.suggestion.summary }}</p>
          <ul class="assistant-dialog__text">
            <li v-for="(bullet, index) in result.suggestion.bullets" :key="index">{{ bullet }}</li>
          </ul>
        </template>
        <p v-else role="status">{{ result.changed ? messages.applied : messages.unchanged }}</p>
      </section>
    </div>

    <template v-if="phase !== 'result'" #footer>
      <DialogFooter
        :status="phase === 'waiting' ? messages.waiting : feedbackText"
        :theme="phase === 'waiting' ? 'info' : 'error'"
        :status-role="phase === 'waiting' ? 'status' : 'alert'"
      >
        <Button v-if="phase === 'waiting'" theme="default" variant="base" @click="reset('aborted')">
          {{ messages.cancel }}
        </Button>
        <template v-else>
          <Button theme="default" variant="base" @click="close">{{ messages.cancel }}</Button>
          <Button v-if="phase === 'setup'" theme="primary" variant="base" @click="startPreview">{{
            messages.preview
          }}</Button>
          <template v-else-if="phase === 'preview'">
            <Button theme="default" variant="base" @click="reset()">{{ messages.back }}</Button>
            <Button theme="primary" variant="base" @click="send">{{ messages.send }}</Button>
          </template>
          <Button v-else-if="phase === 'review'" theme="primary" variant="base" @click="approve">{{
            messages.apply
          }}</Button>
        </template>
      </DialogFooter>
    </template>
  </Dialog>
</template>

<style scoped lang="scss">
.assistant-dialog {
  min-width: 0;

  &__form,
  &__phase {
    display: grid;
    gap: 12px;
  }

  &__purposes {
    flex-wrap: wrap;
    gap: 8px;
  }

  h3 {
    margin: 0;
    font-size: var(--sheetcraft-font-size-title-small);
    line-height: var(--sheetcraft-line-height-title-small);
    font-weight: 600;
    overflow-wrap: anywhere;
  }

  &__supporting {
    margin: 0;
    color: var(--sheetcraft-text-secondary);
    font-size: var(--sheetcraft-font-size-body-small);
    line-height: var(--sheetcraft-line-height-body-small);
  }

  &__destination,
  &__changes dl {
    display: grid;
    grid-template-columns: max-content minmax(0, 1fr);
    align-items: start;
    gap: 4px 12px;
    margin: 0;
  }

  dt {
    color: var(--sheetcraft-text-secondary);
  }

  dd {
    margin: 0;
    overflow-wrap: anywhere;
  }

  &__cells,
  &__changes {
    max-height: min(44vh, 280px);
    overflow: auto;
    list-style: none;
    padding: 0;
    margin: 0;

    > li {
      display: grid;
      grid-template-columns: max-content minmax(0, 1fr);
      align-items: baseline;
      gap: 12px;
      padding-block: 6px;
      border-bottom: 1px solid var(--sheetcraft-border-subtle);
    }

    span,
    dd {
      white-space: pre-wrap;
      overflow-wrap: anywhere;
    }
  }

  &__text {
    margin: 0;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
}
</style>
