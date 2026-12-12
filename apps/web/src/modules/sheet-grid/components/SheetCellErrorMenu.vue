<script setup lang="ts">
import { ChevronDown, CircleAlert } from "lucide-vue-next";
import { computed, ref, useId, watch } from "vue";
import type { CellAddress } from "@sheetcraft/core/workbook";
import { useAppI18n } from "../../../shared/i18n";
import MenuItem from "../../../shared/menu/MenuItem.vue";
import MenuSeparator from "../../../shared/menu/MenuSeparator.vue";
import MenuSurface from "../../../shared/menu/MenuSurface.vue";
import { useMenu } from "../../../shared/menu/useMenu";
import type { SheetRenderFrame } from "../../sheet-rendering/sheet-render-frame";

export type CellErrorQuickAction = {
  id: string;
  label: string;
  requiresWrite?: boolean;
  run: () => void;
};

export type CellErrorDescription = {
  label: string;
  message: string;
  ignoreAllHint: string;
  numberConversion?: boolean;
  quickAction?: CellErrorQuickAction;
};

const props = withDefaults(
  defineProps<{
    frame: SheetRenderFrame;
    activeCell: CellAddress;
    visible: boolean;
    disabled?: boolean;
    readOnly?: boolean;
    description?: CellErrorDescription;
  }>(),
  { disabled: false, readOnly: false },
);
const emit = defineEmits<{
  convertNumber: [];
  convertNumberBatch: [];
  correctSheet: [];
  ignore: [];
  ignoreAll: [];
  editFormulaBar: [];
  options: [];
}>();
const { t } = useAppI18n();
const description = computed<CellErrorDescription>(
  () =>
    props.description ?? {
      label: t("dataTools.duplicates.errorChecks.markerLabel"),
      message: t("dataTools.duplicates.errorChecks.message"),
      ignoreAllHint: t("dataTools.duplicates.errorChecks.ignoreAllHint"),
    },
);
const triggerRef = ref<HTMLButtonElement | null>(null);
const menuSurfaceRef = ref<InstanceType<typeof MenuSurface> | null>(null);
const menuId = `sheet-cell-error-menu-${useId().replaceAll(":", "")}`;
const overlay = computed(() => {
  const rect = props.frame.layout.getCellViewportRect(props.activeCell);
  if (!rect) return { visible: false, style: {} };
  const paneId = props.frame.layout.getPaneForAddress(props.activeCell);
  const pane = props.frame.panes[paneId];
  if (!pane) return { visible: false, style: {} };
  const left = Math.max(0, pane.clip.x, rect.x);
  const right = Math.min(
    props.frame.body.width,
    pane.clip.x + pane.clip.width,
    rect.x + rect.width,
  );
  const top = Math.max(0, pane.clip.y, rect.y);
  const bottom = Math.min(
    props.frame.body.height,
    pane.clip.y + pane.clip.height,
    rect.y + rect.height,
  );
  if (right <= left || bottom <= top) return { visible: false, style: {} };
  const buttonWidth = 38;
  const buttonHeight = 22;
  const maxLeft = props.frame.body.x + Math.max(0, props.frame.body.width - buttonWidth);
  const maxTop = props.frame.body.y + Math.max(0, props.frame.body.height - buttonHeight);
  return {
    visible: true,
    style: {
      left: `${Math.min(maxLeft, Math.max(props.frame.body.x, props.frame.body.x + left - buttonWidth - 4))}px`,
      top: `${Math.min(maxTop, Math.max(props.frame.body.y, props.frame.body.y + top + (bottom - top - buttonHeight) / 2))}px`,
    },
  };
});
const disabled = computed(() => !props.visible || !overlay.value.visible || props.disabled);

const { open, floatingStyles, dismiss, toggleMenu, onTriggerKeydown } = useMenu({
  triggerRef,
  menuSurfaceRef,
  disabled,
  placement: "bottom-start",
  offset: 4,
  defaultFocus: "first",
  pointerFocus: "menu",
});

function select(
  action:
    | "convertNumber"
    | "convertNumberBatch"
    | "correctSheet"
    | "ignore"
    | "ignoreAll"
    | "editFormulaBar"
    | "options",
): void {
  dismiss("programmatic", false);
  if (action === "convertNumber") emit("convertNumber");
  else if (action === "convertNumberBatch") emit("convertNumberBatch");
  else if (action === "correctSheet") emit("correctSheet");
  else if (action === "ignore") emit("ignore");
  else if (action === "ignoreAll") emit("ignoreAll");
  else if (action === "editFormulaBar") emit("editFormulaBar");
  else emit("options");
}

function runQuickAction(): void {
  const action = description.value.quickAction;
  dismiss("programmatic", false);
  action?.run();
}

watch(
  () => [props.visible, props.activeCell.row, props.activeCell.column, overlay.value.visible],
  () => dismiss("programmatic", false),
);
</script>

<template>
  <button
    v-if="visible && overlay.visible"
    ref="triggerRef"
    type="button"
    class="sheet-cell-error-menu__trigger"
    :style="overlay.style"
    :disabled="disabled"
    :aria-label="description.label"
    :aria-controls="open ? menuId : undefined"
    :aria-expanded="open"
    aria-haspopup="menu"
    :title="description.message"
    data-sheet-cell-error-trigger
    @pointerdown.prevent.stop
    @click.stop="toggleMenu"
    @keydown.stop="onTriggerKeydown"
  >
    <CircleAlert class="sheet-cell-error-menu__icon" :size="16" aria-hidden="true" />
    <ChevronDown
      class="sheet-cell-error-menu__arrow"
      :class="{ 'sheet-cell-error-menu__arrow--open': open }"
      :size="10"
      aria-hidden="true"
    />
  </button>
  <Teleport to="body">
    <MenuSurface
      v-if="open"
      :id="menuId"
      ref="menuSurfaceRef"
      class="sheet-cell-error-menu__surface"
      :style="floatingStyles"
      :label="description.label"
      :aria-describedby="`${menuId}-message`"
      tabindex="-1"
      @pointerdown.stop
      @click.stop
    >
      <li class="sheet-cell-error-menu__message" role="presentation">
        <p :id="`${menuId}-message`">{{ description.message }}</p>
      </li>
      <template v-if="description.numberConversion">
        <MenuItem
          :disabled="readOnly"
          data-sheet-cell-error-action="convert-number"
          @select="select('convertNumber')"
          >{{ t("dataTools.duplicates.errorChecks.convertNumber") }}</MenuItem
        >
        <MenuItem
          :disabled="readOnly"
          data-sheet-cell-error-action="convert-number-batch"
          @select="select('convertNumberBatch')"
          >{{ t("dataTools.duplicates.errorChecks.convertNumberBatch") }}</MenuItem
        >
        <MenuItem
          :disabled="readOnly"
          data-sheet-cell-error-action="correct-sheet"
          @select="select('correctSheet')"
          >{{ t("dataTools.duplicates.errorChecks.correctSheet") }}</MenuItem
        >
        <MenuSeparator />
      </template>
      <template v-if="description.quickAction">
        <MenuItem
          :disabled="description.quickAction.requiresWrite && readOnly"
          :data-sheet-cell-error-action="description.quickAction.id"
          @select="runQuickAction"
          >{{ description.quickAction.label }}</MenuItem
        >
        <MenuSeparator />
      </template>
      <MenuItem data-sheet-cell-error-action="ignore" @select="select('ignore')">
        {{ t("dataTools.duplicates.errorChecks.ignore") }}
      </MenuItem>
      <MenuItem
        :title="description.ignoreAllHint"
        data-sheet-cell-error-action="ignore-all"
        @select="select('ignoreAll')"
      >
        {{ t("dataTools.duplicates.errorChecks.ignoreAll") }}
      </MenuItem>
      <MenuItem
        :disabled="readOnly"
        data-sheet-cell-error-action="edit-formula-bar"
        @select="select('editFormulaBar')"
      >
        {{ t("dataTools.duplicates.errorChecks.editFormulaBar") }}
      </MenuItem>
      <MenuSeparator />
      <MenuItem data-sheet-cell-error-action="options" @select="select('options')">
        {{ t("dataTools.duplicates.errorChecks.optionsLabel") }}
      </MenuItem>
    </MenuSurface>
  </Teleport>
</template>

<style scoped lang="scss">
.sheet-cell-error-menu {
  &__trigger {
    position: absolute;
    z-index: 11;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
    box-sizing: border-box;
    width: 38px;
    height: 22px;
    padding: 0 4px;
    color: var(--sheetcraft-text-secondary);
    background: var(--sheetcraft-surface-panel);
    border: 0;
    outline: none;
    box-shadow: none;
    border-radius: var(--sheetcraft-radius-small);
    cursor: pointer;

    &:hover:not(:disabled),
    &[aria-expanded="true"] {
      background: var(--sheetcraft-icon-button-hover-bg);
    }

    &:disabled {
      cursor: default;
      opacity: 0.55;
    }
  }

  &__icon {
    color: var(--sheetcraft-status-warning);
  }

  &__arrow--open {
    transform: rotate(180deg);
  }

  &__surface {
    z-index: var(--sheetcraft-layer-sheet-menu);
    width: min(184px, calc(100vw - 32px));
  }

  &__message {
    padding: 0 var(--sheetcraft-space-4) var(--sheetcraft-space-2);
    list-style: none;

    p {
      margin: 0;
      padding: var(--sheetcraft-space-3);
      color: var(--sheetcraft-text-secondary);
      background: var(--sheetcraft-surface-secondary);
      border-radius: var(--sheetcraft-radius-small);
      font-size: var(--sheetcraft-font-size-body-small);
      line-height: var(--sheetcraft-line-height-body-small);
      overflow-wrap: anywhere;
    }
  }
}
</style>
