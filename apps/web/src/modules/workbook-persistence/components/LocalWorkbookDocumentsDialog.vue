<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import { Button } from "tdesign-vue-next/es/button";
import { Dialog } from "tdesign-vue-next/es/dialog";
import { Input } from "tdesign-vue-next/es/input";
import { Radio, RadioGroup } from "tdesign-vue-next/es/radio";
import DialogFooter from "../../../shared/dialog/DialogFooter.vue";
import FormatSection from "../../../shared/format-pane/FormatSection.vue";
import { isAppLocale, useAppI18n } from "../../../shared/i18n";
import { MAX_LOCAL_DOCUMENT_NAME_LENGTH, type LocalDocumentKind } from "../localWorkbookDirectory";
import { localWorkbookDocumentMessages } from "../localWorkbookDocumentMessages";
import { useLocalWorkbookDocuments } from "../useLocalWorkbookDocuments";

const props = defineProps<{ options: Parameters<typeof useLocalWorkbookDocuments>[0] }>();
const emit = defineEmits<{ close: []; history: [] }>();
const documents = useLocalWorkbookDocuments(props.options);
const { visible, busy, entries, error, pending, savedCopy } = documents;
const { locale } = useAppI18n();
const labels = computed(
  () => localWorkbookDocumentMessages[isAppLocale(locale.value) ? locale.value : "en-US"],
);
const dateTime = computed(
  () => new Intl.DateTimeFormat(locale.value, { dateStyle: "medium", timeStyle: "short" }),
);
const name = ref("");
const category = ref<LocalDocumentKind>("document");
const shown = computed(() => entries.value.filter((entry) => entry.kind === category.value));
const confirmation = computed(() => {
  const action = pending.value;
  const text = labels.value;
  switch (action?.kind) {
    case "open":
      return {
        title: text.openTitle(action.entry.name),
        description: text.openDescription,
        button: text.open,
      };
    case "overwrite":
      return {
        title: text.overwriteTitle(action.entry.name),
        description: text.overwriteDescription,
        button: text.overwrite,
      };
    case "blank":
      return { title: text.blankTitle, description: text.blankDescription, button: text.newBlank };
  }
});

watch(savedCopy, (saved) => {
  if (saved) name.value = "";
});
watch(visible, (open) => {
  if (!open) emit("close");
});
onMounted(async () => {
  await documents.open();
  if (!visible.value) emit("close");
});

function openCurrentHistory(): void {
  documents.close();
  emit("history");
}
</script>

<template>
  <Dialog
    v-if="visible"
    visible
    :header="confirmation?.title ?? labels.title"
    :confirm-btn="null"
    :cancel-btn="null"
    :close-on-overlay-click="false"
    :close-on-esc-keydown="!busy"
    :close-btn="!busy"
    width="min(720px, calc(100vw - 32px))"
    placement="center"
    data-local-workbook-dialog
    @close="pending ? documents.cancelConfirmation() : documents.close()"
  >
    <div class="local-documents" :aria-busy="busy">
      <p>{{ labels.localOnly }}</p>
      <template v-if="pending">
        <p data-local-workbook-confirmation>
          {{ confirmation?.description }}
        </p>
        <p v-if="pending.kind === 'open'">
          {{ labels.revision(pending.version.revision) }} ·
          {{ dateTime.format(pending.version.savedAt) }}
        </p>
      </template>
      <template v-else>
        <div class="local-documents__actions">
          <Button
            theme="default"
            variant="base"
            :disabled="busy"
            data-local-new-blank
            @click="documents.requestBlank()"
            >{{ labels.newBlank }}</Button
          >
        </div>
        <form class="local-documents__save" @submit.prevent="documents.saveAs(name, 'document')">
          <label>
            {{ labels.current }}
            <Input
              :value="name"
              :disabled="busy"
              :maxlength="MAX_LOCAL_DOCUMENT_NAME_LENGTH"
              :placeholder="labels.name"
              :aria-label="labels.name"
              data-local-workbook-name
              @update:value="name = String($event)"
            />
          </label>
          <div class="local-documents__actions">
            <Button
              type="submit"
              theme="primary"
              variant="base"
              :disabled="busy || !name.trim()"
              data-local-save-copy
              >{{ labels.saveCopy }}</Button
            >
            <Button
              theme="default"
              variant="base"
              :disabled="busy || !name.trim()"
              data-local-save-template
              @click="documents.saveAs(name, 'template')"
              >{{ labels.saveTemplate }}</Button
            >
          </div>
        </form>
        <RadioGroup v-model="category" :disabled="busy" :aria-label="labels.title">
          <Radio value="document">{{ labels.recent }}</Radio>
          <Radio value="template">{{ labels.templates }}</Radio>
        </RadioGroup>
        <p v-if="!shown.length && !busy">
          {{ category === "template" ? labels.emptyTemplates : labels.emptyDocuments }}
        </p>
        <ul v-else class="local-documents__list">
          <li
            v-for="entry in shown"
            :key="entry.id"
            class="local-documents__entry"
            :data-local-document="entry.id"
          >
            <div class="local-documents__description">
              <strong>{{ entry.name }}</strong>
              <small>{{ labels.savedAt }} · {{ dateTime.format(entry.savedAt) }}</small>
              <small v-if="entry.lastOpenedAt !== undefined"
                >{{ labels.openedAt }} · {{ dateTime.format(entry.lastOpenedAt) }}</small
              >
            </div>
            <div class="local-documents__actions">
              <Button
                theme="default"
                variant="base"
                :disabled="busy"
                data-local-open
                @click="documents.requestOpen(entry)"
                >{{ labels.open }}</Button
              >
              <Button
                v-if="entry.kind === 'document'"
                variant="text"
                :disabled="busy"
                data-local-overwrite
                @click="documents.requestOverwrite(entry)"
                >{{ labels.overwrite }}</Button
              >
            </div>
            <FormatSection
              v-if="entry.history.length"
              :title="labels.previous"
              class="local-documents__versions"
            >
              <ul class="local-documents__list">
                <li v-for="version in entry.history" :key="version.revision">
                  <Button
                    variant="text"
                    :disabled="busy"
                    :data-local-version="version.revision"
                    @click="documents.requestOpen(entry, version)"
                  >
                    {{ labels.revision(version.revision) }} · {{ dateTime.format(version.savedAt) }}
                  </Button>
                </li>
              </ul>
            </FormatSection>
          </li>
        </ul>
      </template>
    </div>
    <template #footer>
      <DialogFooter
        :status="
          error
            ? labels.errors[error]
            : busy
              ? labels.loading
              : savedCopy
                ? labels.saved
                : undefined
        "
        :theme="error ? 'error' : busy ? 'info' : 'success'"
      >
        <template v-if="!pending" #leading>
          <Button variant="text" :disabled="busy" @click="openCurrentHistory">{{
            labels.history
          }}</Button>
          <Button
            variant="text"
            :disabled="busy"
            data-local-image-report
            @click="documents.exportImageReport()"
            >{{ labels.imageReport }}</Button
          >
        </template>
        <template v-if="pending">
          <Button
            theme="default"
            variant="base"
            :disabled="busy"
            @click="documents.cancelConfirmation()"
            >{{ labels.cancel }}</Button
          >
          <Button
            theme="primary"
            variant="base"
            :disabled="busy"
            data-local-confirm
            @click="documents.confirm()"
            >{{ confirmation?.button }}</Button
          >
        </template>
        <template v-else>
          <Button theme="default" variant="base" :disabled="busy" @click="documents.refresh()">{{
            labels.refresh
          }}</Button>
          <Button theme="default" variant="base" :disabled="busy" @click="documents.close()">{{
            labels.close
          }}</Button>
        </template>
      </DialogFooter>
    </template>
  </Dialog>
</template>

<style scoped lang="scss">
.local-documents,
.local-documents__save,
.local-documents__list,
.local-documents__description {
  display: grid;
  gap: 12px;
}

.local-documents p,
.local-documents__list {
  margin: 0;
}

.local-documents__list {
  padding: 0;
  list-style: none;
}

.local-documents__description {
  gap: 3px;
  overflow-wrap: anywhere;
}

.local-documents__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.local-documents__entry {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding-block: 8px;
  border-block-start: 1px solid var(--sheetcraft-border-divider);
}

.local-documents__versions {
  flex-basis: 100%;
}
</style>
