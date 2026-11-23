import { getLocale, t } from "./i18n-core";

/**
 * Relative time for activity timestamps. Values slightly in the future are
 * clock skew and still read "Just now"; further future values fall back to a
 * date instead of claiming they just happened.
 */
export function relativeDate(value: string, now = Date.now()): string {
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return value;
  const diff = now - parsed;
  if (diff < -60_000) return dayLabel(parsed);
  const elapsed = Math.max(0, diff);
  if (elapsed < 60_000) return t("Just now");
  if (elapsed < 3600_000) return t("{0}m ago", { 0: Math.floor(elapsed / 60_000) });
  if (elapsed < 86400_000) return t("{0}h ago", { 0: Math.floor(elapsed / 3600_000) });
  return dayLabel(parsed);
}

function dayLabel(value: number): string {
  return new Date(value).toLocaleDateString(getLocale(), { month: "short", day: "numeric" });
}
