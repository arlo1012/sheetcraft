<script setup lang="ts">
import { onScopeDispose } from "vue";
import { Button } from "tdesign-vue-next/es/button";
import { useAppI18n } from "../../shared/i18n";
import type { useProofreadingExtension } from "../../modules/text-proofreading/useProofreadingExtension";
import type { useOfficePaletteExtension } from "../../modules/office-palette/useOfficePaletteExtension";

const props = defineProps<{
  extension:
    | ReturnType<typeof useProofreadingExtension>
    | ReturnType<typeof useOfficePaletteExtension>;
  title: string;
  builtin: string;
  consent: "extensions.consent" | "extensions.paletteConsent";
  canRemove?: boolean;
  blockCheck?: boolean;
  feedback?: string;
}>();
const { t } = useAppI18n();
const { installed, active, busy, candidate, failed } = props.extension;
onScopeDispose(props.extension.cancel);
</script>

<template>
  <section>
    <strong>{{ title }}</strong>
    <p role="status" data-release-status>
      {{
        installed
          ? t(active ? "extensions.active" : "extensions.installed", { version: installed.version })
          : builtin
      }}
    </p>
    <slot v-if="active" />
    <p v-if="candidate">{{ t(consent, { version: candidate.version }) }}</p>
    <div class="package-actions">
      <Button
        v-if="candidate"
        theme="primary"
        :loading="busy"
        data-release-install
        @click="extension.install"
        >{{ t("extensions.install") }}</Button
      >
      <Button
        v-if="candidate || busy"
        theme="default"
        data-release-cancel
        @click="extension.cancel"
        >{{ t("extensions.cancel") }}</Button
      >
      <template v-if="!candidate">
        <Button
          theme="default"
          data-release-check
          :loading="busy"
          :disabled="blockCheck"
          @click="extension.check"
          >{{ t("extensions.check") }}</Button
        >
        <template v-if="installed">
          <Button v-if="active" theme="default" data-release-disable @click="extension.disable">{{
            t("extensions.disable")
          }}</Button>
          <Button
            v-else
            theme="default"
            data-release-enable
            :disabled="busy"
            @click="extension.enable"
            >{{ t("extensions.enable") }}</Button
          >
          <slot name="actions" />
        </template>
        <Button
          v-if="installed || canRemove"
          theme="danger"
          variant="text"
          data-release-remove
          @click="extension.uninstall"
          >{{ t("extensions.remove") }}</Button
        >
      </template>
    </div>
    <p v-if="failed" role="alert">{{ feedback ?? t("extensions.failed") }}</p>
  </section>
</template>
<style scoped lang="scss">
.package-actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  margin-top: 12px;
}
p {
  margin: 6px 0 0;
  line-height: 1.6;
  color: var(--sheetcraft-text-secondary);
}
[role="alert"] {
  color: var(--sheetcraft-status-error);
}
</style>
