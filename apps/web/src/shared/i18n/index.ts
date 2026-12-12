import { createI18n, useI18n } from "vue-i18n";
import { invalidateCellTextFontMetrics } from "../cell-text/text-metrics";
import type {
  AppLocale,
  BootMessageSchema,
  FormulaFunctionMessages,
  MessageKey,
  MessageParams,
  MessageSchema,
} from "./schema";

export type {
  AppLocale,
  BootMessageSchema,
  FormulaFunctionMessages,
  MessageKey,
  MessageParams,
  MessageSchema,
} from "./schema";

export const APP_LOCALE_STORAGE_KEY = "sheetcraft.locale";
export const APP_LOCALES = ["zh-CN", "en-US"] as const;

const localeMessageCache = new Map<AppLocale, BootMessageSchema>();
const localeLoadPromises = new Map<AppLocale, Promise<BootMessageSchema>>();
type LocaleLoader = (locale: AppLocale) => Promise<BootMessageSchema>;
let loadDictionary: LocaleLoader | undefined;
const formulaMessageCache = new Map<AppLocale, FormulaFunctionMessages>();
const formulaLoadPromises = new Map<AppLocale, Promise<FormulaFunctionMessages>>();
const liveI18nInstances = new Set<WeakRef<AppI18n>>();

let activeDocumentLocale: AppLocale = "en-US";
let formulaCatalogRequested = false;
let latestLocaleSwitchId = 0;

export function isAppLocale(locale: string | null | undefined): locale is AppLocale {
  return APP_LOCALES.includes(locale as AppLocale);
}

function mapBrowserLocale(locale: string): AppLocale | undefined {
  const normalized = locale.toLowerCase();
  if (normalized.startsWith("zh")) {
    return "zh-CN";
  }
  if (normalized.startsWith("en")) {
    return "en-US";
  }
  return undefined;
}

export function resolveInitialLocale(options?: {
  storedLocale?: string | null;
  browserLocales?: readonly string[];
}): AppLocale {
  let storedLocale = options?.storedLocale;
  if (storedLocale === undefined && typeof localStorage !== "undefined") {
    try {
      storedLocale = localStorage.getItem(APP_LOCALE_STORAGE_KEY);
    } catch {
      storedLocale = null;
    }
  }
  if (isAppLocale(storedLocale)) {
    return storedLocale;
  }

  const browserLocales =
    options?.browserLocales ??
    (typeof navigator === "undefined"
      ? []
      : navigator.languages.length > 0
        ? navigator.languages
        : [navigator.language]);
  for (const locale of browserLocales) {
    const mappedLocale = mapBrowserLocale(locale);
    if (mappedLocale) {
      return mappedLocale;
    }
  }
  return "en-US";
}

function syncDocumentLocale(locale: AppLocale): void {
  activeDocumentLocale = locale;
  if (typeof document !== "undefined" && document.documentElement.lang !== locale) {
    document.documentElement.lang = locale;
    // Native font fallback depends on language, including detached shape canvases.
    invalidateCellTextFontMetrics();
  }
}

function forEachLiveI18n(visitor: (instance: AppI18n) => void): void {
  for (const ref of liveI18nInstances) {
    const instance = ref.deref();
    if (!instance) {
      liveI18nInstances.delete(ref);
      continue;
    }
    visitor(instance);
  }
}

function applyFormulaCatalog(
  target: Pick<AppI18n["global"], "getLocaleMessage" | "setLocaleMessage">,
  locale: AppLocale,
  catalog: FormulaFunctionMessages,
): void {
  const existing = target.getLocaleMessage(locale) as Record<string, unknown>;
  if (Object.keys(existing).length === 0) {
    return;
  }
  const cloned = structuredClone(catalog);
  target.setLocaleMessage(locale, {
    ...existing,
    ...cloned,
  } as unknown as MessageSchema);
}

function applyLocaleSeed(instance: AppI18n, locale: AppLocale, messages: BootMessageSchema): void {
  const cachedFormula = formulaMessageCache.get(locale);
  instance.global.setLocaleMessage(
    locale,
    (cachedFormula
      ? { ...messages, ...cachedFormula }
      : { ...messages }) as unknown as MessageSchema,
  );
}

export function seedLocaleMessagesForTests(locale: AppLocale, messages: BootMessageSchema): void {
  localeMessageCache.set(locale, messages);
}

/**
 * Loads the boot dictionary for a single locale on demand so inactive locale
 * payloads stay out of the startup bundle.
 */
export async function loadLocaleMessages(locale: AppLocale): Promise<BootMessageSchema> {
  const cached = localeMessageCache.get(locale);
  if (cached) {
    return cached;
  }
  const inFlight = localeLoadPromises.get(locale);
  if (inFlight) {
    return inFlight;
  }

  if (!loadDictionary) throw new Error("A locale loader is required for uncached dictionaries.");
  const promise = loadDictionary(locale)
    .then((messages) => {
      localeMessageCache.set(locale, messages);
      return messages;
    })
    .finally(() => localeLoadPromises.delete(locale));

  localeLoadPromises.set(locale, promise);
  return promise;
}

/**
 * Lazily loads localized Excel formula function descriptions and argument labels
 * for the requested locale and merges them into active vue-i18n instances.
 */
export async function loadFormulaFunctionMessages(
  locale: AppLocale = activeDocumentLocale,
): Promise<FormulaFunctionMessages> {
  formulaCatalogRequested = true;
  const cached = formulaMessageCache.get(locale);
  if (cached) {
    forEachLiveI18n((instance) => {
      applyFormulaCatalog(instance.global, locale, cached);
    });
    return cached;
  }
  const inFlight = formulaLoadPromises.get(locale);
  if (inFlight) {
    return inFlight;
  }

  const promise = (
    locale === "zh-CN"
      ? import("../formula-editing/function-catalog.zh-CN").then((mod) => ({
          formulaFunctions: mod.formulaFunctionCopyZhCN,
          formulaArguments: mod.formulaArgumentLabelsZhCN,
        }))
      : import("../formula-editing/function-catalog.en-US").then((mod) => ({
          formulaFunctions: mod.formulaFunctionCopyEnUS,
          formulaArguments: mod.formulaArgumentLabelsEnUS,
        }))
  )
    .then((catalog) => {
      formulaMessageCache.set(locale, catalog);
      forEachLiveI18n((instance) => {
        applyFormulaCatalog(instance.global, locale, catalog);
      });
      return catalog;
    })
    .finally(() => formulaLoadPromises.delete(locale));

  formulaLoadPromises.set(locale, promise);
  return promise;
}

export function hasLoadedFormulaFunctionMessages(
  locale: AppLocale = activeDocumentLocale,
): boolean {
  return formulaMessageCache.has(locale);
}

function createAppI18nInstance(
  locale: AppLocale,
  initialMessages?: Partial<Record<AppLocale, BootMessageSchema>>,
) {
  const messages: Partial<Record<AppLocale, BootMessageSchema>> = {};
  for (const [cachedLocale, cachedMessages] of localeMessageCache) {
    messages[cachedLocale] = { ...cachedMessages };
  }
  if (initialMessages) {
    for (const [entryLocale, entryMessages] of Object.entries(initialMessages) as Array<
      [AppLocale, BootMessageSchema | undefined]
    >) {
      if (entryMessages) {
        messages[entryLocale] = { ...entryMessages };
      }
    }
  }
  return createI18n<[MessageSchema], AppLocale>({
    legacy: false,
    locale,
    fallbackLocale: "en-US",
    fallbackWarn: false,
    missingWarn: false,
    flatJson: true,
    messages: messages as Record<AppLocale, MessageSchema>,
  });
}

export type AppI18n = ReturnType<typeof createAppI18nInstance>;

export function createAppI18n(
  locale = resolveInitialLocale(),
  initialMessages?: Partial<Record<AppLocale, BootMessageSchema>>,
): AppI18n {
  syncDocumentLocale(locale);
  const instance = createAppI18nInstance(locale, initialMessages);
  liveI18nInstances.add(new WeakRef(instance));

  const seed = initialMessages?.[locale] ?? localeMessageCache.get(locale);
  if (seed) {
    localeMessageCache.set(locale, seed);
    const cachedFormula = formulaMessageCache.get(locale);
    if (cachedFormula) {
      applyFormulaCatalog(instance.global, locale, cachedFormula);
    }
  } else {
    void loadLocaleMessages(locale).then((loaded) => {
      applyLocaleSeed(instance, locale, loaded);
    });
  }

  return instance;
}

export async function createAppI18nAsync(
  locale = resolveInitialLocale(),
  loader?: LocaleLoader,
): Promise<AppI18n> {
  if (loader) loadDictionary = loader;
  const messages = await loadLocaleMessages(locale);
  return createAppI18n(locale, { [locale]: messages });
}

export function useAppI18n() {
  const composer = useI18n({ useScope: "global" });
  const t = (key: MessageKey, params?: MessageParams): string =>
    params ? composer.t(key, params) : composer.t(key);
  const setLocale = async (locale: AppLocale): Promise<void> => {
    const requestId = ++latestLocaleSwitchId;
    const loaded = await loadLocaleMessages(locale);
    if (Object.keys(composer.getLocaleMessage(locale)).length === 0) {
      composer.setLocaleMessage(locale, { ...loaded } as unknown as MessageSchema);
    }
    if (formulaCatalogRequested || formulaMessageCache.has(locale)) {
      const catalog = await loadFormulaFunctionMessages(locale);
      applyFormulaCatalog(composer, locale, catalog);
    }
    if (requestId !== latestLocaleSwitchId) {
      return;
    }
    composer.locale.value = locale;
    syncDocumentLocale(locale);
    if (typeof localStorage !== "undefined") {
      try {
        localStorage.setItem(APP_LOCALE_STORAGE_KEY, locale);
      } catch {
        // Storage can be unavailable in embedded or privacy-restricted hosts.
      }
    }
  };
  return { locale: composer.locale, setLocale, t };
}
