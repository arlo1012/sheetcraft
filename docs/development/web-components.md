# Web Component Contracts

Use the narrowest existing contract that expresses the product behavior. These
contracts belong to `apps/web`; they do not move workbook semantics out of
`@sheetcraft/core` or Sheet interaction semantics out of `@sheetcraft/sheet-engine`.

## Choose The Surface

Use TDesign directly when its public component API supplies the required
behavior. Keep its locale provider at the application root. Do not create a
one-to-one wrapper just to rename a TDesign prop.

Create or reuse a product component when the UI has a repeated product
behavior, stable styling, or accessibility contract. Examples are the shared
menu primitives, the ribbon action components (`RibbonButton`, `RibbonMenuButton`,
and `RibbonSplitButton` in `src/shared/ribbon/`), and the `vIconAction`
directive (`src/shared/focus/icon-action.ts`). A feature can use native
HTML controls when their semantics are sufficient.

Feature styles use `--sheetcraft-*` semantic tokens. The token definitions and the
TDesign variable mapping live in `src/shared/styles/`; local feature styles
must not target TDesign internal `.t-*` structure. The compact ribbon select
override is intentionally isolated in `_tdesign.scss`.

## Menus

`MenuSurface` provides a labelled `role="menu"`, one roving tab stop, arrow,
Home, and End navigation, disabled-item filtering, and dynamic-item syncing.
Use it with `MenuItem` and `MenuSeparator` for ordinary action menus.

```vue
<MenuSurface ref="menuSurfaceRef" :label="t('ribbon.sort')">
  <MenuItem @select="emit('sort', 'ascending')">
    {{ t('ribbon.sortAscending') }}
  </MenuItem>
  <MenuSeparator />
  <MenuItem danger :disabled="cannotDelete" @select="emit('delete')">
    {{ t('sheetTabs.deleteAction') }}
  </MenuItem>
</MenuSurface>
```

`MenuItem` emits `select` for pointer, Enter, and Space activation and exposes
`disabled`, `danger`, and menu-item role variants. Supply the menu's translated
label and translated item text; do not add literal user-facing strings.

`VerticalAlignmentControls.vue` (backed by `TextAlignmentToggleGroup` and
`useRovingButtonGroup`) is an example of an inline alignment control group, while
`BorderLineStylePanel` (`src/shared/borders/BorderLineStylePanel.vue`) is a
deliberate shared exception whose grid has specialized `menuitemradio`
interaction. Reuse the shared floating and focus behavior where it fits, and
extract a new shared contract only after another consumer needs the same special
interaction.

## Floating Panels And Focus

Follow the [Web UI standards](../standards/web-ui.md) for operation-popover spacing,
overlay layers, and `check:web-ui` rules.

Use `FloatingPanelSurface` for plain popovers/panels and `useMenu` /
`useContextMenu` / `useSubmenu` with `MenuSurface` (`src/shared/menu/` and
`src/shared/floating/`) for command menus, context menus, and submenus. Under the
hood, `useDismissibleFloatingPanel(reference, floating, open, options)` applies
fixed floating placement and handles Escape, outside pointer, outside focus, and
trigger focus restoration. Use `additionalInside` when an open child panel belongs
to the same interaction.

```ts
const { floatingStyles, dismiss } = useDismissibleFloatingPanel(triggerRef, menuRef, open, {
  offset: 4,
  onDismiss: () => {
    open.value = false;
  },
});
```

Open menu panels by focusing `MenuSurface.focusFirstItem()` or
`focusLastItem()` after the next tick. For a specialized list, use
`useRovingFocus()` for ArrowUp, ArrowDown, Home, and End rather than duplicate
the movement rules. Restore the trigger only when dismissal semantics require
it; context menus can retain their own appropriate focus target.

Use `getWorkbookHistoryShortcut(event)` for toolbar and grid undo/redo
handling. It recognizes Ctrl/Cmd+Z, Shift+Ctrl/Cmd+Z, and Ctrl/Cmd+Y while
preserving native editable-control history unless the owning surface explicitly
opts in with `allowEditableTarget`.

The Grid and workbook formula bar expose `flushPendingEdit(): boolean` and
`hasPendingEdit(): boolean` for document save/export and unload handling.
Flushing commits synchronously without moving focus or selection; it returns
false during IME composition. Document replacement increments the workspace's
generation key to reset both editors, including same-Sheet-ID imports.

Use TDesign's public `Dialog` API directly for destructive file replacement
confirmation. The persistence module owns its translated purpose and action
text; it does not restyle TDesign internals.

## Translated And Accessible Controls

Use the shared translator for labels and feedback:

```ts
const { t } = useAppI18n();
const label = t("ribbon.freeze");
```

When a control has state, set the matching ARIA state (`aria-expanded`,
`aria-controls`, `aria-checked`, or `aria-disabled`) and keep focus behavior
testable. New shared interaction behavior needs focused tests under
`apps/web/src/tests/shared`; feature behavior belongs in its matching module
test directory.
