import { inject, type InjectionKey, type Ref } from "vue";
import type { WorkbookTheme } from "@sheetcraft/core/workbook-theme";

/** The document theme shared by color controls, font controls, and sheet rendering. */
export const workbookThemeKey: InjectionKey<Readonly<Ref<WorkbookTheme>>> = Symbol("workbookTheme");

/** Optional workspace colors apply only to unrestricted standard swatches. */
type StandardPalette = Readonly<{ label: string; colors: readonly string[] }>;
export const standardPaletteKey: InjectionKey<Readonly<Ref<StandardPalette | undefined>>> =
  Symbol("standardPalette");

export function useWorkbookTheme() {
  return inject(workbookThemeKey, undefined);
}
