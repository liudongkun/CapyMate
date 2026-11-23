import { useSyncExternalStore } from "react";
import { getLanguage, type Language, subscribeLanguage, updateLanguage } from "./i18n-core";
import { readLanguagePreference, writeLanguagePreference } from "./language-storage";

export { getLanguage, getLocale, type Language, t } from "./i18n-core";

export function useLanguage() {
  return useSyncExternalStore(subscribeLanguage, getLanguage, getLanguage);
}

export async function initializeLanguage() {
  try {
    const saved = await readLanguagePreference();
    updateLanguage(saved === "en" ? "en" : "zh-CN");
  } catch {
    updateLanguage("zh-CN");
  }
}

export async function setLanguage(language: Language) {
  await writeLanguagePreference(language);
  updateLanguage(language);
}
