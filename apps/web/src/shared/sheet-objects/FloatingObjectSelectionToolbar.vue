<script setup lang="ts">
import { computed, onBeforeUnmount, ref, useId, watch } from "vue";
import {
  AlignHorizontalJustifyStart,
  AlignHorizontalJustifyCenter,
  AlignHorizontalJustifyEnd,
  AlignVerticalJustifyStart,
  AlignVerticalJustifyCenter,
  AlignVerticalJustifyEnd,
  AlignHorizontalDistributeCenter,
  AlignVerticalDistributeCenter,
  Crosshair,
  Group,
  ChevronDown,
  Equal,
  MoveHorizontal,
  MoveVertical,
} from "lucide-vue-next";
import FloatingPanelSurface from "../floating/FloatingPanelSurface.vue";
import { useFloatingPanel, type FloatingReference } from "../floating/useFloatingPanel";
import { useRovingButtonGroup } from "../focus/useRovingButtonGroup";
import { useMenu } from "../menu/useMenu";
import MenuSurface from "../menu/MenuSurface.vue";
import MenuRadioItem from "../menu/MenuRadioItem.vue";
import { useAppI18n } from "../i18n";

export type ObjectAlignment =
  | "left"
  | "center"
  | "right"
  | "top"
  | "middle"
  | "bottom"
  | "both"
  | "horizontal"
  | "vertical";

export type ObjectEqualDimensionsAction = "equal-height" | "equal-width" | "equal-size";
export type ObjectAlignmentReference = "selection" | "last-selected";
type ToolbarAction = ObjectAlignment | ObjectEqualDimensionsAction | "reference" | "group";

const props = defineProps<{
  anchor: FloatingReference;
  selectionKey: string;
  count: number;
  disabled: boolean;
  canGroup?: boolean;
  alignmentReference?: ObjectAlignmentReference;
  label: string;
  failure?: string;
  attrKind: "picture" | "shape";
}>();

const emit = defineEmits<{
  align: [action: ObjectAlignment, reference: ObjectAlignmentReference, selectionKey: string];
  group: [selectionKey: string];
  equalize: [action: ObjectEqualDimensionsAction, selectionKey: string];
  dismiss: [selectionKey: string];
  reference: [reference: ObjectAlignmentReference, selectionKey: string];
}>();

const { t } = useAppI18n();
const surfaceRef = ref<InstanceType<typeof FloatingPanelSurface> | null>(null);
const toolbarRef = computed(() => surfaceRef.value?.rootElement ?? null);
const actionsRef = ref<HTMLElement | null>(null);
const triggerRef = ref<HTMLButtonElement | null>(null);
const menuSurfaceRef = ref<InstanceType<typeof MenuSurface> | null>(null);
const menuId = `${props.attrKind}-selection-reference-${useId()}`;
const failureId = `${props.attrKind}-selection-failure-${useId()}`;
const localReference = ref<ObjectAlignmentReference>("selection");
const reference = computed(() => props.alignmentReference ?? localReference.value);
const menuSession = ref({ selectionKey: props.selectionKey, generation: 0 });
let generation = 0;

const roving = useRovingButtonGroup(actionsRef);

const { floatingStyles } = useFloatingPanel(
  computed(() => props.anchor),
  toolbarRef,
  computed(() => true),
  { placement: "top-end", offset: 32 },
);

const {
  open,
  floatingStyles: menuStyles,
  dismiss,
  toggleMenu,
  onTriggerKeydown,
} = useMenu({
  triggerRef,
  menuSurfaceRef,
  disabled: computed(() => props.disabled),
  defaultFocus: "selected",
  onOpen() {
    menuSession.value = { selectionKey: props.selectionKey, generation: ++generation };
  },
  onDismiss() {
    generation++;
  },
});

const ACTION_ORDER: readonly ToolbarAction[] = [
  "reference",
  "left",
  "center",
  "right",
  "top",
  "middle",
  "bottom",
  "both",
  "horizontal",
  "vertical",
  "equal-height",
  "equal-width",
  "equal-size",
  "group",
];

function enabled(action: ToolbarAction): boolean {
  if (props.disabled) return false;
  if (action === "horizontal" || action === "vertical") return props.count >= 3;
  if (action === "group") return props.canGroup === true && props.count >= 2;
  if (action.startsWith("equal-")) return props.count >= 2;
  return true;
}

function buttonIndex(action: ToolbarAction): number {
  return ACTION_ORDER.indexOf(action);
}

const activeActionIndex = ref(0);

function tabIndex(action: ToolbarAction): number {
  if (!enabled(action)) return -1;
  return activeActionIndex.value === buttonIndex(action) ? 0 : -1;
}

function onFocusAction(action: ToolbarAction): void {
  const index = buttonIndex(action);
  activeActionIndex.value = index;
  roving.onFocusItem(index);
}

watch(
  () => [props.disabled, props.count, props.canGroup] as const,
  () => {
    const currentAction = ACTION_ORDER[activeActionIndex.value];
    if (!currentAction || !enabled(currentAction)) {
      activeActionIndex.value = 0;
    }
  },
);

function align(action: ObjectAlignment, selectionKey: string): void {
  if (selectionKey !== props.selectionKey || !enabled(action)) return;
  emit("align", action, reference.value, selectionKey);
}

function group(selectionKey: string): void {
  if (selectionKey !== props.selectionKey || !enabled("group")) return;
  emit("group", selectionKey);
}

function chooseReference(
  next: ObjectAlignmentReference,
  session: { selectionKey: string; generation: number },
): void {
  if (
    props.disabled ||
    !open.value ||
    session.selectionKey !== props.selectionKey ||
    session.generation !== generation
  ) {
    return;
  }
  localReference.value = next;
  emit("reference", next, session.selectionKey);
  dismiss("programmatic", true);
}

const referenceActions = computed(() => {
  const session = menuSession.value;
  return {
    selection: () => chooseReference("selection", session),
    lastSelected: () => chooseReference("last-selected", session),
  };
});

function onKeydown(event: KeyboardEvent, selectionKey: string): void {
  if (selectionKey !== props.selectionKey || event.defaultPrevented) return;
  if (event.key === "Escape") {
    event.preventDefault();
    if (open.value) dismiss("escape", true);
    else emit("dismiss", selectionKey);
    return;
  }
  roving.onGroupKeydown(event);
}

function actionAttr(action: ToolbarAction) {
  return props.attrKind === "picture"
    ? { "data-picture-selection-action": action }
    : { "data-shape-selection-action": action };
}

function referenceAttr(value: ObjectAlignmentReference) {
  return props.attrKind === "picture"
    ? { "data-picture-selection-reference": value }
    : { "data-shape-selection-reference": value };
}

// Each rendered callback keeps its selection owner, including delayed events.
const toolbarActions = computed(() => {
  const selectionKey = props.selectionKey;
  return {
    reference: (event: MouseEvent) => {
      if (selectionKey === props.selectionKey && enabled("reference")) toggleMenu(event);
    },
    triggerKeydown: (event: KeyboardEvent) => {
      if (selectionKey === props.selectionKey && enabled("reference")) onTriggerKeydown(event);
    },
    left: () => align("left", selectionKey),
    center: () => align("center", selectionKey),
    right: () => align("right", selectionKey),
    top: () => align("top", selectionKey),
    middle: () => align("middle", selectionKey),
    bottom: () => align("bottom", selectionKey),
    both: () => align("both", selectionKey),
    horizontal: () => align("horizontal", selectionKey),
    vertical: () => align("vertical", selectionKey),
    group: () => group(selectionKey),
    equalHeight: () => {
      if (selectionKey === props.selectionKey && enabled("equal-height")) {
        emit("equalize", "equal-height", selectionKey);
      }
    },
    equalWidth: () => {
      if (selectionKey === props.selectionKey && enabled("equal-width")) {
        emit("equalize", "equal-width", selectionKey);
      }
    },
    equalSize: () => {
      if (selectionKey === props.selectionKey && enabled("equal-size")) {
        emit("equalize", "equal-size", selectionKey);
      }
    },
    keydown: (event: KeyboardEvent) => onKeydown(event, selectionKey),
  };
});

watch(
  () => [props.selectionKey, props.disabled] as const,
  () => {
    generation++;
    dismiss("programmatic", false);
  },
  { flush: "sync" },
);

onBeforeUnmount(() => generation++);
</script>

<template>
  <Teleport to="body">
    <FloatingPanelSurface
      ref="surfaceRef"
      class="floating-object-selection-toolbar"
      :style="floatingStyles"
      role="toolbar"
      :label="label"
      padding="compact"
      layer="toolbar"
      :aria-describedby="failure ? failureId : undefined"
      :data-picture-selection-toolbar="attrKind === 'picture' ? '' : undefined"
      :data-shape-selection-toolbar="attrKind === 'shape' ? '' : undefined"
      :data-shape-selection-owner="attrKind === 'shape' ? selectionKey : undefined"
      @pointerdown.stop
      @click.stop
      @focusout="roving.onGroupFocusOut"
      @keydown.stop="toolbarActions.keydown"
    >
      <div ref="actionsRef" class="floating-object-selection-toolbar__actions">
        <button
          ref="triggerRef"
          type="button"
          :disabled="disabled"
          :tabindex="tabIndex('reference')"
          :aria-label="t('picture.alignReference')"
          :title="t('picture.alignReference')"
          aria-haspopup="menu"
          :aria-expanded="open"
          :aria-controls="open ? menuId : undefined"
          v-bind="actionAttr('reference')"
          @focus="onFocusAction('reference')"
          @click="toolbarActions.reference"
          @keydown="toolbarActions.triggerKeydown"
        >
          <AlignHorizontalJustifyStart aria-hidden="true" /><ChevronDown
            class="floating-object-selection-toolbar__chevron"
            aria-hidden="true"
          />
        </button>
        <span class="floating-object-selection-toolbar__separator" aria-hidden="true" />
        <button
          type="button"
          :disabled="disabled"
          :tabindex="tabIndex('left')"
          :aria-label="t('picture.alignLeft')"
          :title="t('picture.alignLeft')"
          v-bind="actionAttr('left')"
          @focus="onFocusAction('left')"
          @click="toolbarActions.left"
        >
          <AlignHorizontalJustifyStart aria-hidden="true" />
        </button>
        <button
          type="button"
          :disabled="disabled"
          :tabindex="tabIndex('center')"
          :aria-label="t('picture.alignCenter')"
          :title="t('picture.alignCenter')"
          v-bind="actionAttr('center')"
          @focus="onFocusAction('center')"
          @click="toolbarActions.center"
        >
          <AlignHorizontalJustifyCenter aria-hidden="true" />
        </button>
        <button
          type="button"
          :disabled="disabled"
          :tabindex="tabIndex('right')"
          :aria-label="t('picture.alignRight')"
          :title="t('picture.alignRight')"
          v-bind="actionAttr('right')"
          @focus="onFocusAction('right')"
          @click="toolbarActions.right"
        >
          <AlignHorizontalJustifyEnd aria-hidden="true" />
        </button>
        <button
          type="button"
          :disabled="disabled"
          :tabindex="tabIndex('top')"
          :aria-label="t('picture.alignTop')"
          :title="t('picture.alignTop')"
          v-bind="actionAttr('top')"
          @focus="onFocusAction('top')"
          @click="toolbarActions.top"
        >
          <AlignVerticalJustifyStart aria-hidden="true" />
        </button>
        <button
          type="button"
          :disabled="disabled"
          :tabindex="tabIndex('middle')"
          :aria-label="t('picture.alignMiddle')"
          :title="t('picture.alignMiddle')"
          v-bind="actionAttr('middle')"
          @focus="onFocusAction('middle')"
          @click="toolbarActions.middle"
        >
          <AlignVerticalJustifyCenter aria-hidden="true" />
        </button>
        <button
          type="button"
          :disabled="disabled"
          :tabindex="tabIndex('bottom')"
          :aria-label="t('picture.alignBottom')"
          :title="t('picture.alignBottom')"
          v-bind="actionAttr('bottom')"
          @focus="onFocusAction('bottom')"
          @click="toolbarActions.bottom"
        >
          <AlignVerticalJustifyEnd aria-hidden="true" />
        </button>
        <button
          type="button"
          :disabled="disabled"
          :tabindex="tabIndex('both')"
          :aria-label="t('picture.alignBoth')"
          :title="t('picture.alignBoth')"
          v-bind="actionAttr('both')"
          @focus="onFocusAction('both')"
          @click="toolbarActions.both"
        >
          <Crosshair aria-hidden="true" />
        </button>
        <span class="floating-object-selection-toolbar__separator" aria-hidden="true" />
        <button
          type="button"
          :disabled="disabled || count < 3"
          :tabindex="tabIndex('horizontal')"
          :aria-label="t('picture.distributeHorizontal')"
          :title="t('picture.distributeHorizontal')"
          v-bind="actionAttr('horizontal')"
          @focus="onFocusAction('horizontal')"
          @click="toolbarActions.horizontal"
        >
          <AlignHorizontalDistributeCenter aria-hidden="true" />
        </button>
        <button
          type="button"
          :disabled="disabled || count < 3"
          :tabindex="tabIndex('vertical')"
          :aria-label="t('picture.distributeVertical')"
          :title="t('picture.distributeVertical')"
          v-bind="actionAttr('vertical')"
          @focus="onFocusAction('vertical')"
          @click="toolbarActions.vertical"
        >
          <AlignVerticalDistributeCenter aria-hidden="true" />
        </button>
        <button
          type="button"
          :disabled="!enabled('equal-height')"
          :tabindex="tabIndex('equal-height')"
          :aria-label="t('drawing.equalHeight')"
          :title="t('drawing.equalHeight')"
          v-bind="actionAttr('equal-height')"
          @focus="onFocusAction('equal-height')"
          @click="toolbarActions.equalHeight"
        >
          <MoveVertical aria-hidden="true" />
        </button>
        <button
          type="button"
          :disabled="!enabled('equal-width')"
          :tabindex="tabIndex('equal-width')"
          :aria-label="t('drawing.equalWidth')"
          :title="t('drawing.equalWidth')"
          v-bind="actionAttr('equal-width')"
          @focus="onFocusAction('equal-width')"
          @click="toolbarActions.equalWidth"
        >
          <MoveHorizontal aria-hidden="true" />
        </button>
        <button
          type="button"
          :disabled="!enabled('equal-size')"
          :tabindex="tabIndex('equal-size')"
          :aria-label="t('drawing.equalSize')"
          :title="t('drawing.equalSize')"
          v-bind="actionAttr('equal-size')"
          @focus="onFocusAction('equal-size')"
          @click="toolbarActions.equalSize"
        >
          <Equal aria-hidden="true" />
        </button>
        <span class="floating-object-selection-toolbar__separator" aria-hidden="true" />
        <button
          type="button"
          :disabled="disabled || canGroup !== true || count < 2"
          :tabindex="tabIndex('group')"
          :aria-label="t('picture.group')"
          :title="t('picture.group')"
          v-bind="actionAttr('group')"
          @focus="onFocusAction('group')"
          @click="toolbarActions.group"
        >
          <Group aria-hidden="true" />
        </button>
      </div>
      <p
        v-if="failure"
        :id="failureId"
        class="floating-object-selection-toolbar__failure"
        role="status"
        aria-live="polite"
        data-shape-selection-failure
      >
        {{ failure }}
      </p>
    </FloatingPanelSurface>
    <MenuSurface
      v-if="open"
      :id="menuId"
      ref="menuSurfaceRef"
      :style="menuStyles"
      class="floating-object-selection-toolbar__menu"
      :label="t('picture.alignReference')"
      :data-shape-selection-owner="attrKind === 'shape' ? menuSession.selectionKey : undefined"
      :data-shape-selection-reference-menu="attrKind === 'shape' ? '' : undefined"
      @pointerdown.stop
      @click.stop
    >
      <MenuRadioItem
        :checked="reference === 'selection'"
        :disabled="disabled"
        v-bind="referenceAttr('selection')"
        @select="referenceActions.selection"
        >{{ t("picture.alignToSelection") }}</MenuRadioItem
      >
      <MenuRadioItem
        :checked="reference === 'last-selected'"
        :disabled="disabled"
        v-bind="referenceAttr('last-selected')"
        @select="referenceActions.lastSelected"
        >{{ t("picture.alignToLastSelected") }}</MenuRadioItem
      >
    </MenuSurface>
  </Teleport>
</template>

<style scoped lang="scss">
.floating-object-selection-toolbar {
  width: max-content;

  &__actions {
    display: flex;
    align-items: center;
    gap: 2px;
    min-width: 0;
    overflow-x: auto;
    overscroll-behavior: contain;

    button {
      display: inline-flex;
      flex: 0 0 auto;
      align-items: center;
      justify-content: center;
      width: 28px;
      height: 28px;
      padding: var(--sheetcraft-space-2);
      border: 1px solid transparent;
      border-radius: var(--sheetcraft-radius-small);
      background: transparent;
      color: var(--sheetcraft-text-primary);
      cursor: pointer;

      &:first-child {
        width: 38px;
      }
      &:hover:not(:disabled) {
        background: var(--sheetcraft-surface-hover);
      }
      &:focus-visible {
        outline: 2px solid var(--sheetcraft-action-primary);
        outline-offset: -2px;
      }
      &:disabled {
        color: var(--sheetcraft-text-disabled);
        cursor: default;
      }
      svg {
        width: var(--sheetcraft-action-icon-size);
        height: var(--sheetcraft-action-icon-size);
        flex-shrink: 0;
      }
    }
    button .floating-object-selection-toolbar__chevron {
      width: 10px;
    }
  }

  &__separator {
    width: 1px;
    height: 18px;
    margin: 0 var(--sheetcraft-space-1);
    flex: 0 0 auto;
    background: var(--sheetcraft-border-strong);
  }
  &__failure {
    margin: var(--sheetcraft-space-2) 0 0;
    max-width: 340px;
    color: var(--sheetcraft-status-error);
    font-size: var(--sheetcraft-font-size-body-small);
    line-height: var(--sheetcraft-line-height-body-small);
    overflow-wrap: anywhere;
  }
  &__menu {
    z-index: var(--sheetcraft-layer-sheet-menu);
  }
}
</style>
