<script setup lang="ts">
import { computed, reactive, ref, useId, watch } from "vue";
import {
  BringToFront,
  Camera,
  ChartNoAxesColumn,
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  Filter,
  Group,
  Image as ImageIcon,
  MoveDown,
  MoveUp,
  Paperclip,
  SendToBack,
  Shapes,
  Sigma,
  SlidersHorizontal,
  Type,
  X,
} from "lucide-vue-next";
import { Button as TButton } from "tdesign-vue-next/es/button";
import { Checkbox as TCheckbox } from "tdesign-vue-next/es/checkbox";
import { Input as TInput } from "tdesign-vue-next/es/input";
import { vNativeControl } from "../tdesign/native-control";
import type {
  SheetObjectOrderAction,
  SheetObjectSelectionLabels,
  SheetObjectSelectionRow,
} from "./selection-pane-model";

const props = withDefaults(
  defineProps<{
    rows: readonly SheetObjectSelectionRow[];
    ownerKey: string;
    draftOwnerKey?: string;
    disabled: boolean;
    labels: SheetObjectSelectionLabels;
    selectHandler: (path: readonly string[], additive: boolean) => boolean;
    renameHandler: (path: readonly string[], name: string) => boolean;
    visibilityHandler?: (path: readonly string[], hidden: boolean) => boolean;
    allVisibilityHandler?: (hidden: boolean) => boolean;
    canToggleAllVisibility?: boolean;
    orderHandler?: (action: SheetObjectOrderAction) => boolean;
    selectAllHandler?: () => boolean;
    canSelectAll?: boolean;
    closeHandler: () => boolean;
    showCheckboxes?: boolean;
    shapeDomHooks?: boolean;
    inputNameLabel?: string;
    paneClass?: string;
  }>(),
  {
    showCheckboxes: false,
    shapeDomHooks: false,
  },
);

const paneId = `object-selection-${useId()}`;
const ownerEpoch = ref(0);
const failure = ref("");
const drafts = reactive(new Map<string, NameDraft>());
const collapsedGroups = reactive(new Set<string>());
const rowRevisions = new Map<string, number>();
const rowSources = new Map<string, string>();
let draftOwner = props.draftOwnerKey ?? props.ownerKey;

type NameDraft = {
  value: string;
  dirty: boolean;
  error: string;
  skipBlur: boolean;
};

function pathKey(path: readonly string[]): string {
  return JSON.stringify(path);
}

function rowSource(row: SheetObjectSelectionRow): string {
  return JSON.stringify([
    row.name,
    row.kind,
    row.canEdit,
    row.sourceKey,
    row.visible,
    row.hiddenByAncestor,
    row.canToggleVisibility,
  ]);
}

const hasSelection = computed(() => props.rows.some((row) => row.selected));
const orderDisabled = computed(
  () =>
    props.disabled || !hasSelection.value || props.rows.some((row) => row.selected && !row.canEdit),
);
const showAllVisibilityActions = computed(() => props.allVisibilityHandler || props.shapeDomHooks);
const allVisibilityDisabled = computed(
  () => props.disabled || !props.canToggleAllVisibility || !props.allVisibilityHandler,
);

watch(
  () => [
    props.ownerKey,
    props.draftOwnerKey,
    props.selectHandler,
    props.renameHandler,
    props.visibilityHandler,
    props.allVisibilityHandler,
    props.canToggleAllVisibility,
    props.orderHandler,
    props.selectAllHandler,
    props.closeHandler,
    props.disabled,
  ],
  () => {
    ownerEpoch.value++;
    const nextDraftOwner = props.draftOwnerKey ?? props.ownerKey;
    if (nextDraftOwner !== draftOwner || props.draftOwnerKey === undefined) drafts.clear();
    draftOwner = nextDraftOwner;
    failure.value = "";
  },
  { flush: "sync" },
);

watch(
  () => props.rows.map((row) => [pathKey(row.path), rowSource(row)]),
  () => {
    const currentKeys = new Set<string>();
    for (const row of props.rows) {
      const key = pathKey(row.path);
      const source = rowSource(row);
      currentKeys.add(key);
      if (source !== rowSources.get(key)) {
        rowRevisions.set(key, (rowRevisions.get(key) ?? 0) + 1);
        rowSources.set(key, source);
        drafts.delete(key);
      }
    }
    for (const key of rowSources.keys()) {
      if (currentKeys.has(key)) continue;
      rowSources.delete(key);
      rowRevisions.set(key, (rowRevisions.get(key) ?? 0) + 1);
      drafts.delete(key);
    }
  },
  { immediate: true, flush: "sync" },
);

function accepted(handler: () => boolean): boolean {
  try {
    return handler() === true;
  } catch {
    return false;
  }
}

const paneActions = computed(() => {
  const key = props.ownerKey;
  const epoch = ownerEpoch.value;
  const order = props.orderHandler;
  const close = props.closeHandler;
  const allVisibility = props.allVisibilityHandler;
  const selectAll = props.selectAllHandler;
  const selection = JSON.stringify(props.rows.filter((row) => row.selected).map((row) => row.path));
  function current(): boolean {
    return key === props.ownerKey && epoch === ownerEpoch.value;
  }
  function submit(action: SheetObjectOrderAction) {
    if (
      !current() ||
      !order ||
      order !== props.orderHandler ||
      orderDisabled.value ||
      selection !== JSON.stringify(props.rows.filter((row) => row.selected).map((row) => row.path))
    ) {
      return;
    }
    const success = accepted(() => order(action));
    if (current()) failure.value = success ? "" : props.labels.rejected;
  }
  return {
    allVisibility: (hidden: boolean) => {
      if (
        !current() ||
        props.disabled ||
        !props.canToggleAllVisibility ||
        !allVisibility ||
        allVisibility !== props.allVisibilityHandler
      ) {
        return;
      }
      const success = accepted(() => allVisibility(hidden));
      if (current()) failure.value = success ? "" : props.labels.visibilityRejected;
    },
    selectAll: () => {
      if (
        !current() ||
        props.disabled ||
        !props.canSelectAll ||
        !selectAll ||
        selectAll !== props.selectAllHandler
      ) {
        return;
      }
      const success = accepted(selectAll);
      if (current()) failure.value = success ? "" : props.labels.selectRejected;
    },
    front: () => submit("bring-front"),
    forward: () => submit("bring-forward"),
    backward: () => submit("send-backward"),
    back: () => submit("send-back"),
    close: () => {
      if (!current() || close !== props.closeHandler) return;
      const success = accepted(close);
      if (current()) failure.value = success ? "" : props.labels.rejected;
    },
  };
});

function hasDescendants(index: number): boolean {
  const current = props.rows[index];
  const next = props.rows[index + 1];
  return Boolean(current && next && next.depth > current.depth);
}

function isHiddenByCollapsedAncestor(path: readonly string[]): boolean {
  for (let i = 1; i < path.length; i++) {
    if (collapsedGroups.has(pathKey(path.slice(0, i)))) return true;
  }
  return false;
}

function toggleGroupExpanded(key: string): void {
  if (collapsedGroups.has(key)) collapsedGroups.delete(key);
  else collapsedGroups.add(key);
}

const renderedRows = computed(() => {
  const ownerKey = props.ownerKey;
  const epoch = ownerEpoch.value;
  const select = props.selectHandler;
  const rename = props.renameHandler;
  const visibility = props.visibilityHandler;
  const visibleEntries: Array<{
    source: SheetObjectSelectionRow;
    index: number;
    hasChildren: boolean;
  }> = [];

  props.rows.forEach((source, index) => {
    if (isHiddenByCollapsedAncestor(source.path)) return;
    visibleEntries.push({ source, index, hasChildren: hasDescendants(index) });
  });

  return visibleEntries.map(({ source, index, hasChildren }) => {
    const path = [...source.path];
    const key = pathKey(path);
    const revision = rowRevisions.get(key);
    const capturedSource = rowSource(source);
    function current(): boolean {
      const row = props.rows.find((entry) => pathKey(entry.path) === key);
      return (
        ownerKey === props.ownerKey &&
        epoch === ownerEpoch.value &&
        revision === rowRevisions.get(key) &&
        !!row &&
        rowSource(row) === capturedSource
      );
    }
    function editable(): boolean {
      return current() && !props.disabled && source.canEdit && rename === props.renameHandler;
    }
    function draft(): NameDraft {
      let value = drafts.get(key);
      if (!value) {
        value = { value: source.name, dirty: false, error: "", skipBlur: false };
        drafts.set(key, value);
      }
      return value;
    }
    function commit(): void {
      if (!editable()) return;
      const value = drafts.get(key);
      if (!value?.dirty) return;
      if (!value.value.trim()) {
        value.error = props.labels.nameRequired;
        return;
      }
      const submitted = value.value;
      const success = accepted(() => rename([...path], submitted));
      if (!current() || rename !== props.renameHandler || drafts.get(key) !== value) return;
      value.error = success ? "" : props.labels.renameRejected;
      if (success) value.dirty = false;
    }
    return {
      key,
      path,
      name: source.name,
      kind: source.kind,
      depth: Math.max(0, Number.isFinite(source.depth) ? Math.floor(source.depth) : 0),
      selected: source.selected,
      canEdit: source.canEdit,
      hasChildren,
      collapsed: collapsedGroups.has(key),
      visible: source.visible !== false,
      hiddenByAncestor: source.hiddenByAncestor === true,
      canToggleVisibility: !!visibility && source.canToggleVisibility === true,
      toggleExpanded: (event?: Event) => {
        event?.stopPropagation?.();
        toggleGroupExpanded(key);
      },
      toggleVisibility: (event?: Event) => {
        event?.stopPropagation?.();
        if (
          !current() ||
          props.disabled ||
          !source.canToggleVisibility ||
          !visibility ||
          visibility !== props.visibilityHandler
        ) {
          return;
        }
        const success = accepted(() => visibility([...path], source.visible !== false));
        if (current()) failure.value = success ? "" : props.labels.visibilityRejected;
      },
      value: drafts.get(key)?.value ?? source.name,
      error: drafts.get(key)?.error ?? "",
      errorId: `${paneId}-name-${index}`,
      select: (event?: MouseEvent | KeyboardEvent | boolean) => {
        if (!current() || props.disabled || select !== props.selectHandler) return;
        const additive =
          typeof event === "boolean"
            ? true
            : Boolean(event && (event.ctrlKey || event.metaKey || event.shiftKey));
        const success = accepted(() => select([...path], additive));
        if (current()) failure.value = success ? "" : props.labels.selectRejected;
      },
      edit: (value: unknown) => {
        if (!editable() || typeof value !== "string") return;
        const state = draft();
        state.value = value;
        state.dirty = value !== source.name;
        state.error = "";
        state.skipBlur = false;
      },
      enter: () => {
        if (!editable()) return;
        draft().skipBlur = true;
        commit();
      },
      blur: () => {
        if (!editable()) return;
        const value = drafts.get(key);
        if (value?.skipBlur) {
          value.skipBlur = false;
          return;
        }
        commit();
      },
      keydown: (_value: unknown, context: { e: KeyboardEvent }) => {
        if (context.e.key !== "Escape" || !current()) return;
        context.e.preventDefault();
        context.e.stopPropagation();
        drafts.delete(key);
      },
    };
  });
});
</script>

<template>
  <aside
    class="sheet-object-selection-pane"
    :class="paneClass"
    :data-shape-selection-pane="shapeDomHooks ? '' : undefined"
    :data-shape-controls-owner="shapeDomHooks ? ownerKey : undefined"
    :aria-label="labels.selectionPane"
  >
    <header class="sheet-object-selection-pane__header">
      <strong>{{ labels.selectionPane }}</strong>
      <TButton
        variant="text"
        shape="square"
        size="small"
        :aria-label="labels.close"
        :data-shape-pane-close="shapeDomHooks ? '' : undefined"
        @click="paneActions.close"
      >
        <template #icon><X class="sheetcraft-action-icon" aria-hidden="true" /></template>
      </TButton>
    </header>
    <div class="sheet-object-selection-pane__toolbar">
      <div
        v-if="orderHandler"
        class="sheet-object-selection-pane__order"
        role="group"
        :aria-label="labels.order"
      >
        <TButton
          variant="text"
          shape="square"
          size="small"
          :disabled="orderDisabled"
          :aria-label="labels.bringForward"
          :title="labels.bringForward"
          :data-shape-pane-order="shapeDomHooks ? 'bring-forward' : undefined"
          @click="paneActions.forward"
          ><MoveUp :size="15"
        /></TButton>
        <TButton
          variant="text"
          shape="square"
          size="small"
          :disabled="orderDisabled"
          :aria-label="labels.sendBackward"
          :title="labels.sendBackward"
          :data-shape-pane-order="shapeDomHooks ? 'send-backward' : undefined"
          @click="paneActions.backward"
          ><MoveDown :size="15"
        /></TButton>
        <TButton
          variant="text"
          shape="square"
          size="small"
          :disabled="orderDisabled"
          :aria-label="labels.bringFront"
          :title="labels.bringFront"
          :data-shape-pane-order="shapeDomHooks ? 'bring-front' : undefined"
          @click="paneActions.front"
          ><BringToFront :size="15"
        /></TButton>
        <TButton
          variant="text"
          shape="square"
          size="small"
          :disabled="orderDisabled"
          :aria-label="labels.sendBack"
          :title="labels.sendBack"
          :data-shape-pane-order="shapeDomHooks ? 'send-back' : undefined"
          @click="paneActions.back"
          ><SendToBack :size="15"
        /></TButton>
      </div>
      <div
        v-if="showAllVisibilityActions || selectAllHandler"
        class="sheet-object-selection-pane__visibility"
        role="group"
        :aria-label="labels.selectionPane"
      >
        <TButton
          v-if="selectAllHandler && labels.selectAll"
          variant="text"
          size="small"
          :disabled="disabled || !canSelectAll"
          @click="paneActions.selectAll"
          >{{ labels.selectAll }}</TButton
        >
        <template v-if="showAllVisibilityActions">
          <TButton
            variant="text"
            size="small"
            :disabled="allVisibilityDisabled"
            :data-shape-pane-show-all="shapeDomHooks ? '' : undefined"
            @click="paneActions.allVisibility(false)"
            >{{ labels.showAll }}</TButton
          >
          <TButton
            variant="text"
            size="small"
            :disabled="allVisibilityDisabled"
            :data-shape-pane-hide-all="shapeDomHooks ? '' : undefined"
            @click="paneActions.allVisibility(true)"
            >{{ labels.hideAll }}</TButton
          >
        </template>
      </div>
    </div>
    <p v-if="labels.selectionHint" class="sheet-object-selection-pane__hint">
      {{ labels.selectionHint }}
    </p>
    <p
      v-if="failure"
      class="sheet-object-selection-pane__failure"
      role="status"
      aria-live="polite"
      :data-shape-pane-failure="shapeDomHooks ? '' : undefined"
    >
      {{ failure }}
    </p>
    <p v-if="!rows.length" class="sheet-object-selection-pane__empty">{{ labels.empty }}</p>
    <ul v-else class="sheet-object-selection-pane__list" :aria-label="labels.selectionPane">
      <li
        v-for="row in renderedRows"
        :key="row.key"
        class="sheet-object-selection-pane__row"
        :class="{ 'is-selected': row.selected, 'is-hidden': !row.visible || row.hiddenByAncestor }"
        :style="
          shapeDomHooks ? { '--shape-row-depth': row.depth } : { '--object-row-depth': row.depth }
        "
        :data-shape-pane-path="shapeDomHooks ? row.key : undefined"
      >
        <div
          class="sheet-object-selection-pane__row-controls"
          :class="{ 'has-expander': row.hasChildren }"
          @click="row.select($event)"
        >
          <TButton
            v-if="row.hasChildren"
            variant="text"
            shape="square"
            size="small"
            class="sheet-object-selection-pane__expander"
            :aria-expanded="!row.collapsed"
            :aria-label="
              row.collapsed
                ? (labels.expandGroup ?? labels.select)
                : (labels.collapseGroup ?? labels.select)
            "
            @click="row.toggleExpanded($event)"
          >
            <ChevronRight v-if="row.collapsed" :size="14" /><ChevronDown v-else :size="14" />
          </TButton>
          <TCheckbox
            v-if="showCheckboxes"
            :disabled="disabled || !row.canEdit"
            :model-value="row.selected"
            :aria-label="row.name"
            @change="row.select(true)"
          />
          <TButton
            v-else
            variant="text"
            shape="square"
            size="small"
            class="sheet-object-selection-pane__kind"
            :disabled="disabled"
            :aria-label="`${labels.select} ${row.name}`"
            :aria-pressed="row.selected"
            :title="labels.kinds[row.kind]"
            :data-shape-pane-select="shapeDomHooks ? '' : undefined"
            @click.stop="row.select($event)"
          >
            <Group v-if="row.kind === 'shapeGroup' || row.kind === 'pictureGroup'" :size="15" />
            <ImageIcon v-else-if="row.kind === 'picture'" :size="15" />
            <ChartNoAxesColumn v-else-if="row.kind === 'chart'" :size="15" />
            <Filter v-else-if="row.kind === 'slicer'" :size="15" />
            <SlidersHorizontal v-else-if="row.kind === 'control'" :size="15" />
            <Camera v-else-if="row.kind === 'camera'" :size="15" />
            <Paperclip v-else-if="row.kind === 'attachment'" :size="15" />
            <Type v-else-if="row.kind === 'textBox'" :size="15" />
            <Sigma v-else-if="row.kind === 'equation'" :size="15" />
            <Shapes v-else :size="15" />
          </TButton>
          <TInput
            class="sheetcraft-input--ghost-editable"
            v-native-control="{
              attributes: {
                'aria-label': inputNameLabel ?? `${labels.name}: ${row.name}`,
                'aria-invalid': row.error ? 'true' : undefined,
                'aria-describedby': row.error ? row.errorId : undefined,
              },
            }"
            :model-value="row.value"
            :disabled="disabled || !row.canEdit"
            :aria-label="inputNameLabel ?? `${labels.name}: ${row.name}`"
            :aria-invalid="!!row.error"
            :aria-describedby="row.error ? row.errorId : undefined"
            :status="row.error ? 'error' : 'default'"
            :title="row.name"
            size="small"
            :data-shape-pane-name="shapeDomHooks ? '' : undefined"
            @click.stop
            @change="row.edit"
            @enter="row.enter"
            @blur="row.blur"
            @keydown="row.keydown"
          />
          <TButton
            variant="text"
            shape="square"
            size="small"
            class="sheet-object-selection-pane__eye"
            :disabled="disabled || !row.canToggleVisibility"
            :aria-label="
              shapeDomHooks
                ? `${row.visible ? labels.hide : labels.show}: ${row.name}`
                : row.visible
                  ? labels.hide
                  : labels.show
            "
            :aria-pressed="row.visible"
            :title="
              row.hiddenByAncestor
                ? labels.inheritedHidden
                : row.visible
                  ? labels.hide
                  : labels.show
            "
            :data-shape-pane-visibility="shapeDomHooks ? '' : undefined"
            @click="row.toggleVisibility($event)"
          >
            <Eye v-if="row.visible" :size="15" /><EyeOff v-else :size="15" />
          </TButton>
        </div>
        <p
          v-if="row.error"
          :id="row.errorId"
          class="sheet-object-selection-pane__failure sheet-object-selection-pane__row-error"
          role="status"
          aria-live="polite"
        >
          {{ row.error }}
        </p>
      </li>
    </ul>
  </aside>
</template>

<style scoped lang="scss">
@use "../format-pane/side-pane" as sidePane;

.sheet-object-selection-pane {
  @include sidePane.shell(300px);
  @include sidePane.mobile-width;
  padding: var(--sheetcraft-space-5);

  &__header {
    @include sidePane.header(0);
    strong {
      min-width: 0;
      font-size: var(--sheetcraft-font-size-title-small);
      line-height: var(--sheetcraft-line-height-title-small);
      font-weight: var(--sheetcraft-font-weight-semibold);
    }
  }
  &__toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--sheetcraft-space-2);
    margin-top: var(--sheetcraft-space-3);
    padding-bottom: var(--sheetcraft-space-3);
    border-bottom: 1px solid var(--sheetcraft-border-subtle);
  }
  &__order,
  &__visibility {
    display: flex;
    align-items: center;
    gap: var(--sheetcraft-space-1);
  }
  &__hint,
  &__empty,
  &__failure {
    margin: var(--sheetcraft-space-3) 0 0;
    font-size: var(--sheetcraft-font-size-body-small);
    line-height: var(--sheetcraft-line-height-body-small);
    overflow-wrap: anywhere;
  }
  &__hint,
  &__empty {
    color: var(--sheetcraft-text-secondary);
  }
  &__failure {
    color: var(--sheetcraft-status-error);
  }
  &__list {
    display: grid;
    align-content: start;
    gap: var(--sheetcraft-space-1);
    min-height: 0;
    overflow: auto;
    overscroll-behavior: contain;
    list-style: none;
    padding: 0;
    margin: var(--sheetcraft-space-3) 0 0;
  }
  &__row {
    padding: var(--sheetcraft-space-1) var(--sheetcraft-space-2);
    border-radius: var(--sheetcraft-radius-floating-item);
    transition: background-color 0.12s ease;

    &:hover:not(.is-selected) {
      background: var(--sheetcraft-surface-hover);
    }
    &.is-selected {
      background: var(--sheetcraft-action-primary-subtle);
    }
    &.is-hidden {
      .sheet-object-selection-pane__kind,
      .sheetcraft-input--ghost-editable {
        opacity: 0.55;
      }
    }
  }
  &__row-controls {
    display: grid;
    grid-template-columns: 24px minmax(0, 1fr) 24px;
    align-items: center;
    gap: var(--sheetcraft-space-2);
    padding-left: min(calc(var(--object-row-depth, var(--shape-row-depth, 0)) * 14px), 84px);
    min-width: 0;

    &.has-expander {
      grid-template-columns: 20px 24px minmax(0, 1fr) 24px;
    }
  }
  &__expander,
  &__kind,
  &__eye {
    color: var(--sheetcraft-text-secondary);
  }
  &__row.is-selected &__kind {
    color: var(--sheetcraft-action-primary);
  }
  &__row-error {
    margin-left: 28px;
  }
}
</style>
