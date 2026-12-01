<script setup lang="ts">
import { computed, ref } from "vue";
import type { FloatingReference } from "../../../shared/floating/useFloatingPanel";
import { useAppI18n } from "../../../shared/i18n";
import { useContextMenu } from "../../../shared/menu/useContextMenu";
import MenuItem from "../../../shared/menu/MenuItem.vue";
import MenuSeparator from "../../../shared/menu/MenuSeparator.vue";
import MenuSurface from "../../../shared/menu/MenuSurface.vue";

const props = withDefaults(
  defineProps<{
    anchor: FloatingReference;
    attrKind: "floating" | "owned";
    readOnly?: boolean;
    canSource?: boolean;
    canUngroup?: boolean;
    canConvert?: boolean;
    convertDisabled?: boolean;
    previewDisabled?: boolean;
    sourceOperationsDisabled?: boolean;
    sourceUnavailable?: boolean;
    sourceToolsDisabled?: boolean;
    showSeparator?: boolean;
  }>(),
  {
    readOnly: false,
    canSource: true,
    canUngroup: false,
    canConvert: true,
    showSeparator: false,
  },
);

const emit = defineEmits<{
  replace: [];
  save: [];
  crop: [];
  annotate: [];
  preview: [];
  copy: [];
  cut: [];
  paste: [];
  delete: [];
  format: [];
  convertToCell: [];
  ungroup: [];
  close: [restoreFocus: boolean];
}>();

const { t } = useAppI18n();
const menuSurfaceRef = ref<InstanceType<typeof MenuSurface> | null>(null);
const menuRef = computed<HTMLElement | null>(() => menuSurfaceRef.value?.rootElement ?? null);

const { floatingStyles } = useContextMenu({
  anchor: computed(() => props.anchor),
  panelRef: menuRef,
  open: computed(() => true),
  surfaceRef: menuSurfaceRef,
  offset: 4,
  onDismiss: ({ restoreFocus }) => emit("close", restoreFocus),
});

function actionAttr(action: string) {
  return props.attrKind === "floating"
    ? { "data-floating-image-action": action }
    : { "data-owned-picture-action": action };
}

function onKeydown(event: KeyboardEvent): void {
  if (event.isComposing || event.keyCode === 229 || event.defaultPrevented) return;
  if (
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    !event.shiftKey &&
    (event.key === "Delete" || event.key === "Backspace")
  ) {
    event.preventDefault();
    if (!props.readOnly) emit("delete");
    return;
  }
  if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
  const key = event.key.toLowerCase();
  if (key !== "c" && key !== "x" && key !== "v") return;
  event.preventDefault();
  if (key === "c") emit("copy");
  else if (!props.readOnly && key === "x") emit("cut");
  else if (!props.readOnly && key === "v") emit("paste");
}
</script>

<template>
  <Teleport to="body">
    <MenuSurface
      ref="menuSurfaceRef"
      class="picture-context-menu"
      :class="{
        'sheet-floating-image-context-menu': attrKind === 'floating',
        'sheet-owned-picture-context-menu': attrKind === 'owned',
      }"
      :data-floating-image-context-menu="attrKind === 'floating' ? '' : undefined"
      :data-owned-picture-context-menu="attrKind === 'owned' ? '' : undefined"
      :style="floatingStyles"
      :label="t('image.contextMenuActions')"
      @click.stop
      @keydown.stop="onKeydown"
      @contextmenu.prevent.stop
    >
      <template v-if="canSource">
        <MenuItem
          v-bind="actionAttr('preview')"
          :disabled="
            attrKind === 'owned'
              ? sourceUnavailable || sourceToolsDisabled
              : sourceToolsDisabled || (previewDisabled ?? sourceOperationsDisabled)
          "
          :title="
            attrKind === 'floating' &&
            (sourceToolsDisabled || (previewDisabled ?? sourceOperationsDisabled))
              ? t('image.sourceOperationsUnavailable')
              : undefined
          "
          @select="emit('preview')"
        >
          {{ t("image.preview") }}
        </MenuItem>
        <MenuItem
          v-bind="actionAttr('replace')"
          :disabled="readOnly || sourceToolsDisabled"
          @select="emit('replace')"
        >
          {{ t("image.replace") }}
        </MenuItem>
        <MenuItem
          v-bind="actionAttr('save')"
          :disabled="sourceUnavailable || sourceToolsDisabled"
          @select="emit('save')"
        >
          {{ t("picture.saveAsPicture") }}
        </MenuItem>
        <MenuItem
          v-bind="actionAttr('crop')"
          :disabled="readOnly || sourceUnavailable || sourceToolsDisabled"
          @select="emit('crop')"
        >
          {{ t("image.crop") }}
        </MenuItem>
        <MenuItem
          v-bind="actionAttr('annotate')"
          :disabled="readOnly || sourceUnavailable || sourceToolsDisabled"
          @select="emit('annotate')"
        >
          {{ t("picture.annotate") }}
        </MenuItem>
      </template>
      <MenuItem
        v-if="attrKind === 'floating'"
        v-bind="actionAttr('format')"
        :disabled="sourceToolsDisabled"
        @select="emit('format')"
      >
        {{ t("pictureFormat.paneTitle") }}
      </MenuItem>
      <MenuItem v-bind="actionAttr('copy')" @select="emit('copy')">
        {{ t("cellMenu.copy") }}
        <template #shortcut>{{ t("cellMenu.copyShortcut") }}</template>
      </MenuItem>
      <MenuItem v-bind="actionAttr('cut')" :disabled="readOnly" @select="emit('cut')">
        {{ t("cellMenu.cut") }}
        <template #shortcut>{{ t("cellMenu.cutShortcut") }}</template>
      </MenuItem>
      <MenuItem v-bind="actionAttr('paste')" :disabled="readOnly" @select="emit('paste')">
        {{ t("cellMenu.paste") }}
        <template #shortcut>{{ t("cellMenu.pasteShortcut") }}</template>
      </MenuItem>
      <MenuSeparator v-if="showSeparator" />
      <MenuItem
        v-if="canUngroup"
        v-bind="actionAttr('ungroup')"
        :disabled="readOnly"
        @select="emit('ungroup')"
      >
        {{ t("picture.ungroup") }}
      </MenuItem>
      <MenuItem
        v-if="canConvert"
        v-bind="actionAttr('convert-to-cell')"
        :disabled="readOnly || (attrKind === 'owned' ? convertDisabled : sourceOperationsDisabled)"
        :title="
          attrKind === 'floating' && sourceOperationsDisabled
            ? t('image.sourceOperationsUnavailable')
            : undefined
        "
        @select="emit('convertToCell')"
      >
        {{ t("image.convertToCell") }}
      </MenuItem>
      <MenuItem
        v-if="attrKind === 'owned'"
        v-bind="actionAttr('format')"
        :disabled="sourceToolsDisabled"
        @select="emit('format')"
      >
        {{ t("pictureFormat.paneTitle") }}
      </MenuItem>
      <MenuItem danger v-bind="actionAttr('delete')" :disabled="readOnly" @select="emit('delete')">
        {{ t("image.deleteImage") }}
      </MenuItem>
    </MenuSurface>
  </Teleport>
</template>

<style scoped lang="scss">
.picture-context-menu {
  z-index: var(--sheetcraft-layer-context-menu);
}
</style>
