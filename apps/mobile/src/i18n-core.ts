import { zhCN } from "./locales/zh-CN";

export type Language = "en" | "zh-CN";
let language: Language = "en";
const listeners = new Set<() => void>();
const savedMessageTemplates = new Set([
  "Create {0}",
  "Update {0}",
  "Delete {0}",
  "Send “{0}”",
  "Plan: {0}",
  "{0} transactions · {1} spent",
  "{0} interviews · {1} notices to review",
  "{0} sent a document that may need your attention. I can prepare it and a reply for your review.",
  "{0} mentioned getting together. I can check your calendar and prepare a response for review.",
]);
const formattedMessages = Object.entries(zhCN)
  .filter(
    ([key]) =>
      ((/^[A-Za-z]/.test(key) && key.replace(/\{\w+\}/g, "").length > 12) ||
        savedMessageTemplates.has(key)) &&
      /\{\w+\}/.test(key),
  )
  .map(([key, translated]) => {
    const names: string[] = [];
    const escaped = key
      .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
      .replace(/\\\{(\w+)\\\}/g, (_match, name: string) => {
        names.push(name);
        return "([\\s\\S]*?)";
      });
    return { pattern: new RegExp(`^${escaped}$`), names, translated };
  });

export function getLanguage(): Language {
  return language;
}

export function getLocale(): string {
  return language === "zh-CN" ? "zh-CN" : "en-US";
}

export function subscribeLanguage(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function updateLanguage(value: Language) {
  if (value === language) return;
  language = value;
  for (const listener of listeners) listener();
}

/** Translate application copy. Unknown text and non-string values pass through. */
export function t<T>(message: T, values?: Record<string, unknown>): T extends string ? string : T;
export function t(message: unknown, values?: Record<string, unknown>): unknown {
  if (typeof message !== "string") return message;
  let translated = language === "zh-CN" ? (zhCN[message] ?? message) : message;
  if (language === "zh-CN" && !values && translated === message && message.length <= 8000) {
    for (const entry of formattedMessages) {
      const match = entry.pattern.exec(message);
      if (!match) continue;
      values = Object.fromEntries(entry.names.map((name, index) => [name, match[index + 1]]));
      translated = entry.translated;
      break;
    }
  }
  if (!values) return translated;
  return translated.replace(/\{(\w+)\}/g, (placeholder, name: string) =>
    Object.hasOwn(values, name) ? String(values[name] ?? "") : placeholder,
  );
}
