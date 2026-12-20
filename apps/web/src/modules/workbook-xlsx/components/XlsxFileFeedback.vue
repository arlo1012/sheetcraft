<script setup lang="ts">
import { computed } from "vue";
import { Alert } from "tdesign-vue-next/es/alert";
import { Dialog } from "tdesign-vue-next/es/dialog";
import { Tag } from "tdesign-vue-next/es/tag";
import { useAppI18n, type MessageKey } from "../../../shared/i18n";
import type { XlsxCompatibilityReport, XlsxCompatibilitySeverity } from "../xlsxWorkerProtocol";
import type { XlsxConfirmation, XlsxFeedback } from "../useWorkbookXlsxActions";

const MAX_LOCATIONS_PER_ISSUE = 5;

type GroupedXlsxIssue = {
  code: string;
  severity: XlsxCompatibilitySeverity;
  count: number;
  shownLocations: readonly string[];
  hiddenLocationCount: number;
};

const props = defineProps<{
  busy: boolean;
  confirmation?: XlsxConfirmation;
  feedback?: XlsxFeedback;
  report?: XlsxCompatibilityReport;
}>();
const emit = defineEmits<{ confirm: []; cancel: []; dismiss: [] }>();
const { t } = useAppI18n();
const issueLabels: Readonly<Record<string, MessageKey>> = {
  "archive-invalid": "xlsx.report.issues.archiveInvalid",
  "archive-limit": "xlsx.report.issues.archiveLimit",
  "archive-encrypted": "xlsx.report.issues.archiveEncrypted",
  "archive-unsupported-compression": "xlsx.report.issues.archiveCompression",
  "archive-unsafe-path": "xlsx.report.issues.archivePath",
  "macro-content": "xlsx.report.issues.macroContent",
  "drawing-or-media": "xlsx.report.issues.drawingOrMedia",
  "external-content": "xlsx.report.issues.externalContent",
  "chart-cache-normalized": "xlsx.report.issues.chartCacheNormalized",
  "formula-definition-omitted": "xlsx.report.issues.formulaDefinitionOmitted",
  "formula-cache-discarded": "xlsx.report.issues.formulaCacheDiscarded",
  "formula-not-calculated": "xlsx.report.issues.formulaNotCalculated",
  "filter-omitted": "xlsx.report.issues.filterOmitted",
  "filter-row-visibility": "xlsx.report.issues.filterRowVisibility",
  "filter-table-normalized": "xlsx.report.issues.filterTableNormalized",
  "table-totals-numeric-constant": "xlsx.report.issues.numericTableTotals",
  "advanced-filter-criteria-omitted": "xlsx.report.issues.advancedFilterCriteriaOmitted",
  "image-omitted": "xlsx.report.issues.imageOmitted",
  "style-omitted": "xlsx.report.issues.styleOmitted",
  "number-format-omitted": "xlsx.report.issues.numberFormatOmitted",
  "number-format-degraded": "xlsx.report.issues.numberFormatDegraded",
  "dimension-approximated": "xlsx.report.issues.dimensionApproximated",
  "textbox-layout-normalized": "xlsx.report.issues.textboxLayoutNormalized",
  "picture-geometry-approximated": "xlsx.report.issues.pictureGeometryApproximated",
  "date-normalized": "xlsx.report.issues.dateNormalized",
  "cell-value-omitted": "xlsx.report.issues.cellValueOmitted",
  "feature-omitted": "xlsx.report.issues.featureOmitted",
  "worksheet-extension-omitted": "xlsx.report.issues.worksheetExtensionOmitted",
};

const groupedIssues = computed<readonly GroupedXlsxIssue[]>(() => {
  const rawIssues = props.report?.issues ?? [];
  if (rawIssues.length === 0) return [];
  const groups = new Map<
    string,
    {
      code: string;
      severity: XlsxCompatibilitySeverity;
      count: number;
      locations: string[];
      seenLocations: Set<string>;
    }
  >();
  for (const issue of rawIssues) {
    const key = `${issue.severity}:${issue.code}`;
    let group = groups.get(key);
    if (!group) {
      group = {
        code: issue.code,
        severity: issue.severity,
        count: 0,
        locations: [],
        seenLocations: new Set<string>(),
      };
      groups.set(key, group);
    }
    group.count += issue.count;
    for (const location of issue.locations) {
      if (!group.seenLocations.has(location)) {
        group.seenLocations.add(location);
        group.locations.push(location);
      }
    }
  }
  const ordered = [...groups.values()].sort((a, b) =>
    a.severity === b.severity ? 0 : a.severity === "block" ? -1 : 1,
  );
  return ordered.map((group) => {
    const shownLocations = group.locations.slice(0, MAX_LOCATIONS_PER_ISSUE);
    const totalCount = Math.max(group.count, group.locations.length);
    return {
      code: group.code,
      severity: group.severity,
      count: group.count,
      shownLocations,
      hiddenLocationCount: Math.max(0, totalCount - shownLocations.length),
    };
  });
});

const hasWarnings = computed(() =>
  groupedIssues.value.some((issue) => issue.severity === "warning"),
);
const totalOccurrences = computed(() =>
  groupedIssues.value.reduce((sum, issue) => sum + issue.count, 0),
);
const reportSummary = computed(() => {
  if (groupedIssues.value.length === 0) return "";
  const key = "xlsx.report.summary" as MessageKey;
  const text = t(key, {
    categories: groupedIssues.value.length,
    total: totalOccurrences.value,
  });
  return text === "xlsx.report.summary" ? "" : text;
});

function issueLabel(code: string): string {
  const key = Object.hasOwn(issueLabels, code) ? issueLabels[code] : undefined;
  return key ? t(key) : t("xlsx.report.unknownIssue", { code });
}

const dialogContent = computed(() => {
  if (props.confirmation === "import") {
    return {
      kind: "confirmation" as const,
      theme: "warning" as const,
      header: t("xlsx.confirm.importTitle"),
      description: t("xlsx.confirm.importDescription"),
      confirm: t("xlsx.confirm.importConfirm"),
    };
  }
  if (props.confirmation === "export") {
    return {
      kind: "confirmation" as const,
      theme: "warning" as const,
      header: t("xlsx.confirm.exportTitle"),
      description: t("xlsx.confirm.exportDescription"),
      confirm: t("xlsx.confirm.exportConfirm"),
    };
  }
  if (props.feedback?.error) {
    return {
      kind: "error" as const,
      theme: "danger" as const,
      header: t(
        props.feedback.key === "xlsx.feedback.importedUnsaved"
          ? "xlsx.feedback.importedUnsavedTitle"
          : "xlsx.feedback.errorTitle",
      ),
      description:
        props.feedback.key === "xlsx.feedback.blocked" && groupedIssues.value.length
          ? t("xlsx.report.blockedDescription")
          : t(props.feedback.key, { locations: props.feedback.locations ?? "" }),
      confirm: t("xlsx.confirm.close"),
    };
  }
  return undefined;
});

function confirm(): void {
  if (props.busy) return;
  if (dialogContent.value?.kind === "error") emit("dismiss");
  else emit("confirm");
}

function close(): void {
  if (props.busy) return;
  if (dialogContent.value?.kind === "error") emit("dismiss");
  else emit("cancel");
}
</script>

<template>
  <Dialog
    v-if="dialogContent"
    :key="dialogContent.kind"
    :visible="true"
    attach="body"
    :header="dialogContent.header"
    :footer="dialogContent.kind !== 'error'"
    :confirm-btn="dialogContent.confirm"
    :cancel-btn="
      dialogContent.kind === 'error'
        ? null
        : { content: t('xlsx.confirm.cancel'), variant: 'base', disabled: busy }
    "
    :confirm-loading="busy"
    :close-btn="dialogContent.kind === 'error' && !busy"
    :close-on-esc-keydown="!busy"
    :close-on-overlay-click="false"
    :confirm-on-enter="false"
    :width="
      groupedIssues.length ? 'min(600px, calc(100vw - 32px))' : 'min(440px, calc(100vw - 32px))'
    "
    placement="center"
    :theme="dialogContent.theme"
    @confirm="confirm"
    @close="close"
  >
    <p
      class="xlsx-file-feedback__dialog-description"
      :data-xlsx-error="dialogContent.kind === 'error' ? '' : undefined"
    >
      {{ dialogContent.description }}
    </p>
    <Alert
      v-if="confirmation === 'import' && hasWarnings"
      class="xlsx-file-feedback__warning"
      theme="warning"
      :message="t('xlsx.report.importWarning')"
    />
    <section
      v-if="groupedIssues.length"
      class="xlsx-file-feedback__report"
      data-xlsx-report
      :data-xlsx-confirmation-report="dialogContent.kind === 'confirmation' ? '' : undefined"
      :data-xlsx-error-report="dialogContent.kind === 'error' ? '' : undefined"
      :aria-label="t('xlsx.report.title')"
    >
      <div class="xlsx-file-feedback__report-header">
        <h3>{{ t("xlsx.report.title") }}</h3>
        <span v-if="reportSummary" class="xlsx-file-feedback__report-summary">
          {{ reportSummary }}
        </span>
      </div>
      <ul class="xlsx-file-feedback__issues">
        <li
          v-for="issue in groupedIssues"
          :key="`${issue.severity}:${issue.code}`"
          class="xlsx-file-feedback__issue"
          data-xlsx-issue
        >
          <div class="xlsx-file-feedback__issue-heading">
            <strong class="xlsx-file-feedback__issue-title">{{ issueLabel(issue.code) }}</strong>
            <Tag
              size="small"
              variant="light"
              :theme="issue.severity === 'block' ? 'danger' : 'warning'"
            >
              {{ t(issue.severity === "block" ? "xlsx.report.block" : "xlsx.report.warning") }}
            </Tag>
          </div>
          <p class="xlsx-file-feedback__issue-count">
            {{ t("xlsx.report.count", { count: issue.count }) }}
          </p>
          <template v-if="issue.shownLocations.length">
            <ul class="xlsx-file-feedback__locations">
              <li v-for="(location, locationIndex) in issue.shownLocations" :key="locationIndex">
                {{ location }}
              </li>
            </ul>
            <p v-if="issue.hiddenLocationCount > 0" class="xlsx-file-feedback__more-locations">
              {{ t("xlsx.report.moreLocations", { count: issue.hiddenLocationCount }) }}
            </p>
          </template>
          <p v-else class="xlsx-file-feedback__location-unknown">
            {{ t("xlsx.report.locationUnknown") }}
          </p>
        </li>
      </ul>
    </section>
  </Dialog>
</template>

<style scoped lang="scss">
@use "../../../shared/option-list/option-list";

.xlsx-file-feedback {
  &__dialog-description {
    margin: 0;
    color: var(--sheetcraft-text-primary);
    font-size: var(--sheetcraft-font-size-body-medium);
    line-height: var(--sheetcraft-line-height-body-medium);
  }

  &__warning {
    margin-top: 12px;
  }

  &__report {
    margin-top: 16px;
    padding-top: 12px;
    border-top: 1px solid var(--sheetcraft-border-divider);
  }

  &__report-header {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 4px 12px;
    margin-bottom: 10px;

    h3 {
      margin: 0;
      color: var(--sheetcraft-text-primary);
      font-size: var(--sheetcraft-font-size-title-small);
      line-height: var(--sheetcraft-line-height-title-small);
      font-weight: var(--sheetcraft-font-weight-semibold);
    }
  }

  &__report-summary {
    color: var(--sheetcraft-text-secondary);
    font-size: var(--sheetcraft-font-size-body-small);
    line-height: var(--sheetcraft-line-height-body-small);
  }

  &__issues {
    @include option-list.scrollbar;
    display: grid;
    gap: 8px;
    max-height: min(44vh, 360px);
    overflow: auto;
    overflow-wrap: anywhere;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  &__issue {
    display: grid;
    gap: 6px;
    padding: 10px 12px;
    border: 1px solid var(--sheetcraft-border-divider);
    border-radius: var(--sheetcraft-radius-dialog-card);
    background: var(--sheetcraft-surface-dialog-card);
  }

  &__issue-heading {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 6px 12px;
  }

  &__issue-title {
    color: var(--sheetcraft-text-primary);
    font-size: var(--sheetcraft-font-size-body-medium);
    line-height: var(--sheetcraft-line-height-body-medium);
    font-weight: var(--sheetcraft-font-weight-semibold);
  }

  &__issue-count,
  &__more-locations,
  &__location-unknown {
    margin: 0;
    color: var(--sheetcraft-text-secondary);
    font-size: var(--sheetcraft-font-size-body-small);
    line-height: var(--sheetcraft-line-height-body-small);
  }

  &__locations {
    display: grid;
    gap: 2px;
    margin: 0;
    padding-top: 6px;
    padding-left: 18px;
    border-top: 1px solid var(--sheetcraft-border-divider);
    color: var(--sheetcraft-text-primary);
    font-size: var(--sheetcraft-font-size-body-small);
    line-height: var(--sheetcraft-line-height-body-small);
  }
}
</style>
