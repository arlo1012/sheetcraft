<script setup lang="ts">
import { computed, onScopeDispose, ref, shallowRef } from "vue";
import { Button } from "tdesign-vue-next/es/button";
import { formatCellAddress } from "@sheetcraft/core/coordinates";
import { useAppI18n } from "../../shared/i18n";
import {
  createSelectionPluginSandbox,
  selectionStatisticsExample,
  selectionTruncateExample,
  type SelectionStatistics,
  type SelectionPluginMetric,
} from "../../modules/plugin-sandbox";
import {
  openSelectionPluginLibrary,
  selectionPackage,
  type OpenPluginSelection,
  type NumberGrant,
  type PluginPackage,
} from "../selection-plugin-library";

const props = defineProps<{ openSelection: OpenPluginSelection }>();
const { t } = useAppI18n();
const file = ref<HTMLInputElement>();
const candidate = shallowRef<PluginPackage>();
const notice = ref<
  "invalid" | "storage" | "failed" | "stale" | "applied" | "unchanged" | "installed" | "removed"
>();
const alert = computed(
  () =>
    notice.value === "invalid" ||
    notice.value === "storage" ||
    notice.value === "failed" ||
    notice.value === "stale",
);
let library: ReturnType<typeof openSelectionPluginLibrary> | undefined;
try {
  library = openSelectionPluginLibrary();
} catch {
  notice.value = "storage";
}
const entries = computed(() => library?.installed.value ?? []);
const previous = computed(
  () => entries.value.find((e) => e.current.manifest.id === candidate.value?.manifest.id)?.current,
);
const busy = ref(false);
const stats = shallowRef<SelectionStatistics>();
const proposed = shallowRef<ReturnType<NumberGrant["review"]>>();
const current = ref("");
let grant: NumberGrant | undefined;
let runner: ReturnType<typeof createSelectionPluginSandbox> | undefined;
let task: AbortController | undefined;

function releaseGrant() {
  const owner = grant;
  grant = undefined;
  owner?.dispose();
}
function stop() {
  task?.abort();
  task = undefined;
  releaseGrant();
  runner?.dispose();
  runner = undefined;
  proposed.value = undefined;
  stats.value = undefined;
  candidate.value = undefined;
  notice.value = undefined;
  current.value = "";
  busy.value = false;
}
function beginTask(name = "") {
  if (busy.value) return;
  stop();
  current.value = name;
  busy.value = !!name;
  task = new AbortController();
  return task.signal;
}
onScopeDispose(stop);
function checkLibrary() {
  try {
    library?.assertCurrent();
    return !!library;
  } catch {
    stop();
    notice.value = "storage";
    return false;
  }
}
window.addEventListener("storage", checkLibrary);
onScopeDispose(() => window.removeEventListener("storage", checkLibrary));

function offer(json: string) {
  if (busy.value) return;
  stop();
  try {
    candidate.value = selectionPackage(json);
  } catch {
    notice.value = "invalid";
  }
}
async function readFile() {
  const input = file.value;
  const chosen = input?.files?.[0];
  if (!input || !chosen) return;
  input.value = "";
  const signal = beginTask();
  if (!signal) return;
  try {
    if (chosen.size > 4096) throw new Error("limit");
    const json = new TextDecoder("utf-8", { fatal: true }).decode(await chosen.arrayBuffer());
    if (!signal.aborted) offer(json);
  } catch {
    if (!signal.aborted) notice.value = "invalid";
  }
}

async function run(pkg: PluginPackage, stage = false) {
  const signal = beginTask(pkg.manifest.name);
  if (!signal || !checkLibrary()) return;
  const sandbox = (runner = createSelectionPluginSandbox());
  const { json, manifest } = pkg;
  try {
    const owner = stage
      ? undefined
      : (grant = props.openSelection(manifest.id, manifest.program.kind));
    if (owner) {
      const revoke = () => {
        if (grant !== owner) return;
        stop();
        notice.value = "stale";
      };
      if (owner.signal.aborted) return revoke();
      owner.signal.addEventListener("abort", revoke, { once: true });
    }
    if (manifest.program.kind === "statistics") {
      const result = await sandbox.run(json, () => {
        if (!owner) return [1, 2];
        library!.assertCurrent();
        return owner.tools.readNumbers().cells.map((c) => c.value);
      });
      if (signal.aborted) return;
      if (owner) {
        owner.tools.readNumbers();
        stats.value = result;
      }
    } else {
      const intent = await sandbox.requestPreview(json);
      if (signal.aborted || intent.kind !== "truncate" || !checkLibrary()) return;
      if (owner) {
        const snapshot = owner.tools.readNumbers();
        proposed.value = owner.tools.previewTruncate(snapshot.revision);
        if (!proposed.value) notice.value = "unchanged";
      }
    }
    if (stage) await editLibrary("install", json, signal);
  } catch {
    if (!signal.aborted) notice.value = "failed";
  } finally {
    sandbox.dispose();
    if (!signal.aborted) {
      if (!proposed.value) releaseGrant();
      runner = undefined;
      busy.value = false;
    }
  }
}

async function editLibrary(action: "install" | "remove", value: string, signal: AbortSignal) {
  try {
    await library![action](value, signal);
    if (!signal.aborted) notice.value = action === "install" ? "installed" : "removed";
  } catch {
    if (!signal.aborted) notice.value = "storage";
  }
}
async function remove({ manifest }: PluginPackage) {
  const signal = beginTask(manifest.name);
  if (!signal) return;
  await editLibrary("remove", manifest.id, signal);
  if (!signal.aborted) busy.value = false;
}
function approve() {
  const preview = proposed.value;
  if (!preview || !grant || !checkLibrary()) return;
  proposed.value = undefined;
  const owner = grant;
  grant = undefined;
  try {
    owner.approve(preview.planId);
    notice.value = "applied";
  } catch {
    notice.value = owner.signal.aborted ? "stale" : "failed";
  } finally {
    owner.dispose();
  }
}
function metricLabel(key: SelectionPluginMetric) {
  return t(`extensions.plugins.${key}`);
}
</script>

<template>
  <section class="selection-plugins" data-selection-plugins>
    <strong>{{ t("extensions.plugins.title") }}</strong>
    <p>{{ t("extensions.plugins.description") }}</p>
    <template v-if="library">
      <input
        ref="file"
        hidden
        type="file"
        accept=".json,application/json"
        :disabled="busy"
        data-plugin-file
        @change="readFile"
      />
      <div class="selection-plugins__actions">
        <Button theme="default" :disabled="busy" data-plugin-pick @click="file?.click()">{{
          t("extensions.plugins.pick")
        }}</Button>
        <Button
          variant="text"
          :disabled="busy"
          data-plugin-example="statistics"
          @click="offer(selectionStatisticsExample)"
          >{{ t("extensions.plugins.example") }}</Button
        >
        <Button
          variant="text"
          :disabled="busy"
          data-plugin-example="truncate"
          @click="offer(selectionTruncateExample)"
          >{{ t("extensions.plugins.truncate") }}</Button
        >
      </div>
      <div v-if="candidate" class="selection-plugins__proposal">
        <strong>{{ candidate.manifest.name }}</strong>
        <code
          >{{ candidate.manifest.id }} · {{ previous ? previous.manifest.version + " → " : ""
          }}{{ candidate.manifest.version }}</code
        >
        <p>
          {{
            t(
              candidate.manifest.program.kind === "statistics"
                ? "extensions.plugins.read"
                : "extensions.plugins.preview",
            )
          }}
        </p>
        <p v-if="candidate.manifest.program.kind === 'statistics'">
          {{ candidate.manifest.program.metrics.map(metricLabel).join(" · ") }}
        </p>
        <p
          v-if="previous && previous.manifest.program.kind !== candidate.manifest.program.kind"
          role="alert"
        >
          {{ t("extensions.plugins.changed") }}
        </p>
        <div class="selection-plugins__actions">
          <Button data-plugin-install @click="run(candidate, true)">{{
            t("extensions.install")
          }}</Button>
          <Button theme="default" @click="stop">{{ t("common.cancel") }}</Button>
        </div>
      </div>
      <ul v-if="entries.length" class="selection-plugins__entries">
        <li
          v-for="entry in entries"
          :key="entry.current.manifest.id"
          :data-installed-plugin="entry.current.manifest.id"
        >
          <strong>{{ entry.current.manifest.name }} · {{ entry.current.manifest.version }}</strong>
          <code>{{ entry.current.manifest.id }}</code>
          <div class="selection-plugins__actions">
            <Button
              size="small"
              data-plugin-run
              :disabled="busy || !!candidate || !!proposed"
              @click="run(entry.current)"
              >{{
                t(
                  entry.current.manifest.program.kind === "statistics"
                    ? "extensions.plugins.run"
                    : "extensions.plugins.plan",
                )
              }}</Button
            >
            <Button
              v-if="entry.previous"
              variant="text"
              size="small"
              :disabled="busy"
              data-plugin-revert
              @click="offer(entry.previous.json)"
              >{{
                t("extensions.plugins.rollback", { version: entry.previous.manifest.version })
              }}</Button
            >
            <Button
              theme="danger"
              size="small"
              variant="text"
              :disabled="busy"
              data-plugin-remove
              @click="remove(entry.current)"
              >{{ t("extensions.remove") }}</Button
            >
          </div>
        </li>
      </ul>
      <div v-if="busy || proposed || stats" class="selection-plugins__proposal">
        <strong>{{ current }}</strong>
        <dl v-if="stats" data-plugin-results>
          <div v-for="(value, key) in stats" :key="key">
            <dt>{{ metricLabel(key) }}</dt>
            <dd>{{ value ?? "—" }}</dd>
          </div>
        </dl>
        <ol v-if="proposed" data-plugin-diff>
          <li v-for="change in proposed.changes" :key="formatCellAddress(change)">
            {{ formatCellAddress(change) }} · {{ change.before }} → {{ change.after }}
          </li>
        </ol>
        <div class="selection-plugins__actions">
          <Button v-if="proposed" data-plugin-approve @click="approve">{{
            t("extensions.plugins.approve")
          }}</Button>
          <Button theme="default" data-plugin-stop @click="stop">{{
            t(busy ? "extensions.plugins.stop" : proposed ? "common.cancel" : "common.close")
          }}</Button>
        </div>
      </div>
    </template>
    <p v-if="notice" :role="alert ? 'alert' : 'status'" data-plugin-status>
      {{ t(`extensions.plugins.${notice}`) }}
    </p>
  </section>
</template>
<style scoped lang="scss">
.selection-plugins {
  min-width: 0;
  overflow-wrap: anywhere;
  &__actions {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
    margin-top: 6px;
  }
  &__entries {
    padding: 0;
    margin: 0;
    list-style: none;
  }
  &__entries li,
  &__proposal {
    margin-top: 10px;
    border-top: 1px solid var(--sheetcraft-border-control);
    padding-top: 10px;
  }
  code {
    display: block;
    color: var(--sheetcraft-text-secondary);
  }
  ol {
    max-height: 144px;
    overflow: auto;
  }
  dl {
    display: flex;
    flex-wrap: wrap;
    gap: 12px;
  }
  dd {
    margin: 0;
    font-weight: 600;
  }
}
</style>
