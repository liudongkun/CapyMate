/** Add display language only to the application's own console, preserving its signature. */
export function browserConsoleLanguage(url: string, language: string): string {
  const parsed = new URL(url);
  if (/\/api\/browsers\/[^/]+\/console$/.test(parsed.pathname)) {
    parsed.searchParams.set("lang", language);
    return parsed.toString();
  }
  return url;
}
