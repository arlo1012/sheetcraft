<script setup lang="ts">
import { computed } from "vue";
import { columnIndexToLabel } from "@sheetcraft/core/coordinates";
import type {
  DelimitedDelimiter,
  DelimitedEncoding,
  ResolvedDelimitedEncoding,
} from "@sheetcraft/core/delimited-text";
import { Button as TButton } from "tdesign-vue-next/es/button";
import { Checkbox as TCheckbox } from "tdesign-vue-next/es/checkbox";
import { Dialog } from "tdesign-vue-next/es/dialog";
import { Form as TForm, FormItem as TFormItem } from "tdesign-vue-next/es/form";
import { Radio as TRadio, RadioGroup as TRadioGroup } from "tdesign-vue-next/es/radio";
import { Select as TSelect } from "tdesign-vue-next/es/select";
import { BaseTable } from "tdesign-vue-next/es/table";
import type { BaseTableCol } from "tdesign-vue-next/es/table/type";
import DialogFooter from "../../../shared/dialog/DialogFooter.vue";
import { useAppI18n, type MessageKey, type MessageParams } from "../../../shared/i18n";
import TableHeightWrapper from "../../../shared/table/TableHeightWrapper.vue";
import type { CsvImportOptionsPatch, CsvImportPreview } from "../useWorkbookCsvActions";

const ROW_INDEX_COLUMN_WIDTH = 56;
const PREVIEW_COLUMN_WIDTH = 128;

const ENCODING_LABELS: Readonly<Record<ResolvedDelimitedEncoding, string>> = {
  "utf-8": "UTF-8",
  "utf-8-bom": "UTF-8 BOM",
  gb18030: "GB18030",
  gbk: "GBK",
  "utf-16le": "UTF-16 LE",
  "utf-16be": "UTF-16 BE",
};

const props = withDefaults(
  defineProps<{
    preview?: CsvImportPreview;
    busy: boolean;
    structureProtected?: boolean;
  }>(),
  {
    preview: undefined,
    structureProtected: false,
  },
);

const emit = defineEmits<{
  updateOptions: [patch: CsvImportOptionsPatch];
  confirm: [];
  cancel: [];
}>();

const { t } = useAppI18n();

function tr(key: string, params?: MessageParams): string {
  return t(key as unknown as MessageKey, params);
}

const encodingOptions = computed(() => {
  const detected = props.preview
    ? ENCODING_LABELS[props.preview.detectedEncoding]
    : ENCODING_LABELS["utf-8"];
  return [
    { value: "auto", label: tr("csv.import.encodingAuto", { detected }) },
    { value: "utf-8", label: tr("csv.import.encodingUtf8") },
    { value: "gb18030", label: tr("csv.import.encodingGb18030") },
    { value: "gbk", label: tr("csv.import.encodingGbk") },
    { value: "utf-16le", label: tr("csv.import.encodingUtf16le") },
  ];
});

const delimiterOptions = computed(() => [
  { value: ",", label: tr("csv.import.delimiterComma") },
  { value: "\t", label: tr("csv.import.delimiterTab") },
  { value: ";", label: tr("csv.import.delimiterSemicolon") },
]);

const tableData = computed(() => {
  const current = props.preview;
  if (!current || !current.rows.length || current.shownColumns === 0) return [];
  return current.rows.map((cells, rowIndex) => {
    const record: Record<string, string | number> = { rowIndex: rowIndex + 1 };
    for (let col = 0; col < current.shownColumns; col += 1) {
      record[`c${col}`] = cells[col] ?? "";
    }
    return record;
  });
});

const tableColumns = computed<BaseTableCol[]>(() => {
  const current = props.preview;
  if (!current) return [];
  const columns: BaseTableCol[] = [
    {
      colKey: "rowIndex",
      title: "#",
      width: ROW_INDEX_COLUMN_WIDTH,
      align: "center",
      fixed: "left",
    },
  ];
  for (let col = 0; col < current.shownColumns; col += 1) {
    columns.push({
      colKey: `c${col}`,
      title: columnIndexToLabel(col),
      width: PREVIEW_COLUMN_WIDTH,
      ellipsis: true,
    });
  }
  return columns;
});

const tableWidth = computed(() => {
  const cols = props.preview?.shownColumns ?? 0;
  return `max(100%, ${ROW_INDEX_COLUMN_WIDTH + cols * PREVIEW_COLUMN_WIDTH}px)`;
});

function onEncodingChange(value: unknown): void {
  if (props.busy) return;
  if (
    value === "auto" ||
    value === "utf-8" ||
    value === "utf-8-bom" ||
    value === "gb18030" ||
    value === "gbk" ||
    value === "utf-16le" ||
    value === "utf-16be"
  ) {
    emit("updateOptions", { encoding: value as DelimitedEncoding });
  }
}

function onDelimiterChange(value: unknown): void {
  if (props.busy) return;
  if (value === "," || value === "\t" || value === ";") {
    emit("updateOptions", { delimiter: value as DelimitedDelimiter });
  }
}

function onTargetChange(value: unknown): void {
  if (props.busy) return;
  if (value === "new-sheet" || value === "replace-workbook") {
    emit("updateOptions", { target: value });
  }
}

function onPreserveLeadingZerosChange(checked: boolean): void {
  if (props.busy) return;
  emit("updateOptions", { preserveLeadingZeros: Boolean(checked) });
}

function confirm(): void {
  if (props.busy) return;
  emit("confirm");
}

function cancel(): void {
  if (props.busy) return;
  emit("cancel");
}
</script>

<template>
  <Dialog
    v-if="preview"
    :visible="true"
    role="dialog"
    aria-modal="true"
    :header="tr('csv.import.title')"
    :aria-label="tr('csv.import.title')"
    :close-btn="!busy"
    :close-on-esc-keydown="!busy"
    :close-on-overlay-click="false"
    :confirm-on-enter="false"
    width="min(680px, calc(100vw - 32px))"
    placement="center"
    @close="cancel"
  >
    <div class="csv-import-dialog">
      <p class="csv-import-dialog__summary" data-csv-file-summary>
        {{
          tr("csv.import.fileSummary", {
            filename: preview.filename,
            rows: preview.totalRows,
            columns: preview.totalColumns,
          })
        }}
      </p>
      <TForm class="csv-import-dialog__form sheetcraft-form-grid" label-align="top" @submit.prevent>
        <div class="csv-import-dialog__row">
          <TFormItem :label="tr('csv.import.encoding')">
            <TSelect
              :value="preview.encoding"
              :options="encodingOptions"
              :disabled="busy"
              :aria-label="tr('csv.import.encoding')"
              data-csv-encoding
              @change="onEncodingChange"
            />
          </TFormItem>
          <TFormItem :label="tr('csv.import.delimiter')">
            <TSelect
              :value="preview.delimiter"
              :options="delimiterOptions"
              :disabled="busy"
              :aria-label="tr('csv.import.delimiter')"
              data-csv-delimiter
              @change="onDelimiterChange"
            />
          </TFormItem>
        </div>
        <TFormItem :label="tr('csv.import.target')">
          <TRadioGroup
            :value="preview.target"
            :disabled="busy"
            :aria-label="tr('csv.import.target')"
            class="csv-import-dialog__target"
            data-csv-target
            @change="onTargetChange"
          >
            <TRadio value="new-sheet" :disabled="busy || structureProtected">
              {{ tr("csv.import.targetNewSheet") }}
            </TRadio>
            <TRadio value="replace-workbook">
              {{ tr("csv.import.targetReplaceWorkbook") }}
            </TRadio>
          </TRadioGroup>
        </TFormItem>
        <div class="csv-import-dialog__option">
          <TCheckbox
            :checked="preview.preserveLeadingZeros"
            :disabled="busy"
            data-csv-preserve-leading-zeros
            @change="onPreserveLeadingZerosChange"
          >
            {{ tr("csv.import.preserveLeadingZeros") }}
          </TCheckbox>
        </div>
      </TForm>
      <div class="csv-import-dialog__preview-section">
        <div class="csv-import-dialog__preview-heading">
          <strong>{{ tr("csv.import.previewTitle") }}</strong>
          <span v-if="preview.truncated" data-csv-preview-truncated>
            {{
              tr("csv.import.previewTruncated", {
                shownRows: preview.shownRows,
                totalRows: preview.totalRows,
                shownColumns: preview.shownColumns,
                totalColumns: preview.totalColumns,
              })
            }}
          </span>
        </div>
        <div class="csv-import-dialog__preview-stage">
          <TableHeightWrapper v-slot="{ height }">
            <BaseTable
              class="sheetcraft-table--mini"
              row-key="rowIndex"
              :data="tableData"
              :columns="tableColumns"
              :height="height"
              :table-content-width="tableWidth"
              :bordered="false"
              cell-empty-content=""
              :empty="tr('csv.import.previewEmpty')"
              size="small"
              table-layout="fixed"
              hover
              :aria-label="tr('csv.import.previewTitle')"
            />
          </TableHeightWrapper>
        </div>
      </div>
    </div>
    <template #footer>
      <DialogFooter>
        <TButton
          theme="default"
          variant="base"
          :disabled="busy"
          data-csv-import-cancel
          @click="cancel"
        >
          {{ tr("csv.import.cancel") }}
        </TButton>
        <TButton
          theme="primary"
          variant="base"
          :loading="busy"
          :disabled="busy"
          data-csv-import-confirm
          @click="confirm"
        >
          {{ tr("csv.import.confirm") }}
        </TButton>
      </DialogFooter>
    </template>
  </Dialog>
</template>

<style scoped lang="scss">
.csv-import-dialog {
  display: grid;
  gap: 12px;
  min-width: 0;

  &__summary {
    margin: 0;
    padding: 8px 12px;
    border-radius: var(--sheetcraft-radius-dialog-card);
    background: var(--sheetcraft-surface-dialog-card);
    color: var(--sheetcraft-text-secondary);
    overflow-wrap: anywhere;
  }

  &__form {
    display: grid;
    gap: 10px;
    min-width: 0;
  }

  &__row {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 12px;
    min-width: 0;
  }

  &__target {
    display: flex;
    flex-wrap: wrap;
    gap: 16px;
  }

  &__option {
    display: flex;
    align-items: center;
  }

  &__preview-section {
    display: grid;
    gap: 6px;
    min-width: 0;
  }

  &__preview-heading {
    display: flex;
    align-items: baseline;
    flex-wrap: wrap;
    gap: 8px;

    span {
      margin-left: auto;
      color: var(--sheetcraft-text-secondary);
      font-size: var(--sheetcraft-font-size-body-small);
      line-height: var(--sheetcraft-line-height-body-small);
    }
  }

  &__preview-stage {
    height: 240px;
    min-width: 0;
    min-height: 0;
  }
}

@media (max-width: 560px) {
  .csv-import-dialog__row {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
