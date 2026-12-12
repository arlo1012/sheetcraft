<script setup lang="ts">
import { computed, ref } from "vue";
import type { FloatingReference } from "../../../shared/floating/useFloatingPanel";
import { useAppI18n } from "../../../shared/i18n";
import { useContextMenu } from "../../../shared/menu/useContextMenu";
import type { PictureContextMenuActions } from "../picture-context-source-action";
import MenuItem from "../../../shared/menu/MenuItem.vue";
import MenuSeparator from "../../../shared/menu/MenuSeparator.vue";
import MenuSurface from "../../../shared/menu/MenuSurface.vue";

const props = withDefaults(
  defineProps<{
    anchor: FloatingReference;
    kind: "floating" | "owned";
    actions: PictureContextMenuActions;
    readOnly?: boolean;
    canSource?: boolean;
    canUngroup?: boolean;
    canConvert?: boolean;
    convertDisabled?: boolean;
    previewDisabled?: boolean;
    sourceOperationsDisabled?: boolean;
    sourceUnavailable?: boolean;
    sourceToolsDisabled?: boolean;
  }>(),
  {
    readOnly: false,
    canSource: true,
    canUngroup: false,
    canConvert: true,
  },
);

const { t } = useAppI18n();
const menuSurfaceRef = ref<InstanceType<typeof MenuSurface> | null>(null);
const menuRef = computed<HTMLElement | null>(() => menuSurfaceRef.value?.rootElement ?? null);

const { floatingStyles } = useContextMenu({
  anchor: computed(() => props.anchor),
  panelRef: menuRef,
  open: computed(() => true),
  surfaceRef: menuSurfaceRef,
  offset: 4,
  onDismiss: ({ restoreFocus }) => props.actions.close(restoreFocus),
});

function actionAttr(action: string) {
  return props.kind === "floating"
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
    if (!props.readOnly) props.actions.delete();
    return;
  }
  if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
  const key = event.key.toLowerCase();
  if (key !== "c" && key !== "x" && key !== "v") return;
  event.preventDefault();
  if (key === "c") props.actions.copy();
  else if (!props.readOnly && key === "x") props.actions.cut();
  else if (!props.readOnly && key === "v") props.actions.paste();
}
</script>

<template>
  <Teleport to="body">
    <MenuSurface
      ref="menuSurfaceRef"
      class="picture-context-menu"
      :class="{
        'sheet-floating-image-context-menu': kind === 'floating',
        'sheet-owned-picture-context-menu': kind === 'owned',
      }"
      :data-floating-image-context-menu="kind === 'floating' ? '' : undefined"
      :data-owned-picture-context-menu="kind === 'owned' ? '' : undefined"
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
            kind === 'owned'
              ? sourceUnavailable || sourceToolsDisabled
              : sourceToolsDisabled || (previewDisabled ?? sourceOperationsDisabled)
          "
          :title="
            kind === 'floating' &&
            (sourceToolsDisabled || (previewDisabled ?? sourceOperationsDisabled))
              ? t('image.sourceOperationsUnavailable')
              : undefined
          "
          @select="() => actions.preview()"
        >
          {{ t("image.preview") }}
        </MenuItem>
        <MenuItem
          v-bind="actionAttr('replace')"
          :disabled="readOnly || sourceToolsDisabled"
          @select="() => actions.replace()"
        >
          {{ t("image.replace") }}
        </MenuItem>
        <MenuItem
          v-bind="actionAttr('save')"
          :disabled="sourceUnavailable || sourceToolsDisabled"
          @select="() => actions.save()"
        >
          {{ t("picture.saveAsPicture") }}
        </MenuItem>
        <MenuItem
          v-bind="actionAttr('crop')"
          :disabled="readOnly || sourceUnavailable || sourceToolsDisabled"
          @select="() => actions.crop()"
        >
          {{ t("image.crop") }}
        </MenuItem>
        <MenuItem
          v-bind="actionAttr('annotate')"
          :disabled="readOnly || sourceUnavailable || sourceToolsDisabled"
          @select="() => actions.annotate()"
        >
          {{ t("picture.annotate") }}
        </MenuItem>
      </template>
      <MenuItem
        v-if="kind === 'floating'"
        v-bind="actionAttr('format')"
        :disabled="sourceToolsDisabled"
        @select="() => actions.format()"
      >
        {{ t("pictureFormat.paneTitle") }}
      </MenuItem>
      <MenuItem v-bind="actionAttr('copy')" @select="() => actions.copy()">
        {{ t("cellMenu.copy") }}
        <template #shortcut>{{ t("cellMenu.copyShortcut") }}</template>
      </MenuItem>
      <MenuItem v-bind="actionAttr('cut')" :disabled="readOnly" @select="() => actions.cut()">
        {{ t("cellMenu.cut") }}
        <template #shortcut>{{ t("cellMenu.cutShortcut") }}</template>
      </MenuItem>
      <MenuItem v-bind="actionAttr('paste')" :disabled="readOnly" @select="() => actions.paste()">
        {{ t("cellMenu.paste") }}
        <template #shortcut>{{ t("cellMenu.pasteShortcut") }}</template>
      </MenuItem>
      <MenuSeparator v-if="kind === 'owned'" />
      <MenuItem
        v-if="canUngroup"
        v-bind="actionAttr('ungroup')"
        :disabled="readOnly"
        @select="() => actions.ungroup?.()"
      >
        {{ t("picture.ungroup") }}
      </MenuItem>
      <MenuItem
        v-if="canConvert"
        v-bind="actionAttr('convert-to-cell')"
        :disabled="readOnly || (kind === 'owned' ? convertDisabled : sourceOperationsDisabled)"
        :title="
          kind === 'floating' && sourceOperationsDisabled
            ? t('image.sourceOperationsUnavailable')
            : undefined
        "
        @select="() => actions.convert()"
      >
        {{ t("image.convertToCell") }}
      </MenuItem>
      <MenuItem
        v-if="kind === 'owned'"
        v-bind="actionAttr('format')"
        :disabled="sourceToolsDisabled"
        @select="() => actions.format()"
      >
        {{ t("pictureFormat.paneTitle") }}
      </MenuItem>
      <MenuItem
        danger
        v-bind="actionAttr('delete')"
        :disabled="readOnly"
        @select="() => actions.delete()"
      >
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
