import type { AppLocale, BootMessageSchema } from "../../shared/i18n/schema";
import type { enUS } from "./messages/en-US";

// Derive keys from the assembled English dictionary without loading it at startup.
type Labels<T> = { [K in keyof T]: T[K] extends string ? string : Labels<T[K]> };
type WorkspaceMessages = Labels<typeof enUS>;

declare module "../../shared/i18n/schema" {
  interface MessageSchema extends WorkspaceMessages {}
}

export async function loadAppMessages(locale: AppLocale): Promise<BootMessageSchema> {
  return locale === "zh-CN"
    ? (await import("./messages/zh-CN")).zhCN
    : (await import("./messages/en-US")).enUS;
}
