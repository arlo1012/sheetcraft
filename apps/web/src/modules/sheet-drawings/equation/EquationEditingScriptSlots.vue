<script setup lang="ts">
import { inject } from "vue";
import type { EquationSequence } from "@sheetcraft/core/equation-document";
import { EQUATION_EDITOR_CONTEXT } from "./equation-editor-context";
import EquationEditingSequence from "./EquationEditingSequence.vue";

defineProps<{ superscript?: EquationSequence; subscript?: EquationSequence; before?: boolean }>();
const editor = inject(EQUATION_EDITOR_CONTEXT)!;
</script>

<template>
  <span class="script-slots" :class="{ 'script-preslots': before }">
    <EquationEditingSequence
      v-if="superscript"
      class="script-superscript"
      :data-equation-role="before ? 'presuperscript' : 'superscript'"
      :sequence="superscript"
      :label="editor.labels.value.superscript"
    />
    <EquationEditingSequence
      v-if="subscript"
      class="script-subscript"
      :data-equation-role="before ? 'presubscript' : 'subscript'"
      :sequence="subscript"
      :label="editor.labels.value.subscript"
    />
  </span>
</template>

<style scoped>
.script-slots {
  display: inline-flex;
  flex-direction: column;
  font-size: 0.7em;
  gap: 0.1em;
}
.script-superscript {
  transform: translateY(-0.45em);
}
.script-subscript {
  transform: translateY(0.35em);
}
</style>
