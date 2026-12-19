<script setup lang="ts">
import { computed, onScopeDispose, ref, shallowRef, watch } from "vue";
import type { NumberScriptLanguage } from "@sheetcraft/core/automation/number-script";
import { Button } from "tdesign-vue-next/es/button";
import { Dialog } from "tdesign-vue-next/es/dialog";
import { Radio, RadioGroup } from "tdesign-vue-next/es/radio";
import { Textarea } from "tdesign-vue-next/es/textarea";
import DialogFooter from "../../shared/dialog/DialogFooter.vue";
import { vNativeControl } from "../../shared/tdesign/native-control";
import { useScriptMessages } from "./script-messages";
import { runAutomation, ScriptFailure } from "./run-automation";
import type { ScriptSelection, ScriptChange } from "./script-selection";

import type { MacroScope, MacroSelection } from "./macro-scope";
const monthlyReport = `Sub MonthlyReport()
  Dim i As Long, total As Double
  total = 0
  For i = 2 To 5
    If Worksheets("Payments").Cells(i, 3).Value = "Paid" Then
      total = total + Worksheets("Payments").Cells(i, 2).Value
    End If
  Next i
  Worksheets("Summary").Range("B2").Value = total
  Worksheets("Summary").Range("B2").NumberFormat = "#,##0.00"
End Sub`;
const props = defineProps<{
  openSelection: () => ScriptSelection;
  openMacroSelection: (areas: MacroScope) => MacroSelection;
}>();
const emit = defineEmits<{ close: [] }>();
const messages = useScriptMessages();
type Operation = keyof typeof messages.value.operations;
function script(lang: NumberScriptLanguage, operations: Operation[]) {
  const body = operations.reduce<string>((value, fn) => `Math.${fn}(${value})`, "value");
  return `selection.map(${lang === "typescript" ? "(value: number): number" : "(value)"} => ${body});`;
}
const language = ref<NumberScriptLanguage | "vba">("javascript");
const macro = computed(() => language.value === "vba");
const read = ref("Payments!B2:C5");
const write = ref("Summary!B2");
const drafts = ref({
  vba: monthlyReport,
  javascript: script("javascript", ["trunc"]),
  typescript: script("typescript", ["round"]),
});
const source = computed({
  get: () => drafts.value[language.value],
  set: (value: string) => {
    drafts.value[language.value] = value;
  },
});
const steps = ref<Operation[]>();
const changes = shallowRef<readonly ScriptChange[]>([]);
const busy = ref(false);
const failure = shallowRef<ScriptFailure | "selection" | "stale" | "scope">();
const success = ref<"applied" | "unchanged">();
const status = computed(() => {
  const error = failure.value;
  const m = messages.value;
  if (error instanceof ScriptFailure) {
    const where = error.line && error.column ? m.position(error.line, error.column) : "";
    return where + m.errors[error.code];
  }
  if (error) return m.errors[error];
  if (busy.value) return m.running;
  return success.value ? m[success.value] : "";
});

let task: { controller: AbortController; selection: ScriptSelection | MacroSelection } | undefined;
function release() {
  const request = task;
  task = undefined;
  request?.controller.abort();
  request?.selection.dispose();
  busy.value = false;
  changes.value = [];
}
function reset() {
  release();
  failure.value = undefined;
  success.value = undefined;
}
watch([source, language, read, write], reset, { flush: "sync" });
onScopeDispose(release);

function loadExample() {
  reset();
  source.value =
    language.value === "vba"
      ? monthlyReport
      : script(language.value, language.value === "javascript" ? ["trunc"] : ["round"]);
}
function record() {
  reset();
  steps.value = [];
}
function generate() {
  if (!steps.value?.length || language.value === "vba") return;
  source.value = script(language.value, steps.value);
  steps.value = undefined;
}
async function preview() {
  reset();
  if (source.value.length > (macro.value ? 16384 : 4096)) {
    failure.value = new ScriptFailure("limit");
    return;
  }
  try {
    task = {
      controller: new AbortController(),
      selection: macro.value
        ? props.openMacroSelection({ read: read.value, write: write.value })
        : props.openSelection(),
    };
  } catch {
    failure.value = macro.value ? "scope" : "selection";
    return;
  }
  busy.value = true;
  const request = task;
  const { controller, selection } = request;
  const revoke = () => {
    if (task !== request || controller.signal.aborted) return;
    release();
    failure.value = "stale";
  };
  if (selection.signal.aborted) return revoke();
  selection.signal.addEventListener("abort", revoke, { once: true, signal: controller.signal });
  try {
    if ("input" in selection) {
      const result = await runAutomation(
        { language: "vba", source: source.value, input: selection.input },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      changes.value = selection.preview(result);
    } else if (language.value !== "vba") {
      const result = await runAutomation(
        {
          language: language.value,
          source: source.value,
          values: selection.cells.map((cell) => cell.value),
        },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      changes.value = selection.preview(result);
    }
    if (!changes.value.length) success.value = "unchanged";
  } catch (error) {
    if (!controller.signal.aborted)
      failure.value = error instanceof ScriptFailure ? error : "stale";
  } finally {
    if (!controller.signal.aborted) {
      busy.value = false;
      if (!changes.value.length) release();
    }
  }
}
function approve() {
  if (!task || !changes.value.length) return;
  const { controller, selection } = task;
  controller.abort();
  try {
    if (selection.approve()) success.value = "applied";
    else failure.value = "stale";
  } catch {
    failure.value = "stale";
  } finally {
    release();
  }
}
function close() {
  reset();
  emit("close");
}
</script>

<template>
  <Dialog
    visible
    :header="messages.title"
    :close-on-overlay-click="false"
    :confirm-on-enter="false"
    width="min(680px, calc(100vw - 32px))"
    placement="center"
    attach="body"
    @close="close"
  >
    <section class="local-script" data-automation>
      <div class="local-script__row">
        <RadioGroup v-model="language" :aria-label="messages.language" :disabled="!!steps">
          <Radio value="javascript">JavaScript</Radio>
          <Radio value="typescript" data-script-typescript>TypeScript</Radio>
          <Radio value="vba" data-script-vba>{{ messages.macro }}</Radio>
        </RadioGroup>
        <Button
          v-if="!steps"
          theme="default"
          variant="text"
          data-script-example
          @click="loadExample"
          >{{ messages.example }}</Button
        >
        <Button
          v-if="!steps && !macro"
          theme="default"
          variant="text"
          data-script-record
          @click="record"
          >{{ messages.record }}</Button
        >
      </div>
      <p>{{ steps ? messages.recordHelp : macro ? messages.macroHint : messages.hint }}</p>
      <div v-if="macro" class="local-script__areas">
        <label
          >{{ messages.read
          }}<Textarea
            v-model="read"
            v-native-control="{
              attributes: {
                'aria-label': messages.read,
                'data-script-read': '',
                spellcheck: false,
              },
            }"
            :autosize="{ minRows: 1, maxRows: 3 }"
        /></label>
        <label
          >{{ messages.write
          }}<Textarea
            v-model="write"
            v-native-control="{
              attributes: {
                'aria-label': messages.write,
                'data-script-write': '',
                spellcheck: false,
              },
            }"
            :autosize="{ minRows: 1, maxRows: 3 }"
        /></label>
      </div>
      <template v-if="steps">
        <div class="local-script__row">
          <Button
            theme="default"
            data-script-truncate
            :disabled="steps.length >= 8"
            @click="steps.push('trunc')"
            >{{ messages.operations.trunc }}</Button
          >
          <Button
            theme="default"
            data-script-round
            :disabled="steps.length >= 8"
            @click="steps.push('round')"
            >{{ messages.operations.round }}</Button
          >
          <Button
            theme="default"
            data-script-abs
            :disabled="steps.length >= 8"
            @click="steps.push('abs')"
            >{{ messages.operations.abs }}</Button
          >
        </div>
        <ol>
          <li v-for="(step, index) in steps" :key="index">{{ messages.operations[step] }}</li>
        </ol>
      </template>
      <Textarea
        v-else
        v-model="source"
        v-native-control="{
          attributes: {
            'aria-label': messages.editor,
            'data-script-editor': '',
            spellcheck: false,
            autocomplete: 'off',
          },
        }"
        :autosize="{ minRows: 4, maxRows: 9 }"
      />
      <template v-if="changes.length">
        <strong>{{ messages.review }} · {{ changes.length }}</strong>
        <ul data-script-diff>
          <li
            v-for="change in changes"
            :key="change.address + (change.format ? ':format' : ':value')"
          >
            <strong>{{ change.address }}</strong>
            <span v-if="change.format">{{ messages.format }}</span> ·
            {{ change.before === "null" ? messages.blank : change.before }} →
            {{ change.after === "null" ? messages.blank : change.after }}
          </li>
        </ul>
      </template>
    </section>
    <template #footer>
      <DialogFooter :status="status" :theme="failure ? 'error' : success ? 'success' : 'info'">
        <template v-if="steps">
          <Button theme="default" @click="steps = undefined">{{ messages.cancel }}</Button>
          <Button :disabled="!steps.length" data-script-generate @click="generate">{{
            messages.generate
          }}</Button>
        </template>
        <Button v-else-if="busy" theme="default" data-script-stop @click="reset">{{
          messages.stop
        }}</Button>
        <template v-else-if="changes.length">
          <Button theme="default" data-script-cancel @click="reset">{{ messages.cancel }}</Button>
          <Button data-script-approve @click="approve">{{ messages.approve }}</Button>
        </template>
        <template v-else>
          <Button theme="default" data-script-close @click="close">{{ messages.close }}</Button>
          <Button :disabled="!source.trim()" data-script-preview @click="preview">{{
            macro ? messages.authorize : messages.preview
          }}</Button>
        </template>
      </DialogFooter>
    </template>
  </Dialog>
</template>

<style scoped lang="scss">
.local-script {
  display: grid;
  gap: 12px;
  min-width: 0;
  &__areas {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 210px), 1fr));
    gap: 12px;
    label {
      min-width: 0;
      display: grid;
      gap: 4px;
    }
  }
  &__row {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: center;
  }
  p {
    margin: 0;
    color: var(--sheetcraft-text-secondary);
  }
  ol,
  ul {
    margin: 0;
    padding-inline-start: 20px;
    max-height: min(28vh, 200px);
    overflow: auto;
    overflow-wrap: anywhere;
  }
}
</style>
